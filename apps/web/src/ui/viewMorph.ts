import { motionHooks } from './motionHooks';
import { detailEl } from './dom';
import { hv } from './hover';
import { state } from './state';

const NAME = 'ls-art';
const detail = detailEl as HTMLElement;
const CLICK_MS = 1200;
const DECODE_MS = 160;

let motionOn = () => false;

const canTransition = () => typeof document.startViewTransition === 'function' && motionOn();

function artOf(el: Element | null) {
  if (!(el instanceof Element)) return null;
  const img = el.querySelector('.card-media > img, .up-media img, .card-media img, img');
  return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0 ? img : null;
}

function onScreen(img: Element) {
  const r = img.getBoundingClientRect();
  return r.width > 8 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
}

let clicked: { img: HTMLImageElement; at: number } | null = null;
document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  let src: Element | null = null;
  if (t.closest('#hovercard')) src = hv.tile;
  else src = t.closest('[data-open], [data-info], [data-tile]');
  const img = artOf(src);
  clicked = img ? { img, at: performance.now() } : null;
}, true);

const isFiche = (h: string) => /^#\/(movie|tv)\//.test(h);
const isHome = (h: string) => !h || h === '#' || h === '#/';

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

const LAYERS: [string, string][] = [['.fiche .f-scrim', 'ls-scrim'], ['.fiche .f-first', 'ls-info'], ['#detail > .f-top', 'ls-top']];
function nameLayers(on: boolean) {
  for (const [sel, name] of LAYERS) {
    const el = detail.querySelector<HTMLElement>(sel);
    if (el) el.style.viewTransitionName = on ? name : '';
  }
}

const ficheBg = () => detail.querySelector<HTMLElement>('.fiche .f-bg');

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
  vt.ready.catch(() => {});
}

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

export function initViewMorph(on: () => boolean) {
  motionOn = on;
  motionHooks.nav = nav;
  if (!watchPlayer()) {
    const mo = new MutationObserver(() => { if (watchPlayer()) mo.disconnect(); });
    mo.observe(document.body, { childList: true });
  }
}
