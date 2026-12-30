import { detailEl } from './dom';
import { state } from './state';

const detail = detailEl as HTMLElement;
let motionOn = () => false;

function onScreen(img: Element) {
  const r = img.getBoundingClientRect();
  return r.width > 8 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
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
  if (!watchPlayer()) {
    const mo = new MutationObserver(() => { if (watchPlayer()) mo.disconnect(); });
    mo.observe(document.body, { childList: true });
  }
}
