/* Transitions partagées : l'affiche cliquée s'agrandit jusqu'à devenir le fond de la fiche, et rapetisse à sa place au
 * retour ; au lancement de la lecture, le fond de la fiche devient celui de l'écran de chargement du lecteur, sans coupure.
 *
 *  - Affiche → fiche (et retour) : API View Transitions (document.startViewTransition). L'image de l'affiche et celle du
 *    fond de la fiche portent le même nom de transition (« ls-art ») le temps du passage : le navigateur interpole leur
 *    position et leur taille, le reste de l'écran se fond. Navigateur sans l'API (webOS, anciens WebKit) : changement
 *    d'écran habituel, avec le fondu de ui/motion.js.
 *  - Fiche → lecteur : le lecteur arrive déjà en fondu (player.css, .lp.is-entering) ; son écran de chargement montre le
 *    même fanart. On part de la luminosité de la fiche pour l'assombrir jusqu'à celle du chargement, et le texte du
 *    chargement arrive juste après : l'image reste, seul ce qui est posé dessus change.
 *
 * Tout passe par motionOn() (pas de mouvement réduit, pas de TV). Chargé avec ui/motion.js, hors du premier chargement. */

import { motionHooks } from './motionHooks';
import { detailEl } from './dom.js';
import { hv } from './hover';
import { state } from './state.js';

const NAME = 'ls-art';
const detail = detailEl as HTMLElement;
/** Affiche cliquée il y a moins de ce délai : la navigation qui suit part d'elle. */
const CLICK_MS = 1200;
/** Attente maximale de l'image de la fiche avant de lancer l'animation (l'écran est figé pendant ce temps). */
const DECODE_MS = 160;

/** Animations riches permises (fourni par ui/motion.js à l'initialisation). */
let motionOn = () => false;

const canTransition = () => typeof document.startViewTransition === 'function' && motionOn();

/** Image d'une tuile (affiche, vignette « Reprendre »). */
function artOf(el: Element | null) {
  if (!(el instanceof Element)) return null;
  const img = el.querySelector('.card-media > img, .up-media img, .card-media img, img');
  return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0 ? img : null;
}

/** Image entièrement ou en bonne partie à l'écran. */
function onScreen(img: Element) {
  const r = img.getBoundingClientRect();
  return r.width > 8 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
}

let clicked: { img: HTMLImageElement; at: number } | null = null;
document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  let src: Element | null = null;
  // « Plus d'infos » de la carte de survol : l'affiche d'origine (la carte disparaît avant le changement d'écran).
  if (t.closest('#hovercard')) src = hv.tile;
  else src = t.closest('[data-open], [data-info], [data-tile]');
  const img = artOf(src);
  clicked = img ? { img, at: performance.now() } : null;
}, true);

const isFiche = (h: string) => /^#\/(movie|tv)\//.test(h);
const isHome = (h: string) => !h || h === '#' || h === '#/';

/** Attend que l'image soit prête à s'afficher, au plus `ms`. */
function ready(img: HTMLImageElement, ms: number) {
  if (img.complete && img.naturalWidth > 0) return Promise.resolve();
  return new Promise<void>((res) => {
    const done = () => { clearTimeout(t); res(); };
    const t = setTimeout(done, ms);
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });
}

let running: ViewTransition | null = null;

/** Couches de la fiche nommées pendant le passage : peintes au-dessus de l'image (voile, texte, barre du haut), elles se
 *  fondent par-dessus l'affiche qui grandit au lieu d'apparaître d'un coup à la fin. */
const LAYERS: [string, string][] = [['.fiche .f-scrim', 'ls-scrim'], ['.fiche .f-first', 'ls-info'], ['#detail > .f-top', 'ls-top']];
function nameLayers(on: boolean) {
  for (const [sel, name] of LAYERS) {
    const el = detail.querySelector<HTMLElement>(sel);
    if (el) el.style.viewTransitionName = on ? name : '';
  }
}

/** Fond de la fiche affichée (conteneur : image en pleine résolution + image du squelette en fond, voir prefetch.js). */
const ficheBg = () => detail.querySelector<HTMLElement>('.fiche .f-bg');

