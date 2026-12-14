/* Port du prototype (voir tools/port-prototype.mjs). */
import { setTvRailX } from '../remote/glide';
import { REDUCE } from './constants';
import { ICON } from './icons';
import { state } from './state';
import { t } from '../i18n';

// ---------- Rangées horizontales : glisser, molette, flèches ----------
const ROW_SEL = '.row,.cast-row,.vid-row';
const isTv = () => document.documentElement.dataset.device === 'tv';
let rowsRaf = 0;
const pendingRoots = new Set<ParentNode>();

function updateArrows(wrap: Element) {
  const r = wrap.querySelector(ROW_SEL);
  if (!r) return;
  const max = r.scrollWidth - r.clientWidth;
  const prev = wrap.querySelector<HTMLElement>('.row-arrow.prev');
  const next = wrap.querySelector<HTMLElement>('.row-arrow.next');
  if (prev) prev.hidden = max <= 2 || r.scrollLeft <= 2;
  if (next) next.hidden = max <= 2 || r.scrollLeft >= max - 2;
}

function restoreRowScroll(row: HTMLElement | null, left: number, railX: number) {
  if (!row) return;
  if (isTv() && railX > 0) setTvRailX(row, railX, true);
  else row.scrollLeft = left;
}

/**
 * Change le contenu d'une rangée (`change`) sans perdre le défilement horizontal ni le focus clavier / télécommande.
 * La carte focalisée est retrouvée par l'attribut `attr` (ex. `data-resume`) ; si elle a disparu, la carte de même rang.
 */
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

function decorateOne(r: HTMLElement) {
  if (r.dataset.rw || !r.parentNode) return;
  r.dataset.rw = '1';
  // Mode TV : les flèches souris (.row-arrow) sont masquées en CSS — inutile de créer des boutons ni d'écouter scroll.
  if (isTv()) return;
  const wrap = document.createElement('div');
  wrap.className = 'row-wrap';
  r.parentNode.insertBefore(wrap, r);
  wrap.appendChild(r);
  wrap.insertAdjacentHTML('beforeend', // eslint-disable-line laststream/no-html-sink -- boutons fixes, libellés traduits
    '<button type="button" class="row-arrow prev" tabindex="-1" aria-label="' + t('Faire défiler vers la gauche') + '" hidden>' + ICON.chev + '</button>' +
    '<button type="button" class="row-arrow next" tabindex="-1" aria-label="' + t('Faire défiler vers la droite') + '" hidden>' + ICON.chev + '</button>');
  r.addEventListener('scroll', () => updateArrows(wrap), { passive: true });
  wrap.addEventListener('mouseenter', () => updateArrows(wrap));
  updateArrows(wrap);
}

function flushDecorate() {
  rowsRaf = 0;
  if (isTv()) { pendingRoots.clear(); return; }
  const roots = Array.from(pendingRoots);
  pendingRoots.clear();
  for (const root of roots) {
    if (root instanceof HTMLElement && root.matches(ROW_SEL)) decorateOne(root);
    root.querySelectorAll<HTMLElement>(ROW_SEL).forEach(decorateOne);
  }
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

// La molette verticale fait toujours défiler la page : les rangées se parcourent au glisser, aux flèches ou au trackpad.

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
