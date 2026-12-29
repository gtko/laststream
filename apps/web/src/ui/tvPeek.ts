/* Aperçu façon Netflix (maquette « B · Le fond devient l'aperçu ») : le haut de l'écran devient la bande-annonce du titre
 * (logo ou titre, note, durée, résumé, raison de l'IA).
 * Mode TV (startTvPeek, chargé par ui/tvNav.ts) : focus arrêté sur une vignette ; la rangée descend en bas de l'écran.
 * Gauche / droite et haut / bas : l'aperçu suit le titre ; focus hors des vignettes, Retour, OK : il se ferme.
 * Ordinateur avec le menu en rail (startDeskPeek, chargé par main.ts) : survol d'une affiche, par la carte de survol de
 * ui/hover.ts qui passe la main ; rien ne défile, l'aperçu prend la place au-dessus de la rangée, avec ses boutons. */
import { isKidProfile } from '../data/auth';
import { getDetail } from './catalog';
import { tmdbVoteFallback } from '../data/ratingSummary';
import { REDUCE, STILL, ambientOn } from './constants';
import { peekVideoOn } from './device';
import { pushLayer } from './backStack';
import { hoverMeta, hoverTileOf, setPeekHook } from './hover';
import { ICON } from './icons';
import { inLib, libButton } from './library';
import * as previewMod from './preview';
import { ambientSrc, noCaptions, paintSound, postYT, setPreviewSound, stopPreview, whenEnded, whenPlaying } from './preview';
import { summaryChip } from './ratings';
import { guardAmbient } from './trailerFallback';
import { state } from './state';
import { esc } from './util';
import { glideTo } from '../remote/glide';
import { trailersAllowed } from '../player/playerState';
import { t } from '../i18n';
import type { Json } from '../data/lt';
import '../styles/tvPeek.css';

/** Focus immobile sur une vignette pendant ce délai : l'aperçu s'ouvre. */
export const PEEK_OPEN_MS = 1000;
/** Aperçu ouvert, titre voisin : le contenu suit après ce délai (pas de requête à chaque pas d'une touche maintenue). */
export const PEEK_SWAP_MS = 350;
/** L'image du titre d'abord ; la bande-annonce se charge ensuite, cachée sous l'image, et n'apparaît qu'une fois lancée. */
export const PEEK_TRAILER_MS = 500;
/** Lecture YouTube effective depuis ce délai : la vidéo apparaît (titre et logo YouTube sont hors champ, recadrés). */
export const PEEK_REVEAL_MS = 900;
/** Écart entre le bas de la vignette et le bas de l'écran. */
const BOTTOM_GAP = 28;
/** Scène moins haute : titre et notes seulement (résumé et raison masqués). */
export const SHORT_STAGE = 380;
/** En dessous, pas la place pour un aperçu lisible : rien ne s'ouvre. */
export const MIN_STAGE = 220;
/** Extrait rejoué : de 20 à 50 s, après les logos des studios. */
const CLIP_START = 20;
const clipSrc = (k: string) => ambientSrc(k, false) + '&start=' + CLIP_START + '&end=50';
/** Son de la bande-annonce de l'aperçu : choix gardé d'un aperçu à l'autre (comme Netflix), coupé par défaut. */
const SOUND_KEY = 'laststream.peek.sound';
/** Grille : écart entre le bas de l'aperçu et la ligne de la vignette ; tolérance pour dire « même ligne ». */
const GRID_GAP = 16;
const LINE_SLACK = 8;
/** Touches qui coupent / remettent le son en mode TV : Lecture / Pause de la télécommande, Espace ou M au clavier. */
const SOUND_KEYS = new Set(['MediaPlayPause', 'MediaPlay', 'MediaPause', ' ', 'm', 'M']);
/** Fondu enchaîné de l'image d'un titre à l'autre. */
const SWAP_FADE_MS = 600;

type Timer = ReturnType<typeof setTimeout>;

