import { getLayout, visibleOrder, type HomeLayout } from '../data/homeLayout';
import { t as tr } from '../i18n';

export interface HomeAvail {
  social: boolean;
  channels: boolean;
  ghost?: (id: string, title?: string) => string;
}

export function availableBlocks(o: HomeAvail): string[] {
  const off = new Set([...(o.social ? [] : ['social']), ...(o.channels ? [] : ['chan'])]);
  return ['cont', 'scenes', 'later', 'chan', 'social', 'follow', 'ai', 'top', 'svc', 'ed', 'feat', 'wk', 'up', 'live', 'tonight', 'shows', 'reg', 'col', 'lib'].filter((id) => !off.has(id));
}

const PROMO_AFTER = 3;
export const HOME_WINDOW_RADIUS = 3;

const wrap = (id: string, inner: string): string => '<div class="hb" data-hb="' + id + '">' + inner + '</div>';
const customSlot = (id: string): string => '<div id="hc-' + id + '" class="hc-slot" data-hc="' + id + '"></div>';

export const editEntryHTML = (): string =>
  '<div class="hb-edit"><a class="btn btn-ghost hb-edit-btn" href="#/accueil/modifier" data-go>' +
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' +
  tr('Personnaliser l’accueil') + '</a></div>';

export function arrangeHome(slots: Record<string, string>, avail: HomeAvail, promo: string, layout: HomeLayout = getLayout()): string {
  const ids = visibleOrder(layout, availableBlocks(avail));
  const custom = new Map(layout.rows.map((r) => [r.id, r.title]));
  const parts = ids.map((id) => wrap(id, (custom.has(id) ? customSlot(id) : (slots[id] ?? '')) + (avail.ghost?.(id, custom.get(id)) ?? '')));
  parts.splice(Math.min(PROMO_AFTER, parts.length), 0, promo);
  return parts.join('') + editEntryHTML();
}

export function unloadBlocks(blocks: readonly HTMLElement[]): void {
  const heights = blocks.map((b) => (b.dataset.virt === '1' ? 0 : b.offsetHeight));
  blocks.forEach((b, i) => unloadBlock(b, heights[i] ?? 0));
}

function unloadBlock(block: HTMLElement, h: number): void {
  if (block.dataset.virt !== '1') {
    if (h > 0) block.style.minHeight = h + 'px';
    block.dataset.virt = '1';
    block.style.contentVisibility = 'hidden';
  }
  block.querySelectorAll<HTMLImageElement>('img[src]').forEach((img) => {
    const src = img.getAttribute('src');
    if (!src) return;
    img.dataset.vsrc = src;
    img.removeAttribute('src');
  });
}

export function hydrateBlock(block: HTMLElement): void {
  if (block.dataset.virt === '1') {
    delete block.dataset.virt;
    block.style.removeProperty('content-visibility');
    block.style.removeProperty('min-height');
  }
  block.querySelectorAll<HTMLImageElement>('img[data-vsrc]').forEach((img) => {
    const src = img.dataset.vsrc;
    if (src && !img.hasAttribute('src')) img.setAttribute('src', src);
    delete img.dataset.vsrc;
  });
}

function homeBlocksOf(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.hb'));
}

export function syncHomeWindow(root: ParentNode, activeIdx: number, radius = HOME_WINDOW_RADIUS): void {
  const blocks = homeBlocksOf(root);
  const near = (i: number): boolean => Math.abs(i - activeIdx) <= radius;
  unloadBlocks(blocks.filter((_, i) => !near(i)));
  blocks.filter((_, i) => near(i)).forEach(hydrateBlock);
}

export function purgeOffscreenImages(root: ParentNode, activeIdx: number, keepRadius = 1): void {
  syncHomeWindow(root, activeIdx, keepRadius);
}

let virtWired = false;
let virtRoot: HTMLElement | null = null;
let virtActiveIdx = 0;
let windowTimer: ReturnType<typeof setTimeout> | undefined;
const WINDOW_SETTLE_MS = 320;

function activeBlockIndex(root: ParentNode, el: Element | null): number {
  const block = el?.closest<HTMLElement>('.hb');
  if (!block) return virtActiveIdx;
  const idx = homeBlocksOf(root).indexOf(block);
  return idx >= 0 ? idx : virtActiveIdx;
}

export function initHomeVirtualizer(appRoot: HTMLElement): void {
  virtRoot = appRoot;
  virtActiveIdx = 0;
  if (document.documentElement.dataset.device === 'tv') syncHomeWindow(appRoot, 0);
  if (virtWired) return;
  virtWired = true;
  document.addEventListener('focusin', (e) => {
    if (!virtRoot || document.documentElement.dataset.device !== 'tv') return;
    if (!(e.target instanceof Element) || !virtRoot.contains(e.target)) return;
    const idx = activeBlockIndex(virtRoot, e.target);
    if (idx === virtActiveIdx) return;
    virtActiveIdx = idx;
    homeBlocksOf(virtRoot).slice(Math.max(0, idx - HOME_WINDOW_RADIUS), idx + HOME_WINDOW_RADIUS + 1).forEach(hydrateBlock);
    clearTimeout(windowTimer);
    windowTimer = setTimeout(() => { if (virtRoot) syncHomeWindow(virtRoot, virtActiveIdx); }, WINDOW_SETTLE_MS);
  });
  document.addEventListener('ls-hydrate-block', (e) => {
    if (e.target instanceof HTMLElement && e.target.classList.contains('hb')) hydrateBlock(e.target);
  });
  window.addEventListener('ls-trim-memory', () => {
    if (document.documentElement.dataset.device !== 'tv') { void import('./rowWindow').then((m) => m.startRowWindow(), () => undefined); return; }
    if (virtRoot) purgeOffscreenImages(virtRoot, virtActiveIdx, 1);
  });
}
