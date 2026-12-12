/* Aperçu façon Netflix en mode TV (maquette « B · Le fond devient l'aperçu ») : quand le focus reste sur une vignette, le
 * haut de l'écran devient la bande-annonce du titre (logo ou titre, note, durée, résumé, raison de l'IA) et la rangée
 * descend en bas de l'écran. Gauche / droite : l'aperçu suit le titre voisin sans se refermer ; haut / bas vers une autre
 * rangée : il suit aussi ; focus hors des vignettes, Retour, OK : il se ferme.
 * Chargé avec la navigation TV seulement (ui/tvNav.ts). Sur ordinateur, la carte de survol (ui/hover.ts) reste. */
import { getDetail } from './catalog';
import { REDUCE, STILL, ambientOn } from './constants';
import { hoverMeta, hoverTileOf } from './hover';
import { ambientSrc, noCaptions, postYT, stopPreview, whenEnded, whenPlaying } from './preview';
import { summaryChip } from './ratings';
import { guardAmbient } from './trailerFallback';
import { state } from './state.js';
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
/** L'image du titre d'abord, la bande-annonce ensuite. */
export const PEEK_TRAILER_MS = 2000;
/** Écart entre le bas de la vignette et le bas de l'écran. */
const BOTTOM_GAP = 28;
/** Scène moins haute : titre et notes seulement (résumé et raison masqués). */
export const SHORT_STAGE = 380;
/** En dessous, pas la place pour un aperçu lisible : rien ne s'ouvre. */
export const MIN_STAGE = 220;
/** Extrait rejoué : de 20 à 50 s, après les logos des studios. */
const CLIP_START = 20;
const clipSrc = (k: string) => ambientSrc(k, false) + '&start=' + CLIP_START + '&end=50';

type Timer = ReturnType<typeof setTimeout>;
interface Peek {
  el: HTMLElement | null;
  tile: HTMLElement | null;
  key: string;
  token: number;
  openTimer: Timer | null;
  trailerTimer: Timer | null;
  stops: (() => void)[];
}
export const pk: Peek = { el: null, tile: null, key: '', token: 0, openTimer: null, trailerTimer: null, stops: [] };

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';
const page = (): Element => document.scrollingElement ?? document.documentElement;

/** Défilement de la page qui pose le bas de la vignette en bas de l'écran (borné à la page). Fonction pure, testée. */
export function bottomScroll(a: { scroll: number; bottom: number; view: number; max: number; gap?: number }): number {
  const want = a.scroll + a.bottom - (a.view - (a.gap ?? BOTTOM_GAP));
  return Math.round(Math.min(Math.max(0, want), Math.max(0, a.max)));
}

/** Hauteur de la scène d'aperçu : tout ce qui est au-dessus du titre de la rangée, une fois la page défilée. Fonction pure. */
export function stageHeight(rowTop: number, scrollDelta: number): number {
  return Math.max(0, Math.round(rowTop - scrollDelta));
}

/** Rangée (section avec son titre) d'une vignette, hors fenêtres et lecteur. */
function rowOfTile(tile: HTMLElement): HTMLElement | null {
  if (tile.closest('#modal, #player, .ctxmenu, #tv-rail')) return null;
  return tile.closest<HTMLElement>('.row-section');
}

/** Titre de la rangée, sans le lien « Voir tout » qui l'accompagne. */
export function rowLabel(row: Element | null): string {
  const h = row && row.querySelector('.row-title');
  if (!h) return '';
  let s = '';
  h.childNodes.forEach((n) => { if (n.nodeType === Node.TEXT_NODE) s += n.textContent; });
  return s.trim();
}

/** Lignes de l'aperçu, d'après l'élément du catalogue (le détail complète ensuite). */
export function peekHTML(it: Json, eyebrow: string): string {
  const meta = [it.year, it.type === 'tv' ? t('Série') : t('Film')].filter(Boolean).join(' · ');
  return '<div class="tp-bg">' + (it.backdrop ? '<img src="' + esc(it.backdrop) + '" alt="" decoding="async">' : '') + '</div>' +
    '<div class="tp-video"></div><div class="tp-shade"></div>' +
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
  const el = pk.el;
  pk.el = null;
  pk.tile = null;
  pk.key = '';
  document.documentElement.classList.remove('tv-peek-on');
  if (!el) return;
  el.classList.remove('is-on');
  // Fondu de sortie, puis retrait (l'iframe part avec : la vidéo s'arrête).
  setTimeout(() => el.remove(), REDUCE ? 0 : 320);
}

/** Bande-annonce muette de l'extrait, après l'image. */
function startTrailer(d: Json, token: number): void {
  const el = pk.el;
  if (!el || token !== pk.token || !d.trailer || REDUCE || STILL || !ambientOn() || !trailersAllowed()) return;
  const box = el.querySelector<HTMLElement>('.tp-video');
  if (!box) return;
  box.innerHTML = '<iframe title="' + esc(t('Aperçu vidéo sans son')) + '" tabindex="-1" allow="autoplay; encrypted-media" src="' + esc(clipSrc(d.trailer)) + '"></iframe>'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  const fr = box.querySelector('iframe') as HTMLIFrameElement;
  noCaptions(fr);
  const loop = (): void => {
    pk.stops.push(whenEnded(fr, () => { postYT(fr, 'seekTo', [CLIP_START, true]); postYT(fr, 'playVideo'); loop(); }));
  };
  const reveal = (): void => {
    pk.stops.push(whenPlaying(fr, () => { if (token === pk.token) box.classList.add('is-on'); }));
  };
  fr.addEventListener('load', () => {
    if (token !== pk.token) return;
    postYT(fr, 'mute');
    postYT(fr, 'playVideo');
    reveal();
    loop();
  }, { once: true });
  // Vidéo indisponible : candidate suivante ; plus aucune : l'image reste.
  pk.stops.push(guardAmbient(fr, d, d.trailer, {
    srcFor: clipSrc,
    onSwap: () => box.classList.remove('is-on'),
    onReload: () => { postYT(fr, 'mute'); postYT(fr, 'playVideo'); reveal(); },
    onExhausted: () => { box.classList.remove('is-on'); box.replaceChildren(); },
  }));
}

