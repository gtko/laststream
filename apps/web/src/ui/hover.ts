/* Port du prototype (voir tools/port-prototype.mjs). */
import { followBtn } from './follows';
import { tmdbVoteFallback } from '../data/ratingSummary';
import { recoSignal } from '../data/recoApi';
import { certLabel, getDetail } from './catalog';
import { REDUCE, STILL, ambientOn } from './constants';
import { modal } from './dom';
import { ICON } from './icons';
import { inLib, laterButtonHTML, libButton } from './library';
import { ambientSrc, noCaptions, paintSound, postYT, setPreviewSound, whenEnded, whenPlaying } from './preview';
import { textFade, watchTime } from './playback';
import { hdUrl } from './hdImage';
import { flipPeekSound, peekSound } from './peekSound';
import { guardAmbient, hideTrailerButtons } from './trailerFallback';
import { summaryChip } from './ratings';
import { trailersAllowed } from '../player/playerState';
import { state } from './state';
import { playerEl } from './tv';
import { esc } from './util';
import { intentTimer } from './intent';
import { t as tr, tn } from '../i18n';
import type { Json } from '../data/lt';

type Timer = ReturnType<typeof setTimeout>;
type Stop = () => void;
/** État de la carte de survol (une seule à la fois). */
interface HoverState {
  openTimer: Timer | null;
  closeTimer: Timer | null;
  tile: HTMLElement | null;
  el: HTMLElement | null;
  key: string;
  token: number;
  lastEvt: number;
  intent: ReturnType<typeof intentTimer>;
  anchor?: { left: number; top: number };
  unfade?: Stop | null;
  unguard?: Stop | null;
  unplay?: Stop | null;
  unloop?: Stop | null;
  untime?: Stop | null;
}

export const HOVER_OPEN_MS = 900;
/** Aperçu au survol : extrait de 30 s (20 à 50 s, après les logos) rejoué en boucle ; bande-annonce trop courte : depuis 0. */
const CLIP_START = 20;
const CLIP_END = 50;
const clipSrc = (k: string) => ambientSrc(k, false) + '&start=' + CLIP_START + '&end=' + CLIP_END;
/** Avancement de l'extrait (0 à 1) ; avant 20 s, c'est une bande-annonce courte rejouée depuis le début. */
export function clipProgress(time: number, duration: number): number {
  const p = time >= CLIP_START ? (time - CLIP_START) / (CLIP_END - CLIP_START) : time / (duration || CLIP_START);
  return Math.min(1, Math.max(0, p));
}
/** Largeur de la grande carte : 40 % de la fenêtre, bornée pour que l'image 16:9 et les textes tiennent en hauteur. */
export function cardWidth(vw: number, vh: number): number {
  return Math.round(Math.min(Math.max(480, Math.min(vw * 0.4, 1120)), Math.max(320, ((vh - 200) * 16) / 9), vw - 24));
}
function loopClip(fr: HTMLIFrameElement, at = CLIP_START, t0 = Date.now()) {
  hv.unloop = whenEnded(fr, () => {
    at = Date.now() - t0 < 4e3 ? 0 : at;
    postYT(fr, 'seekTo', [at, true]);
    postYT(fr, 'playVideo');
    loopClip(fr, at);
  });
}
export const HOVER_FOCUS_MS = 1200;
export const HOVER_CLOSE_MS = 250;
/** Aperçu du haut de l'écran déjà ouvert, autre affiche survolée : le suivant s'ouvre après ce court arrêt. */
export const HOVER_SWAP_MS = 350;

/**
 * Aperçu du haut de l'écran en mode TV (ui/tvPeek.ts) : branché par tvPeek au chargement, il remplace la carte de survol.
 * `open` renvoie faux sur ordinateur : la grande carte s'ouvre sous le curseur.
 */
