import { hydrateBlock, unloadBlock } from './homeBlocks';

const SECTION = '.row-section';
const KEEP_MARGIN = '120% 0px 120% 0px';

let io: IntersectionObserver | null = null;
let mo: MutationObserver | null = null;

const mayUnload = (el: HTMLElement): boolean => el.offsetHeight > 0 && !el.contains(document.activeElement);

function onSeen(entries: IntersectionObserverEntry[]): void {
  const far = entries.filter((e) => !e.isIntersecting && e.target.isConnected).map((e) => e.target as HTMLElement).filter(mayUnload);
  for (const e of entries) if (e.isIntersecting) hydrateBlock(e.target as HTMLElement);
  far.forEach(unloadBlock);
}

function watch(node: Node): void {
  if (!(node instanceof HTMLElement)) return;
  if (node.matches(SECTION)) io?.observe(node);
  else if (node.firstElementChild) node.querySelectorAll<HTMLElement>(SECTION).forEach((el) => io?.observe(el));
}

const roots = (): HTMLElement[] => ['app', 'detail'].map((id) => document.getElementById(id)).filter((el): el is HTMLElement => !!el);

function sweep(): void {
  const keep = window.innerHeight * 1.2;
  const far = roots().flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>(SECTION))).filter((el) => {
    const box = el.getBoundingClientRect();
    return box.height > 0 && (box.bottom < -keep || box.top > window.innerHeight + keep);
  }).filter(mayUnload);
  far.forEach(unloadBlock);
}

export function startRowWindow(): void {
  if (io || document.documentElement.dataset.device === 'tv' || typeof IntersectionObserver !== 'function') return;
  io = new IntersectionObserver(onSeen, { rootMargin: KEEP_MARGIN });
  mo = new MutationObserver((records) => { for (const r of records) r.addedNodes.forEach(watch); });
  for (const root of roots()) {
    watch(root);
    mo.observe(root, { childList: true, subtree: true });
  }
  sweep();
}

export function stopRowWindow(): void {
  io?.disconnect();
  mo?.disconnect();
  io = null;
  mo = null;
  document.querySelectorAll<HTMLElement>(SECTION + '[data-virt="1"]').forEach(hydrateBlock);
}