export function peekSound(): boolean {
  try { return localStorage.getItem(SOUND_KEY) === '1'; } catch (_) { return false; }
}
interface Peek {
  el: HTMLElement | null;
  tile: HTMLElement | null;
  key: string;
  token: number;
  openTimer: Timer | null;
  trailerTimer: Timer | null;
  stops: (() => void)[];
  popLayer: (() => void) | null;
}
export const pk: Peek = { el: null, tile: null, key: '', token: 0, openTimer: null, trailerTimer: null, stops: [], popLayer: null };

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';
const page = (): Element => document.scrollingElement ?? document.documentElement;

/** Souris : la scène va du haut de l'écran au-dessus de l'affiche survolée (rien ne défile) ; trop basse : null. Pure. */
export function mouseStage(tileTop: number): number | null {
  const h = Math.round(tileTop - 8);
  return h >= MIN_STAGE ? h : null;
}

/** Boutons de l'aperçu à la souris : Lecture, Ma liste, Plus d'infos (mêmes actions que la carte de survol). */
export function peekActions(key: string): string {
  const on = inLib(key);
  const lb = libButton(on);
  return '<div class="hc-actions tp-actions">' +
    '<button type="button" class="hc-btn hc-play" data-play aria-label="' + t('Lecture') + '">' + ICON.play + '</button>' +
    '<button type="button" class="hc-btn' + (on ? ' is-on' : '') + '" data-hclib="' + esc(key) + '" aria-pressed="' + on + '" data-tip="' + lb.tip + '" aria-label="' + lb.label + '">' + lb.icon + '</button>' +
    '<button type="button" class="hc-btn tp-sound" data-tpsound hidden></button>' +
    '<button type="button" class="hc-btn" data-open="' + esc(key) + '" data-tip="' + t('Plus d’infos') + '" aria-label="' + t('Plus d’infos') + '">' + ICON.chev + '</button></div>';
}

/** Défilement de la page qui pose le bas de la vignette en bas de l'écran (borné à la page). Fonction pure, testée. */
export function bottomScroll(a: { scroll: number; bottom: number; view: number; max: number; gap?: number }): number {
  const want = a.scroll + a.bottom - (a.view - (a.gap ?? BOTTOM_GAP));
  return Math.round(Math.min(Math.max(0, want), Math.max(0, a.max)));
}

/** Hauteur de la scène d'aperçu : tout ce qui est au-dessus du titre de la rangée, une fois la page défilée. Fonction pure. */
export function stageHeight(rowTop: number, scrollDelta: number): number {
  return Math.max(0, Math.round(rowTop - scrollDelta));
}

/**
 * Bande de l'aperçu pour une vignette : sa rangée (section avec son titre) ou, sur une grille (Ma liste, collections,
 * genres…), la vignette elle-même : la scène prend alors tout ce qui est au-dessus de sa ligne. Rien dans les fenêtres,
 * le lecteur, le menu et la recherche TV (le clavier à l'écran resterait caché).
 */
function rowOfTile(tile: HTMLElement): HTMLElement | null {
  if (tile.closest('#modal, #player, .ctxmenu, #tv-rail, .tvs')) return null;
  return tile.closest<HTMLElement>('.row-section') ?? tile;
}

/** Ce qui reste en place sous l'aperçu (marqué tp-row) : la rangée, ou la grille de la vignette. */
function lineOf(tile: HTMLElement): HTMLElement | null {
  const band = rowOfTile(tile);
  return band === tile ? tile.parentElement : band;
}

/** Vrai si `tile` est dans la rangée (ou la ligne de grille) de l'aperçu ouvert : gauche / droite, il suit ; sinon il s'efface. */
export function followsRow(tile: HTMLElement): boolean {
  if (!pk.tile || !rowOfTile(tile) || lineOf(tile) !== lineOf(pk.tile)) return false;
  return rowOfTile(tile) !== tile || Math.abs(tile.getBoundingClientRect().top - pk.tile.getBoundingClientRect().top) < LINE_SLACK;
}

/** Titre de la rangée, sans le lien « Voir tout » qui l'accompagne. */
export function rowLabel(row: Element | null): string {
  const h = row && row.querySelector('.row-title');
  if (!h) return '';
  let s = '';
  h.childNodes.forEach((n) => { if (n.nodeType === Node.TEXT_NODE) s += n.textContent; });
  return s.trim();
}

