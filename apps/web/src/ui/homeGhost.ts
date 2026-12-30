import { BLOCKS } from '../data/homeLayout';
import { keepVisible } from '../data/homeFilters';
import { readMemory, type GhostCard, type GhostRow, type HomeMemory } from '../data/homeMemory';
import { esc } from './util';

const EXPECTED = new Set(['scenes', 'ai', 'top', 'svc', 'ed', 'feat', 'wk', 'up', 'live', 'tonight', 'shows', 'col']);
const EMPTY_CARDS = 8;
const SAVE_DELAY_MS = 1500;
const LABELS = new Map<string, string>(BLOCKS.map((b) => [b.id, b.label]));
export const REAL = 'section.row-section:not(.hg)';

let memory: HomeMemory = { vw: 0, rows: {}, off: [] };
let saveTimer = 0;

export function openMemory(): void {
  clearTimeout(saveTimer);
  memory = readMemory();
}

function cardHTML(card: GhostCard | null, r: GhostRow | null): string {
  const fixed = r?.w && r.m ? r : null;
  const box = fixed ? ' style="width:' + fixed.w + 'px;flex-basis:' + fixed.w + 'px"' : '';
  const media = '<span class="card-media"' + (fixed ? ' style="aspect-ratio:auto;height:' + fixed.m + 'px"' : '') + '>' +
    (card?.i ? '<img src="' + esc(card.i) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '') + '</span>';
  const name = '<span class="card-title">' + (card ? esc(card.n) : '&nbsp;') + '</span>';
  return card?.h
    ? '<a class="card hg-card" tabindex="-1" href="' + esc(card.h) + '" data-go' + box + '>' + media + name + '</a>'
    : '<span class="card hg-card"' + box + '>' + media + name + '</span>';
}

function stillVisible(c: GhostCard): boolean {
  const m = /^#\/(movie|tv)\/(\d+)$/.exec(c.h ?? '');
  return !m || keepVisible([{ key: m[1] + ':' + m[2], type: m[1], id: Number(m[2]) }] as never).length > 0;
}

function rowHTML(id: string, title: string, r: GhostRow | null): string {
  const same = memory.vw === window.innerWidth;
  const shape = same ? r : null;
  const known = r ? r.c.filter(stillVisible) : [];
  const cards = r ? known.map((c) => cardHTML(c, shape)) : Array.from({ length: EMPTY_CARDS }, () => cardHTML(null, shape));
  return '<section class="row-section hg" data-hg="' + esc(id) + '" data-m-seen="1" aria-hidden="true"' + (shape?.y ? ' style="min-height:' + shape.y + 'px"' : '') + '>' +
    '<p class="row-title">' + esc(title) + '</p><div class="hg-row">' + cards.join('') + '</div></section>';
}

export function ghostBlock(id: string, title = LABELS.get(id) ?? '', skip = ''): string {
  if (memory.off.includes(id)) return '';
  const known = memory.rows[id];
  const html = known ? known.filter((r) => !skip || r.id !== skip).map((r) => rowHTML(r.id, r.t || title, r)).join('')
    : EXPECTED.has(id) || !LABELS.has(id) ? rowHTML(id, title, null) : '';
  return html && '<div class="hg-box">' + html + '</div>';
}

export function ghostRegistry(defs: readonly { id: string; title: string }[]): string {
  return defs.map((d) => {
    const r = memory.rows['reg/' + d.id]?.[0] ?? null;
    const title = r?.t || d.title;
    return title && !memory.off.includes('reg/' + d.id) ? rowHTML(d.id, title, r) : '';
  }).join('');
}

function calm(el: HTMLElement, ghost: Element | null): void {
  el.dataset.mSeen = '1';
  el.classList.remove('m-pre', 'm-in');
  if (!ghost) return;
  const loaded = new Set(Array.from(ghost.querySelectorAll('img')).filter((i) => i.complete && i.naturalWidth > 0).map((i) => i.src));
  el.querySelectorAll('img').forEach((img) => {
    if (!loaded.has(img.src)) return;
    img.dataset.mImg = '1';
    img.classList.remove('m-img');
    img.decoding = 'sync';
    img.loading = 'eager';
  });
}

function drop(ghost: Element | null): void {
  const box = ghost?.closest('.hg-box');
  ghost?.remove();
  if (box && !box.firstElementChild) box.remove();
}

export function settleRegistry(slot: ParentNode, id: string, el: HTMLElement | null): void {
  const ghost = slot.querySelector('.hg[data-hg="' + CSS.escape(id) + '"]');
  if (el && ghost) calm(el, ghost);
  drop(ghost);
  mark('reg/' + id, !el);
}

function mark(id: string, empty: boolean): void {
  memory.off = memory.off.filter((x) => x !== id);
  if (empty) { memory.off.push(id); delete memory.rows[id]; }
  scheduleSave();
}

export function settleBlock(id: string): void {
  const hb = document.querySelector('.hb[data-hb="' + CSS.escape(id) + '"]');
  if (!hb) return;
  hb.querySelector(':scope > .hg-box')?.remove();
  mark(id, !hb.querySelector(REAL));
}

function onAdded(hb: Element, added: HTMLElement): void {
  if (!added.matches(REAL)) return;
  const ghosts = Array.from(hb.querySelectorAll<HTMLElement>(':scope > .hg-box > .hg'));
  const ghost = ghosts.find((g) => g.dataset.hg === added.id) ?? (added.id === 'reprendre' ? null : ghosts[0] ?? null);
  if (!ghost) return;
  calm(added, ghost);
  drop(ghost);
}

let mo: MutationObserver | null = null;

export function watchGhosts(root: ParentNode): void {
  mo?.disconnect();
  mo = null;
  scheduleSave();
  if (typeof MutationObserver !== 'function') return;
  mo = new MutationObserver((records) => {
    for (const rec of records) {
      const hb = (rec.target as Element).closest('.hb');
      if (hb) rec.addedNodes.forEach((n) => { if (n instanceof HTMLElement) onAdded(hb, n); });
    }
    scheduleSave();
  });
  root.querySelectorAll('.hb > :not(.hg-box, #reg-slot)').forEach((slot) => mo?.observe(slot, { childList: true }));
}

function scheduleSave(): void {
  clearTimeout(saveTimer);
  const kept = memory;
  saveTimer = window.setTimeout(() => { void import('./homeRemember').then((m) => { if (memory === kept) m.rememberHome(kept); }, () => undefined); }, SAVE_DELAY_MS);
}