/** Complète l'aperçu avec le détail (logo, notes, durée, genres, résumé) puis programme la bande-annonce. */
export function fillDetail(el: HTMLElement, it: Json, d: Json | null, token: number): void {
  if (token !== pk.token || !d) return;
  if (d.logo) {
    const title = el.querySelector('.tp-title');
    if (title) title.innerHTML = '<img class="tp-logo logo-img" src="' + esc(d.logo) + '" alt="' + esc(it.name) + '" data-logo="' + esc(it.name) + '">'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  }
  if (!it.backdrop && d.backdrop) {
    const bg = el.querySelector('.tp-bg');
    if (bg) bg.innerHTML = '<img src="' + esc(d.backdrop) + '" alt="" decoding="async">'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  }
  const rates = el.querySelector<HTMLElement>('.tp-rates');
  const fb = it.vote ? Number(String(it.vote).replace(',', '.')) * 10 : 0;
  if (rates) { rates.innerHTML = summaryChip(d.ratings, fb); rates.hidden = !rates.innerHTML; } // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  const meta = el.querySelector('.tp-meta');
  if (meta) meta.innerHTML = hoverMeta(it, d); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  const ov = el.querySelector<HTMLElement>('.tp-ov');
  if (ov && ov.hidden && d.overview) { ov.textContent = d.overview; ov.hidden = false; }
  pk.trailerTimer = setTimeout(() => startTrailer(d, token), PEEK_TRAILER_MS);
}

/** Pose la rangée de la vignette en bas de l'écran ; renvoie la hauteur libre au-dessus (la scène de l'aperçu). */
function alignRow(tile: HTMLElement, row: HTMLElement): number {
  const p = page();
  const r = tile.getBoundingClientRect();
  const top = bottomScroll({ scroll: p.scrollTop, bottom: r.bottom, view: innerHeight, max: p.scrollHeight - innerHeight });
  if (Math.abs(top - p.scrollTop) > 1) glideTo(p, 'top', top);
  return stageHeight(row.getBoundingClientRect().top, top - p.scrollTop);
}

/** Hauteur de la scène ; peu haute, elle ne garde que le titre et les notes. */
function setStage(el: HTMLElement, h: number): void {
  el.style.height = h + 'px';
  el.classList.toggle('is-short', h < SHORT_STAGE);
}

/** Ouvre l'aperçu sur `tile`, ou le fait passer à ce titre s'il est déjà ouvert. */
export function showPeek(tile: HTMLElement): void {
  clearTimeout(pk.openTimer ?? undefined);
  pk.openTimer = null;
  const row = rowOfTile(tile);
  const key = tile.dataset.tile || '';
  const it = state.byKey.get(key);
  if (!row || !it || !tile.isConnected || state.ctxMenu) { closePeek(); return; }
  if (pk.el && pk.key === key) return;
  const h = alignRow(tile, row);
  if (h < MIN_STAGE) { closePeek(); return; }
  stopMedia();
  const token = ++pk.token;
  let el = pk.el;
  if (!el) {
    const fresh = document.createElement('div');
    fresh.id = 'tv-peek';
    fresh.setAttribute('aria-live', 'polite');
    document.body.appendChild(fresh);
    pk.el = el = fresh;
    stopPreview(); // l'aperçu du bandeau de l'accueil, caché dessous, s'arrête
    requestAnimationFrame(() => { if (pk.el === fresh) fresh.classList.add('is-on'); });
  }
  document.documentElement.classList.add('tv-peek-on');
  setStage(el, h);
  el.setAttribute('aria-label', t('Aperçu : {name}', { name: it.name }));
  el.innerHTML = peekHTML(it, rowLabel(row)); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  pk.tile = tile;
  pk.key = key;
  const box = el;
  getDetail(it, { ratings: true }).then((d: Json) => fillDetail(box, it, d, token), () => {});
}

/** Focus sur une vignette : l'aperçu s'ouvre après un temps d'arrêt, ou suit le titre s'il est déjà ouvert. */
export function onPeekFocus(e: FocusEvent): void {
  if (!isTv()) return;
  const tile = hoverTileOf(e.target);
  if (!tile || !rowOfTile(tile)) { if (pk.el || pk.openTimer) closePeek(); return; }
  clearTimeout(pk.openTimer ?? undefined);
  if (pk.el) {
    // Déjà ouvert : la rangée reste en bas de l'écran tout de suite, le contenu suit après un court arrêt.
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
  if (e.key === 'Enter') { closePeek(); return; }
  if (e.key !== 'Escape' && e.key !== 'GoBack' && e.key !== 'BrowserBack') return;
  if (!pk.el) { closePeek(); return; }
  e.preventDefault();
  e.stopImmediatePropagation();
  closePeek();
}

let started = false;

export function startTvPeek(): void {
  if (started) return;
  started = true;
  document.addEventListener('focusin', onPeekFocus);
  window.addEventListener('keydown', onPeekKey, true);
  window.addEventListener('hashchange', closePeek);
}