export interface PeekHook { open: (tile: HTMLElement) => boolean; close: () => void; owns: (t: EventTarget | null) => boolean; isOpen: () => boolean; follows: (tile: HTMLElement) => boolean }
let peek: PeekHook | null = null;
export function setPeekHook(h: PeekHook | null) { peek = h; }
const peekOpen = () => !!peek && peek.isOpen();
const inPeek = (t: EventTarget | null) => !!peek && peek.owns(t);
export const hv: HoverState = { openTimer: null, closeTimer: null, tile: null, el: null, key: '', token: 0, lastEvt: 0, intent: intentTimer() };
export const finePointer = () => !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);


export function hoverMeta(it: Json, d: Json) {
  const parts: string[] = [];
  if (it.year) parts.push(it.year);
  if (d.cert) parts.push('<span class="cert-badge">' + esc(certLabel(d.cert)) + '</span>');
  if (it.type === 'tv' && d.seasons) parts.push(tn(d.seasons, '{n} saison', '{n} saisons'));
  else if (d.runtime) parts.push(d.runtime);
  if (d.genres && d.genres.length) parts.push(esc(d.genres.slice(0, 3).join(' · ')));
  return parts.join(' <span class="hc-dot">·</span> ');
}

/** Ferme la carte de survol et l'aperçu du haut de l'écran. */
export function closeHover() {
  closeCard();
  if (peek) peek.close();
}

function closeCard() {
  clearTimeout(hv.openTimer ?? undefined);
  clearTimeout(hv.closeTimer ?? undefined);
  hv.intent.cancel();
  hv.openTimer = hv.closeTimer = null;
  hv.token++;
  if (hv.unfade) { hv.unfade(); hv.unfade = null; }
  if (hv.unguard) { hv.unguard(); hv.unguard = null; }
  if (hv.unplay) { hv.unplay(); hv.unplay = null; }
  if (hv.unloop) { hv.unloop(); hv.unloop = null; }
  if (hv.untime) { hv.untime(); hv.untime = null; }
  if (hv.el) {
    const el = hv.el;
    hv.el = null;
    el.remove(); // retire aussi l'iframe : la vidéo s'arrête
  }
  hv.tile = null;
  hv.key = '';
}

/** Position de la tuile hors zoom de survol (transform) : le zoom ne doit pas faire croire que la page a bougé. */
export function layoutPos(tile: HTMLElement) {
  const p = tile.offsetParent;
  if (!p) { const r = tile.getBoundingClientRect(); return { left: r.left, top: r.top }; }
  const pr = p.getBoundingClientRect();
  return { left: pr.left + tile.offsetLeft - p.scrollLeft, top: pr.top + tile.offsetTop - p.scrollTop };
}

export function placeHover(el: HTMLElement, anchor: Element) {
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12));
  const top = Math.max(12, Math.min(r.top + r.height / 2 - h / 2, window.innerHeight - h - 12));
  el.style.left = left + 'px';
  el.style.top = top + 'px';
}

/** L'aperçu du haut de l'écran prend la place de la carte quand il peut s'ouvrir (toujours en mode TV) ; vrai dans ce cas. */
function openInPeek(tile: HTMLElement, key: string, it: Json): boolean {
  // Mode TV : seul l'aperçu du haut existe ; pas la place pour lui (vignette trop haute) → rien, pas de carte de survol.
  if (!peek || !peek.open(tile)) {
    if (document.documentElement.dataset.device !== 'tv') return false;
    closeHover();
    return true;
  }
  closeCard();
  recoSignal('trailer', key);
  hv.tile = tile;
  hv.key = key; // bouton Lecture de l'aperçu (requestFrom)
  state.ficheName = it.name;
  return true;
}