/** Taille TMDB de l'image de fond : jamais l'originale (w780 sur box Android TV, w1280 ailleurs). */
export function hdSize(): string {
  return document.documentElement.dataset.tvLite ? 'w780' : 'w1280';
}

/** Même image TMDB en grande taille (les vignettes donnent du w780, flou en plein écran). */
export function hdUrl(src: string): string {
  return src.replace(/\/t\/p\/w\d+\//, '/t/p/' + hdSize() + '/');
}

/** Fond : la petite image (déjà en cache, affichée tout de suite) puis la grande par-dessus, révélée une fois chargée. */
export function bgImages(src: string | undefined): string {
  if (!src) return '';
  const hd = hdUrl(src);
  return '<img src="' + esc(src) + '" alt="" decoding="async">' +
    (hd !== src ? '<img class="tp-hd" src="' + esc(hd) + '" alt="" decoding="async">' : '');
}

/** Lignes de l'aperçu, d'après l'élément du catalogue (le détail complète ensuite). */
export function peekHTML(it: Json, eyebrow: string): string {
  const meta = [it.year, it.type === 'tv' ? t('Série') : t('Film')].filter(Boolean).join(' · ');
  // Sans image de fond (le détail la complète) : l'affiche floutée plutôt qu'un écran noir.
  const bg = it.backdrop ? bgImages(it.backdrop) : it.poster ? '<img class="tp-poster" src="' + esc(it.poster) + '" alt="" decoding="async">' : '';
  return '<div class="tp-layers"><div class="tp-veil"></div><div class="tp-bg">' + bg + '</div>' +
    '<div class="tp-video"></div><div class="tp-shade"></div></div>' +
    '<p class="tp-sound-hint" hidden></p>' +
    '<div class="tp-info">' +
    (eyebrow ? '<p class="tp-eyebrow">' + esc(eyebrow) + '</p>' : '') +
    '<h2 class="tp-title">' + esc(it.name) + '</h2>' +
    '<div class="tp-line"><ul class="rates tp-rates" hidden></ul><p class="tp-meta">' + esc(meta) + '</p></div>' +
    (it.overview ? '<p class="tp-ov">' + esc(it.overview) + '</p>' : '<p class="tp-ov" hidden></p>') +
    (it.reason ? '<p class="tp-reason"><span class="tp-ai" aria-hidden="true">IA</span>' + esc(it.reason) + '</p>' : '') +
    '</div>';
}

function stopMedia(): void {
  clearTimeout(pk.trailerTimer ?? undefined);
  pk.trailerTimer = null;
  pk.stops.splice(0).forEach((s) => s());
}

/** Ferme l'aperçu (focus hors des vignettes, Retour, OK, changement de page). */
export function closePeek(): void {
  clearTimeout(pk.openTimer ?? undefined);
  pk.openTimer = null;
  pk.token++;
  stopMedia();
  const pop = pk.popLayer;
  pk.popLayer = null;
  pop?.();
  const el = pk.el;
  pk.el = null;
  if (pk.tile) lineOf(pk.tile)?.classList.remove('tp-row');
  pk.tile = null;
  pk.key = '';
  document.documentElement.classList.remove('tv-peek-on');
  if (!el) return;
  // La vidéo s'arrête tout de suite (plus de décodage pendant le fondu de sortie) ; l'iframe part avec l'aperçu.
  postYT(el.querySelector('.tp-video iframe'), 'pauseVideo');
  el.classList.remove('is-on');
  // Fondu de sortie, puis retrait (l'iframe part avec : la vidéo s'arrête).
  setTimeout(() => el.remove(), REDUCE ? 0 : 320);
}

/** Bouton son (souris) et rappel de la touche (TV) : affichés seulement pendant une bande-annonce. */
function paintPeekSound(el: HTMLElement): void {
  const playing = !!el.querySelector('.tp-video iframe');
  const on = peekSound();
  const btn = el.querySelector<HTMLElement>('[data-tpsound]');
  if (btn) { btn.hidden = !playing; paintSound(btn, !on); }
  const hint = el.querySelector<HTMLElement>('.tp-sound-hint');
  if (!hint) return;
  hint.hidden = !playing || el.classList.contains('is-mouse');
  hint.innerHTML = (on ? ICON.sound : ICON.mute) + '<span>' + esc(on ? t('Couper le son') : t('Activer le son')) + '</span><kbd>▶❚❚</kbd>'; // eslint-disable-line laststream/no-html-sink -- icônes statiques et textes échappés par esc()
}

/** Coupe ou remet le son de l'aperçu (gardé pour les suivants). */
export function togglePeekSound(): void {
  const on = !peekSound();
  try { localStorage.setItem(SOUND_KEY, on ? '1' : '0'); } catch (_) { /* stockage plein ou bloqué */ }
  if (!pk.el) return;
  // Vidéo encore cachée : le choix sera appliqué quand l'image apparaîtra.
  if (pk.el.querySelector('.tp-video.is-on')) setPreviewSound(pk.el.querySelector('.tp-video iframe'), on);
  paintPeekSound(pk.el);
}

/** Bande-annonce de l'extrait, après l'image : muette, sauf si le son a été remis. Coupée par défaut sur box TV (Ken Burns). */
function startTrailer(d: Json, token: number): void {
  const el = pk.el;
  if (!el || token !== pk.token || !d.trailer || REDUCE || STILL || !ambientOn() || !peekVideoOn() || !trailersAllowed()) return;
  const box = el.querySelector<HTMLElement>('.tp-video');
  if (!box) return;
  const onReady = (fr: HTMLIFrameElement) => {
    if (token !== pk.token) return;
    setPreviewSound(fr, false);
    postYT(fr, 'playVideo');
    reveal();
    loop();
  };
  let acquire: typeof previewMod.acquireYoutubeIframe | undefined;
  try { acquire = previewMod.acquireYoutubeIframe; } catch (_) { /* mock partiel en test */ }
  let fr: HTMLIFrameElement;
  if (typeof acquire === 'function') {
    fr = acquire(box, d.trailer, {
      src: clipSrc(d.trailer),
      title: t('Aperçu vidéo sans son'),
      start: CLIP_START,
      end: 50,
      onLoad: onReady,
      onDestroy: () => { box.classList.remove('is-on'); paintPeekSound(el); },
    });
  } else {
    box.innerHTML = '<iframe title="' + esc(t('Aperçu vidéo sans son')) + '" tabindex="-1" allow="autoplay; encrypted-media" src="' + esc(clipSrc(d.trailer)) + '"></iframe>'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
    fr = box.querySelector('iframe') as HTMLIFrameElement;
    fr.addEventListener('load', () => onReady(fr), { once: true });
  }
  noCaptions(fr);
  const loop = (): void => {
    pk.stops.push(whenEnded(fr, () => { postYT(fr, 'seekTo', [CLIP_START, true]); postYT(fr, 'playVideo'); loop(); }));
  };
  const reveal = (): void => {
    // Le son ne part qu'avec l'image : muette tant qu'elle est cachée (titre YouTube), puis le choix de son est appliqué.
    pk.stops.push(whenPlaying(fr, () => { if (token === pk.token) { box.classList.add('is-on'); setPreviewSound(fr, peekSound()); } }, PEEK_REVEAL_MS));
  };
  paintPeekSound(el);
  // Vidéo indisponible : candidate suivante ; plus aucune : l'image reste.
  pk.stops.push(guardAmbient(fr, d, d.trailer, {
    srcFor: clipSrc,
    onSwap: () => box.classList.remove('is-on'),
    onReload: () => { setPreviewSound(fr, false); postYT(fr, 'playVideo'); reveal(); },
    onExhausted: () => { box.classList.remove('is-on'); box.replaceChildren(); paintPeekSound(el); },
  }));
}

/** Titre de l'aperçu : logo assorti, sinon titre du pays du profil (détail) en texte. */
function fillTitle(el: HTMLElement, it: Json, d: Json): void {
  const title = el.querySelector('.tp-title');
  if (!title) return;
  const name: string = d.name || it.name;
  if (d.logo) title.innerHTML = '<img class="tp-logo logo-img" src="' + esc(d.logo) + '" alt="' + esc(name) + '" data-logo="' + esc(name) + '">'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  else if (d.name) title.textContent = d.name;
}

/** Complète l'aperçu avec le détail (logo, notes, durée, genres, résumé) puis programme la bande-annonce. */
export function fillDetail(el: HTMLElement, it: Json, d: Json | null, token: number): void {
  if (token !== pk.token || !d) return;
  fillTitle(el, it, d);
  if (!it.backdrop && d.backdrop) {
    const bg = el.querySelector('.tp-bg');
    // Par-dessus l'affiche floutée, qui reste dessous le temps du fondu.
    if (bg) {
      const old = Array.from(bg.querySelectorAll('img'));
      old.forEach((im) => im.classList.add('tp-old'));
      bg.insertAdjacentHTML('beforeend', bgImages(d.backdrop)); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
      setTimeout(() => old.forEach((im) => im.remove()), REDUCE ? 0 : SWAP_FADE_MS);
    }
  }
  const rates = el.querySelector<HTMLElement>('.tp-rates');
  const fb = tmdbVoteFallback(d.vote, d.votes); // même repli que la fiche
  if (rates) { rates.innerHTML = summaryChip(d.ratings, fb); rates.hidden = !rates.innerHTML; } // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  const meta = el.querySelector('.tp-meta');
  if (meta) meta.innerHTML = hoverMeta(it, d); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  const ov = el.querySelector<HTMLElement>('.tp-ov');
  if (ov && ov.hidden && d.overview) { ov.textContent = d.overview; ov.hidden = false; }
  pk.trailerTimer = setTimeout(() => startTrailer(d, token), PEEK_TRAILER_MS);
}

/**
 * Haut et bas de la vignette sans son agrandissement au focus (scale 1.08 en TV, centré en hauteur) : sinon le bas
 * mesuré change d'une vignette à l'autre (agrandie, en cours d'agrandissement ou pas encore) et la page « sautille »
 * de quelques pixels à chaque gauche / droite. Fonction pure, testée.
 */
export function layoutSpan(rect: { top: number; bottom: number }, height: number): { top: number; bottom: number } {
  if (!height) return { top: rect.top, bottom: rect.bottom }; // pas de boîte mesurée : rien à corriger
  const mid = (rect.top + rect.bottom) / 2;
  return { top: mid - height / 2, bottom: mid + height / 2 };
}

/** Pose la rangée de la vignette en bas de l'écran ; renvoie la hauteur libre au-dessus (la scène de l'aperçu). */
function alignRow(tile: HTMLElement, row: HTMLElement): number {
  const p = page();
  const r = layoutSpan(tile.getBoundingClientRect(), tile.offsetHeight);
  const top = bottomScroll({ scroll: p.scrollTop, bottom: r.bottom, view: innerHeight, max: p.scrollHeight - innerHeight });
  if (Math.abs(top - p.scrollTop) > 1) glideTo(p, 'top', top);
  // Grille : la vignette est sa propre bande, la scène s'arrête juste au-dessus de sa ligne.
  const bandTop = row === tile ? r.top - GRID_GAP : row.getBoundingClientRect().top;
  return stageHeight(bandTop, top - p.scrollTop);
}

/** Titre suivant : l'image précédente reste dessous le temps que la nouvelle apparaisse (pas de trou noir). */
function crossfade(el: HTMLElement, prev: HTMLImageElement): void {
  prev.classList.add('tp-old');
  el.querySelector('.tp-bg')?.prepend(prev);
  el.classList.add('is-swap');
  setTimeout(() => { prev.remove(); el.classList.remove('is-swap'); }, REDUCE ? 0 : SWAP_FADE_MS);
}

/** Hauteur de la scène ; peu haute, elle ne garde que le titre et les notes. */
function setStage(el: HTMLElement, h: number): void {
  el.style.height = h + 'px';
  el.classList.toggle('is-short', h < SHORT_STAGE);
}

/** Rangée, titre et hauteur de scène pour `tile`, ou null quand l'aperçu n'a pas lieu d'être (pas la place, menu ouvert…). */
function peekTarget(tile: HTMLElement, key: string, mouse: boolean): { row: HTMLElement; it: Json; h: number } | null {
  const row = rowOfTile(tile);
  const it = state.byKey.get(key);
  if (!row || !it || !tile.isConnected || state.ctxMenu) return null;
  const h = mouse ? mouseStage(tile.getBoundingClientRect().top) : alignRow(tile, row);
  return h === null || h < MIN_STAGE ? null : { row, it, h };
}

/** Rangée de l'aperçu marquée tp-row : remote/spatial.ts ne fait plus défiler la page pour centrer ses vignettes. */
function markRow(row: HTMLElement): void {
  const was = pk.tile ? lineOf(pk.tile) : null;
  if (was && was !== row) was.classList.remove('tp-row');
  row.classList.add('tp-row');
}

/** Crée l'aperçu (fondu d'entrée à l'image suivante). */
/** La grande image de fond est arrivée : elle recouvre la petite en fondu. */
export function onHdLoad(e: Event): void {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.classList.contains('tp-hd')) img.classList.add('is-ready');
}