/** Changement d'adresse (events.js) : transition partagée quand elle a un sens, sinon route() tel quel. */
function nav(route: () => void) {
  const hash = location.hash || '';
  let from: HTMLElement | null = null;
  let back: HTMLImageElement | null = null;
  if (canTransition() && !running) {
    if (!state.inDetail && isFiche(hash) && clicked && performance.now() - clicked.at < CLICK_MS && clicked.img.isConnected && onScreen(clicked.img)) {
      from = clicked.img;
    } else if (state.inDetail && state.kind === 'fiche' && isHome(hash) && window.scrollY < innerHeight * 0.6) {
      const lf: unknown = state.lastFocus;
      const opener = lf instanceof Element ? lf : null;
      back = artOf(opener ? opener.closest('[data-tile], [data-open], .card') || opener : null);
      if (back) from = ficheBg();
    }
  }
  clicked = null;
  if (!from) { route(); return; }
  const src = from;
  src.style.viewTransitionName = NAME;
  if (back) nameLayers(true);
  document.documentElement.classList.add('is-morphing');
  let to = null as HTMLElement | null;
  const vt = document.startViewTransition(async () => {
    src.style.viewTransitionName = '';
    if (back) nameLayers(false);
    route();
    if (back) {
      to = back.isConnected && onScreen(back) ? back : null;
    } else {
      // Fiche préchargée (survol) : sa version complète remplace le squelette juste après ; on attend ce remplacement.
      await new Promise((r) => setTimeout(r, 0));
      to = ficheBg();
      nameLayers(true);
    }
    if (to) {
      to.style.viewTransitionName = NAME;
      const img = to.querySelector('img');
      if (img instanceof HTMLImageElement) await ready(img, DECODE_MS);
    }
  });
  running = vt;
  const end = () => {
    if (to) to.style.viewTransitionName = '';
    src.style.viewTransitionName = '';
    if (!back) nameLayers(false);
    document.documentElement.classList.remove('is-morphing');
    if (running === vt) running = null;
  };
  vt.finished.then(end, end);
  vt.ready.catch(() => { /* transition sautée (onglet masqué…) : le changement d'écran a eu lieu */ });
}

/* ------------------------------------------------------------ Fiche → lecteur ------------------------------------------------------------ */

function onPlayerEnter(root: HTMLElement) {
  if (!motionOn() || !state.inDetail || state.kind !== 'fiche') return;
  const fiche = detail.querySelector('.f-bg > img');
  if (!(fiche instanceof HTMLImageElement) || !onScreen(fiche)) return;
  const bg = root.querySelector('.lp-loading:not([hidden]) .lp-load-bg');
  const inner = root.querySelector('.lp-loading:not([hidden]) .lp-load-in');
  if (!bg) return;
  const to = getComputedStyle(bg).filter || 'none';
  bg.animate([{ filter: 'brightness(0.9) saturate(1)', scale: '1.04' }, { filter: to, scale: '1' }], { duration: 520, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
  if (inner) inner.animate([{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }], { duration: 360, delay: 140, easing: 'cubic-bezier(0.05, 0.7, 0.1, 1)', fill: 'backwards' });
}

function watchPlayer() {
  const root = document.getElementById('lsplayer');
  if (!root) return false;
  new MutationObserver(() => {
    if (root.classList.contains('is-entering') && !root.dataset.mEnter) {
      root.dataset.mEnter = '1';
      onPlayerEnter(root);
    } else if (!root.classList.contains('is-entering')) delete root.dataset.mEnter;
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
  return true;
}

/** Branché par ui/motion.js (qui fournit motionOn). */
export function initViewMorph(on: () => boolean) {
  motionOn = on;
  motionHooks.nav = nav;
  // Le lecteur est créé à sa première ouverture : on l'attend.
  if (!watchPlayer()) {
    const mo = new MutationObserver(() => { if (watchPlayer()) mo.disconnect(); });
    mo.observe(document.body, { childList: true });
  }
}