/** Contenu de la carte d'après l'élément du catalogue ; le détail (logo, notes, bande-annonce) le complète ensuite. */
function cardHTML(it: Json, key: string, src: string | undefined): string {
  const on = inLib(key);
  const lb = libButton(on);
  return '<div class="hc-stage"><div class="hc-media">' + (src ? '<img src="' + esc(src) + '" alt="" decoding="async">' : '') + '<div class="hc-video"></div><div class="hc-shade"></div><div class="hc-bar" hidden><i></i></div></div>' +
    '<div class="hc-title"><span class="hc-name">' + esc(it.name) + '</span></div>' +
    '<button type="button" class="hc-btn hc-sound" data-hcsound hidden data-tip="' + tr('Bande-annonce avec son') + '" aria-label="' + tr('Bande-annonce avec son') + '">' + ICON.sound + '</button></div>' +
    '<div class="hc-body"><div class="hc-line"><div class="hc-facts"><ul class="rates hc-rates"></ul><p class="hc-meta">' + esc([it.year, it.type === 'tv' ? tr('Série') : tr('Film')].filter(Boolean).join(' · ')) + '</p></div>' +
    '<div class="hc-actions">' +
    '<button type="button" class="hc-btn hc-play" data-play>' + ICON.play + '<span>' + tr('Lecture') + '</span></button>' +
    '<button type="button" class="hc-btn' + (on ? ' is-on' : '') + '" data-hclib="' + esc(key) + '" aria-pressed="' + on + '" data-tip="' + lb.tip + '" aria-label="' + lb.label + '">' + lb.icon + '</button>' +
    laterButtonHTML(key, 'hc-btn') +
    followBtn(key, 'hc-btn') +
    '<button type="button" class="hc-btn hc-more" data-open="' + esc(key) + '" data-tip="' + tr('Plus d’infos') + '" aria-label="' + tr('Plus d’infos') + '">' + ICON.chev + '</button></div></div>' +
    '<p class="hc-ov"' + (it.overview ? '>' + esc(it.overview) : ' hidden>') + '</p>' +
    (it.reason ? '<p class="hc-reason">' + esc(it.reason) + '</p>' : '') + '</div>';
}