function createPeek(): HTMLElement {
  const fresh = document.createElement('div');
  fresh.id = 'tv-peek';
  fresh.setAttribute('aria-live', 'polite');
  fresh.addEventListener('load', onHdLoad, true); // « load » ne remonte pas : écouté en capture
  document.body.appendChild(fresh);
  pk.el = fresh;
  // Empile l'aperçu dans backStack : le bouton Retour d'Android TV ferme l'aperçu au lieu de réduire l'app.
  pk.popLayer = pushLayer(() => closePeek());
  stopPreview(); // l'aperçu du bandeau de l'accueil, caché dessous, s'arrête
  requestAnimationFrame(() => { if (pk.el === fresh) fresh.classList.add('is-on'); });
  return fresh;
}

/**
 * Ouvre l'aperçu sur `tile`, ou le fait passer à ce titre s'il est déjà ouvert ; vrai s'il est affiché.
 * `mouse` : survol sur ordinateur (pas de défilement, boutons cliquables).
 */
export function showPeek(tile: HTMLElement, mouse = false): boolean {
  clearTimeout(pk.openTimer ?? undefined);
  pk.openTimer = null;
  const key = tile.dataset.tile || '';
  if (pk.el && pk.key === key && tile.isConnected && !state.ctxMenu) return true;
  const target = peekTarget(tile, key, mouse);
  if (!target) { closePeek(); return false; }
  const { row, it, h } = target;
  stopMedia();
  const token = ++pk.token;
  const el = pk.el || createPeek();
  document.documentElement.classList.add('tv-peek-on');
  setStage(el, h);
  el.setAttribute('aria-label', t('Aperçu : {name}', { name: it.name }));
  el.classList.toggle('is-mouse', mouse);
  const prev = el.querySelector<HTMLImageElement>('.tp-bg img.tp-hd.is-ready') || el.querySelector<HTMLImageElement>('.tp-bg img:not(.tp-hd)');
  el.innerHTML = peekHTML(it, rowLabel(row)); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  if (prev) crossfade(el, prev);
  if (mouse) el.querySelector('.tp-info')?.insertAdjacentHTML('beforeend', peekActions(key)); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  const line = lineOf(tile);
  if (line) markRow(line);
  pk.tile = tile;
  pk.key = key;
  const box = el;
  getDetail(it, { ratings: true }).then((d: Json) => fillDetail(box, it, d, token), () => {});
  return true;
}

