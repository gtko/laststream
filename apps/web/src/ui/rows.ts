import { setTvRailX } from '../remote/glide';
import { REDUCE } from './constants';
import { ICON } from './icons';
import { state } from './state';
import { t } from '../i18n';

const ROW_SEL = '.row,.cast-row,.vid-row';
const isTv = () => document.documentElement.dataset.device === 'tv';
let rowsRaf = 0;
const pendingRoots = new Set<ParentNode>();

const setHidden = (el: HTMLElement | null, hidden: boolean) => { if (el && el.hidden !== hidden) el.hidden = hidden; };

function measureArrows(wrap: Element): (() => void) | null {
  const r = wrap.querySelector(ROW_SEL);
  if (!r) return null;
  const max = r.scrollWidth - r.clientWidth;
  const left = r.scrollLeft;
  return () => {
    setHidden(wrap.querySelector<HTMLElement>('.row-arrow.prev'), max <= 2 || left <= 2);
    setHidden(wrap.querySelector<HTMLElement>('.row-arrow.next'), max <= 2 || left >= max - 2);
  };
}

function updateArrows(wrap: Element) { measureArrows(wrap)?.(); }

function restoreRowScroll(row: HTMLElement | null, left: number, railX: number) {
  if (!row) return;
  if (isTv() && railX > 0) setTvRailX(row, railX, true);
  else row.scrollLeft = left;
}

export function keepRowState(slot: Element, change: () => void, attr: string) {
  const before = slot.querySelector<HTMLElement>(ROW_SEL);
  const left = before?.scrollLeft ?? 0;
  const railX = Number(before?.dataset.railX ?? 0);
  const act = document.activeElement;
  const focused = act instanceof HTMLElement && attr && act.hasAttribute(attr) && slot.contains(act) ? act : null;
  const cards = () => Array.from(slot.querySelectorAll<HTMLElement>('[' + attr + ']'));
  const idx = focused ? cards().indexOf(focused) : -1;
  const id = focused?.getAttribute(attr) ?? null;
  change();
  restoreRowScroll(slot.querySelector<HTMLElement>(ROW_SEL), left, railX);
  if (!focused) return;
  const all = cards();
  const back = all.find((el) => el.getAttribute(attr) === id) || all[Math.min(idx, all.length - 1)];
  if (back) back.focus({ preventScroll: true });
}

function decorateOne(r: HTMLElement): HTMLElement | null {
  if (r.dataset.rw || !r.parentNode) return null;
  r.dataset.rw = '1';
  if (isTv()) return null;
  const wrap = document.createElement('div');
  wrap.className = 'row-wrap';
  r.parentNode.insertBefore(wrap, r);
  wrap.appendChild(r);
  wrap.insertAdjacentHTML('beforeend', // eslint-disable-line laststream/no-html-sink
    '<button type="button" class="row-arrow prev" tabindex="-1" aria-label="' + t('Faire défiler vers la gauche') + '" hidden>' + ICON.chev + '</button>' +
    '<button type="button" class="row-arrow next" tabindex="-1" aria-label="' + t('Faire défiler vers la droite') + '" hidden>' + ICON.chev + '</button>');
  r.addEventListener('scroll', () => updateArrows(wrap), { passive: true });
  wrap.addEventListener('mouseenter', () => updateArrows(wrap));
  return wrap;
}

function flushDecorate() {
  rowsRaf = 0;
  if (isTv()) { pendingRoots.clear(); return; }
  const roots = Array.from(pendingRoots);
  pendingRoots.clear();
  const wraps: HTMLElement[] = [];
  const decorate = (r: HTMLElement) => { const wrap = decorateOne(r); if (wrap) wraps.push(wrap); };
  for (const root of roots) {
    if (root instanceof HTMLElement && root.matches(ROW_SEL)) decorate(root);
    root.querySelectorAll<HTMLElement>(ROW_SEL).forEach(decorate);
  }
  wraps.map(measureArrows).forEach((paint) => paint?.());
}

function observeRows() {
  const mo = new MutationObserver((records) => {
    if (isTv()) return;
    for (const rec of records) {
      for (const n of rec.addedNodes) {
        if (n instanceof HTMLElement && (n.matches(ROW_SEL) || n.firstElementChild)) pendingRoots.add(n);
      }
    }
    if (pendingRoots.size && !rowsRaf) rowsRaf = requestAnimationFrame(flushDecorate);
  });
  const targets = [document.getElementById('app'), document.getElementById('detail')].filter((n): n is HTMLElement => !!n);
  if (targets.length) targets.forEach((n) => mo.observe(n, { childList: true, subtree: true }));
  else if (document.body) mo.observe(document.body, { childList: true, subtree: true });
}

if ('MutationObserver' in window) {
  if (document.body) observeRows();
  else document.addEventListener('DOMContentLoaded', observeRows, { once: true });
}

document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || !(e.target instanceof Element)) return;
  const r = e.target.closest<HTMLElement>(ROW_SEL);
  if (!r || r.scrollWidth <= r.clientWidth + 2) return;
  state.dragRow = { r, x: e.clientX, sl: r.scrollLeft, moved: false };
});
document.addEventListener('pointermove', (e) => {
  if (!state.dragRow) return;
  const dx = e.clientX - state.dragRow.x;
  if (!state.dragRow.moved && Math.abs(dx) > 6) { state.dragRow.moved = true; state.dragRow.r.classList.add('is-dragging'); }
  if (state.dragRow.moved) { state.dragRow.r._wt = null; state.dragRow.r.scrollLeft = state.dragRow.sl - dx; e.preventDefault(); }
});
const endDrag = () => {
  if (!state.dragRow) return;
  if (state.dragRow.moved) { state.suppressClick = true; setTimeout(() => { state.suppressClick = false; }, 0); }
  state.dragRow.r.classList.remove('is-dragging');
  state.dragRow = null;
};
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);
document.addEventListener('click', (e) => {
  if (state.suppressClick) { e.stopPropagation(); e.preventDefault(); }
}, true);
document.addEventListener('dragstart', (e) => {
  if (e.target instanceof Element && e.target.closest(ROW_SEL)) e.preventDefault();
});
document.addEventListener('click', (e) => {
  const a = e.target instanceof Element && e.target.closest('.row-arrow');
  if (!a) return;
  e.preventDefault();
  const r = (a.parentNode as Element).querySelector(ROW_SEL);
  if (r) r.scrollBy({ left: (a.classList.contains('prev') ? -1 : 1) * r.clientWidth * 0.85, behavior: REDUCE ? 'auto' : 'smooth' });
});