export function openHover(tile: HTMLElement) {
  if (!tile.isConnected || !(modal as HTMLElement).hidden || !(playerEl as HTMLElement).hidden || state.ctxMenu || !trailersAllowed()) return;
  const key = tile.dataset.tile || '';
  const it = state.byKey.get(key);
  if (!it) return;
  if (openInPeek(tile, key, it)) return;
  closeHover();
  recoSignal('trailer', key);
  const token = hv.token;
  hv.tile = tile;
  hv.key = key;
  hv.anchor = layoutPos(tile);
  const anchor = tile.querySelector('.card-media, .up-media') || tile;
  const el = document.createElement('div');
  el.id = 'hovercard';
  el.className = 'hc';
  el.style.width = cardWidth(window.innerWidth, window.innerHeight) + 'px';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', tr('Aperçu : {name}', { name: it.name }));
  const src = it.backdrop || it.poster;
  el.innerHTML = cardHTML(it, key, src); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  document.body.appendChild(el);
  hv.el = el;
  placeHover(el, anchor);
  requestAnimationFrame(() => el.classList.add('is-on'));
  sharpen(el, src);
  state.ficheName = it.name; // nom affiché dans le tiroir « Sources »

  getDetail(it, { ratings: true }).then((d: Json) => {
    const card = hv.el;
    if (token !== hv.token || !card || !d) return;
    const title = card.querySelector('.hc-title');
    if (d.logo && title) title.innerHTML = '<img class="hc-logo logo-img" src="' + esc(d.logo) + '" alt="' + esc(it.name) + '" data-logo="' + esc(it.name) + '">'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
    if (d.cinemaSince) { const pl = card.querySelector('.hc-play'); if (pl) pl.remove(); }
    const rates = card.querySelector<HTMLElement>('.hc-rates');
    const fb = tmdbVoteFallback(d.vote, d.votes); // même repli que la fiche
    if (rates) { rates.innerHTML = summaryChip(d.ratings, fb); if (!rates.innerHTML) rates.hidden = true; } // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
    const meta = card.querySelector('.hc-meta');
    if (meta) meta.innerHTML = hoverMeta(it, d); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
    const ov = card.querySelector<HTMLElement>('.hc-ov');
    if (ov && ov.hidden && d.overview) { ov.textContent = d.overview; ov.hidden = false; }
    if (d.trailer) {
      const sb = card.querySelector<HTMLElement>('[data-hcsound]');
      if (sb) {
        sb.hidden = false;
        sb.dataset.vid = d.trailer;
        sb.dataset.vtitle = tr('Bande-annonce : {name}', { name: it.name });
        if (d.trailerVO) sb.dataset.vo = '1'; else delete sb.dataset.vo;
      }
      if (!REDUCE && !STILL && ambientOn()) {
        const vbox = card.querySelector('.hc-video') as HTMLElement;
        vbox.innerHTML = '<iframe title="' + tr('Aperçu vidéo sans son') + '" tabindex="-1" allow="autoplay; encrypted-media" src="' + esc(clipSrc(d.trailer)) + '"></iframe>'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
        const fr = vbox.querySelector('iframe') as HTMLIFrameElement;
        noCaptions(fr);
        // Le son ne part qu'avec l'image : muette tant qu'elle est cachée, puis le choix gardé s'applique.
        const reveal = () => whenPlaying(fr, () => {
          if (token !== hv.token) return;
          vbox.classList.add('is-on');
          setPreviewSound(fr, peekSound());
        });
        if (sb) paintSound(sb, !peekSound());
        fr.addEventListener('load', () => {
          if (token !== hv.token) return;
          postYT(fr, 'mute');
          postYT(fr, 'playVideo');
          // Affichée seulement une fois la lecture lancée et les surimpressions YouTube (titre, boutons) disparues.
          hv.unplay = reveal();
          hv.untime = watchTime(fr, (time, duration) => paintBar(card, clipProgress(time, duration)));
          // Le titre rétrécit pendant la lecture effective (voir playback.js).
          hv.unfade = textFade(card, fr);
          loopClip(fr);
        }, { once: true });
        // Vidéo indisponible : candidate suivante ; plus aucune, l'aperçu et le bouton son disparaissent.
        hv.unguard = guardAmbient(fr, d, d.trailer, {
          srcFor: clipSrc,
          onSwap: (next) => {
            if (hv.unplay) { hv.unplay(); hv.unplay = null; }
            vbox.classList.remove('is-on');
            if (!sb) return;
            sb.dataset.vid = next.key;
            if (next.vo) sb.dataset.vo = '1'; else delete sb.dataset.vo;
          },
          onReload: () => {
            if (token !== hv.token) return;
            postYT(fr, 'mute');
            postYT(fr, 'playVideo');
            if (hv.unplay) hv.unplay();
            hv.unplay = reveal();
          },
          onExhausted: () => {
            if (hv.unplay) { hv.unplay(); hv.unplay = null; }
            if (token !== hv.token) return;
            if (hv.unfade) { hv.unfade(); hv.unfade = null; }
            vbox.classList.remove('is-on');
            vbox.innerHTML = '';
            card.querySelector('.hc-bar')?.remove();
            hideTrailerButtons(card);
          },
        });
      }
    }
    placeHover(card, anchor);
  });
}

/** Grande image de fond : elle remplace la petite, déjà affichée, une fois chargée. */
function sharpen(el: HTMLElement, src: string | undefined) {
  const img = el.querySelector<HTMLImageElement>('.hc-media > img');
  const hd = src ? hdUrl(src) : '';
  if (!img || !hd || hd === src) return;
  const big = new Image();
  big.onload = () => { img.src = hd; };
  big.src = hd;
}