/**
 * Survol à la souris : sur ordinateur, seulement sur un écran large et hors profil enfant ; en mode TV
 * (souris d'un PC en interface TV, pointeur de la télécommande LG), toujours : c'est le même aperçu que la télécommande.
 */
const deskOpen = (tile: HTMLElement): boolean => (isTv() || (!isKidProfile() && matchMedia('(min-width: 1024px)').matches)) && showPeek(tile, true);

/** Pendant le temps d'arrêt : détail (logo, bande-annonce) et image de fond demandés d'avance, l'aperçu s'ouvre complet. */
function prefetch(tile: HTMLElement): void {
  const it = state.byKey.get(tile.dataset.tile || '');
  if (!it) return;
  void getDetail(it);
  if (it.backdrop) { const im = new Image(); im.decoding = 'async'; im.src = it.backdrop; }
}

/** Focus sur une vignette : l'aperçu s'ouvre après un temps d'arrêt, ou suit le titre s'il est déjà ouvert. */
export function onPeekFocus(e: FocusEvent): void {
  if (!isTv()) return;
  const tile = hoverTileOf(e.target);
  if (!tile || !rowOfTile(tile)) { if (pk.el || pk.openTimer) closePeek(); return; }
  clearTimeout(pk.openTimer ?? undefined);
  prefetch(tile);
  // Haut / bas vers une autre rangée : l'aperçu s'efface tout de suite (pas de saut de la page), il revient après l'arrêt.
  if (pk.el && !followsRow(tile)) closePeek();
  if (pk.el) {
    // Même rangée (gauche / droite) : la rangée reste en bas de l'écran, le contenu suit après un court arrêt.
    const row = rowOfTile(tile);
    if (row) setStage(pk.el, alignRow(tile, row));
    pk.openTimer = setTimeout(() => showPeek(tile), PEEK_SWAP_MS);
    return;
  }
  pk.openTimer = setTimeout(() => showPeek(tile), PEEK_OPEN_MS);
}