/** Barre d'avancement de l'extrait, au bas de l'image. */
function paintBar(card: HTMLElement, p: number) {
  const bar = card.querySelector<HTMLElement>('.hc-bar');
  if (!bar) return;
  bar.hidden = false;
  (bar.firstElementChild as HTMLElement).style.transform = 'scaleX(' + p + ')';
}

/**
 * Bouton son de la carte : coupe ou remet le son sur place (choix gardé pour les suivantes). Sans vidéo dans la carte
 * (aperçus vidéo désactivés), le clic continue et ouvre la bande-annonce en grand (data-vid).
 */
document.addEventListener('click', (e) => {
  const btn = e.target instanceof Element ? e.target.closest('#hovercard [data-hcsound]') : null;
  const fr = btn && hv.el ? hv.el.querySelector<HTMLIFrameElement>('.hc-video iframe') : null;
  if (!btn || !fr) return;
  e.preventDefault();
  e.stopPropagation();
  const on = flipPeekSound();
  // Vidéo encore cachée : le choix sera appliqué quand l'image apparaîtra.
  if (fr.parentElement?.classList.contains('is-on')) setPreviewSound(fr, on);
  paintSound(btn, !on);
}, true);

export function hoverTileOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  if (target.closest('.t-more, .t-remove')) return null; // ✕ et ••• : pas d'aperçu de la carte (ODY-177)
  const t = target.closest<HTMLElement>('[data-tile]');
  return t && t.dataset.tile && !t.closest('.ctxmenu') ? t : null;
}

export function scheduleHover(tile: HTMLElement, ms: number) {
  clearTimeout(hv.openTimer ?? undefined);
  clearTimeout(hv.closeTimer ?? undefined);
  // Intention : TMDB et MDBList ne partent qu'après un survol stable (500 ms), avant même l'ouverture de la carte.
  hv.intent.arm(() => prefetchHover(tile));
  hv.openTimer = setTimeout(() => {
    hv.openTimer = null;
    if ((state.dragRow && state.dragRow.moved) || state.reordering) return;
    if (!tile.isConnected) return;
    if (tile.classList.contains('is-icon-hover')) { scheduleHover(tile, ms); return; } // souris sur ✕ / ••• : pas d'aperçu
    openHover(tile);
  }, ms);
}

/** Données de la carte de survol (détail TMDB et notes MDBList), demandées après l'intention ; la carte les réutilise. */
function prefetchHover(tile: HTMLElement) {
  if (!tile.isConnected || (state.dragRow && state.dragRow.moved) || state.reordering || !(modal as HTMLElement).hidden || !(playerEl as HTMLElement).hidden || state.ctxMenu) return;
  const it = state.byKey.get(tile.dataset.tile);
  if (it) getDetail(it, { ratings: true }).catch(() => null);
}

// ✕ et ••• : la carte perd son survol (classe is-icon-hover : zoom, ▶, liseré) tant que la souris reste sur l'icône. Sans le
// zoom, l'icône se décale de quelques pixels et la souris peut se retrouver à côté : la zone de l'icône zoomée est gardée.
let iconHold: { card: Element; icon: Element; rect: DOMRect } | null = null;
function releaseIconHold() {
  if (iconHold) iconHold.card.classList.remove('is-icon-hover');
  iconHold = null;
}
export function trackIconHover(x: number, y: number, target: EventTarget | null) {
  const icon = target instanceof Element ? target.closest('.t-more, .t-remove') : null;
  const card = icon && icon.closest('.card');
  if (card) {
    if (!iconHold || iconHold.icon !== icon) {
      if (iconHold && iconHold.card !== card) releaseIconHold();
      iconHold = { card, icon, rect: icon.getBoundingClientRect() };
      card.classList.add('is-icon-hover');
    }
    return;
  }
  if (!iconHold) return;
  const r = iconHold.rect;
  if (!iconHold.card.isConnected || x < r.left || x > r.right || y < r.top || y > r.bottom) releaseIconHold();
}
document.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') trackIconHover(e.clientX, e.clientY, e.target); });
document.documentElement.addEventListener('mouseleave', releaseIconHold);

document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse' || !finePointer() || !(e.target instanceof Element)) return;
  if (inPeek(e.target)) { clearTimeout(hv.closeTimer ?? undefined); hv.closeTimer = null; return; }
  if (e.target.closest('#hovercard')) {
    // La mise en page a changé sous l'aperçu (rangée insérée, image chargée) : il ne désigne plus la bonne tuile.
    if (hv.tile && hv.anchor) {
      const r = layoutPos(hv.tile);
      if (!hv.tile.isConnected || Math.abs(r.left - hv.anchor.left) + Math.abs(r.top - hv.anchor.top) > 6) { closeHover(); return; }
    }
    clearTimeout(hv.closeTimer ?? undefined);
    hv.closeTimer = null;
    return;
  }
  const tile = hoverTileOf(e.target);
  if (tile) {
    if ((hv.el || peekOpen()) && hv.tile === tile) { clearTimeout(hv.closeTimer ?? undefined); hv.closeTimer = null; return; }
    if (hv.tile === tile && hv.openTimer) return;
    // Affiche d'une autre rangée : l'aperçu du haut s'efface, il reviendra après le temps d'arrêt habituel.
    const browsing = !!hv.el;
    if (browsing || (peekOpen() && peek && !peek.follows(tile))) closeHover();
    hv.tile = tile;
    // Aperçu déjà ouvert : le suivant s'ouvre après un court arrêt.
    scheduleHover(tile, browsing || peekOpen() ? HOVER_SWAP_MS : HOVER_OPEN_MS);
    return;
  }
  clearTimeout(hv.openTimer ?? undefined);
  hv.openTimer = null;
  hv.intent.cancel();
  if ((hv.el || peekOpen()) && !hv.closeTimer) hv.closeTimer = setTimeout(closeHover, HOVER_CLOSE_MS);
  if (!hv.el && !peekOpen()) hv.tile = null;
});
document.documentElement.addEventListener('mouseleave', () => {
  clearTimeout(hv.openTimer ?? undefined);
  hv.intent.cancel();
  if (hv.el || peekOpen()) { clearTimeout(hv.closeTimer ?? undefined); hv.closeTimer = setTimeout(closeHover, HOVER_CLOSE_MS); }
});
document.addEventListener('pointerdown', (e) => {
  if ((e.target instanceof Element && e.target.closest('#hovercard')) || inPeek(e.target)) return;
  if (hv.el || hv.openTimer || peekOpen()) closeHover();
});
window.addEventListener('scroll', () => { releaseIconHold(); if (hv.el || hv.openTimer || peekOpen()) closeHover(); }, { passive: true });
document.addEventListener('focusin', (e) => {
  // Mode TV (même forcé sur un ordinateur) : l'aperçu en haut de l'écran (ui/tvPeek.ts) remplace la carte.
  if (!finePointer() || document.documentElement.dataset.device === 'tv') return;
  const tile = hoverTileOf(e.target);
  if (!tile || !tile.matches(':focus-visible')) return;
  if (hv.el && hv.tile === tile) return;
  closeHover();
  hv.tile = tile;
  scheduleHover(tile, HOVER_FOCUS_MS);
});
document.addEventListener('focusout', (e) => {
  if (hoverTileOf(e.target) && !(e.relatedTarget instanceof Element && e.relatedTarget.closest('#hovercard, #tv-peek'))) closeHover();
});
// Clic sur la carte agrandie (hors boutons) : même effet qu'un clic sur la tuile — reprendre la lecture pour une
// carte « Reprendre », sinon ouvrir la fiche.
document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return;
  const card = e.target.closest('#hovercard, #tv-peek');
  if (!card || e.target.closest('button, a, input, select, [role="button"]')) return;
  const tile = hv.tile;
  closeHover();
  if (tile && tile.isConnected) tile.click();
});