/** Retour (Échap) referme l'aperçu sans quitter la page ; OK (Entrée) le ferme avant d'ouvrir la fiche. */
export function onPeekKey(e: KeyboardEvent): void {
  if (!pk.el && !pk.openTimer) return;
  if (pk.el && SOUND_KEYS.has(e.key) && pk.el.querySelector('.tp-video iframe')) {
    e.preventDefault();
    e.stopImmediatePropagation();
    togglePeekSound();
    return;
  }
  if (e.key === 'Enter') { closePeek(); return; }
  if (e.key !== 'Escape' && e.key !== 'GoBack' && e.key !== 'BrowserBack') return;
  if (!pk.el) { closePeek(); return; }
  e.preventDefault();
  e.stopImmediatePropagation();
  closePeek();
}

let started = false;
let deskStarted = false;

/** Aperçu ouvert au survol de la souris (et non au focus de la télécommande). */
const byMouse = (): boolean => !!pk.el && pk.el.classList.contains('is-mouse');

function onSoundClick(e: MouseEvent): void {
  if (!(e.target instanceof Element) || !e.target.closest('#tv-peek [data-tpsound]')) return;
  e.preventDefault();
  e.stopPropagation();
  togglePeekSound();
}

/** Ordinateur : la carte de survol (ui/hover.ts) passe la main à l'aperçu sur les rangées. */
export function startDeskPeek(): void {
  if (deskStarted) return;
  deskStarted = true;
  // La carte de survol ne pilote que l'aperçu ouvert à la souris : en mode TV, celui de la télécommande glisse la page
  // (défilement) et hover.ts ferme tout au défilement, il se refermait donc aussitôt ouvert.
  setPeekHook({ open: deskOpen, close: () => { if (byMouse()) closePeek(); }, owns: (t) => byMouse() && t instanceof Node && !!pk.el?.contains(t), isOpen: byMouse, follows: followsRow });
  window.addEventListener('hashchange', closePeek);
  // Bouton son de l'aperçu : avant les clics de la page (ouverture de la fiche au clic sur l'aperçu).
  document.addEventListener('click', onSoundClick, true);
}

export function startTvPeek(): void {
  if (started) return;
  started = true;
  startDeskPeek(); // souris ou pointeur en mode TV : l'aperçu au survol, jamais la carte de survol du bureau
  document.addEventListener('focusin', onPeekFocus);
  window.addEventListener('keydown', onPeekKey, true);
  window.addEventListener('hashchange', closePeek);
  window.addEventListener('ls-player-starting', closePeek);
  window.addEventListener('ls-trim-memory', closePeek);
}
