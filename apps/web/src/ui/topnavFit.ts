export function foldCount(widths: readonly number[], gap: number, overflow: number): number {
  let freed = 0;
  let n = 0;
  while (freed < overflow && n < widths.length) {
    freed += widths[widths.length - 1 - n]! + gap;
    n += 1;
  }
  return n;
}

const EPS = 0.5;

function overflowOf(bar: HTMLElement, nav: HTMLElement): number {
  const last = nav.lastElementChild as HTMLElement | null;
  const navOver = last ? last.getBoundingClientRect().right - nav.getBoundingClientRect().right : 0;
  return Math.max(navOver, bar.scrollWidth - bar.clientWidth);
}

export function fitTopbar(bar: HTMLElement): void {
  const nav = bar.querySelector<HTMLElement>('.nav');
  if (!nav) return;
  const links = Array.from(nav.querySelectorAll<HTMLElement>(':scope > .nav-wide'));
  bar.classList.remove('nav-tight');
  links.forEach((a) => a.classList.remove('is-folded'));
  const shown = links.filter((a) => getComputedStyle(a).display !== 'none');
  const folded = new Set(links.filter((a) => !shown.includes(a)));
  const overflow = overflowOf(bar, nav);
  if (overflow > EPS) {
    const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
    const n = foldCount(shown.map((a) => a.getBoundingClientRect().width), gap, overflow);
    shown.slice(shown.length - n).forEach((a) => folded.add(a));
  }
  folded.forEach((a) => a.classList.add('is-folded'));
  if (folded.size === links.length && overflowOf(bar, nav) > EPS) bar.classList.add('nav-tight');
  const ids = new Set(Array.from(folded, (a) => a.dataset.navId));
  const compact = nav.querySelector<HTMLElement>('.nav-pop-compact');
  if (!compact) return;
  let any = false;
  compact.querySelectorAll<HTMLElement>('li[data-nav-id]').forEach((li) => {
    const on = ids.has(li.dataset.navId);
    li.hidden = !on;
    any = any || on;
  });
  compact.hidden = !any;
}

const watched = new WeakSet<Element>();
let resize: ResizeObserver | null = null;

function fitAllTopbars(): void {
  document.querySelectorAll<HTMLElement>('.topbar').forEach((bar) => {
    if (resize && !watched.has(bar)) {
      watched.add(bar);
      resize.observe(bar);
    }
    fitTopbar(bar);
  });
}

let ready = false;
export function initTopnavFit(): void {
  if (ready || typeof window === 'undefined') return;
  ready = true;
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver((entries) => entries.forEach((e) => fitTopbar(e.target as HTMLElement)));
  }
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; fitAllTopbars(); });
  };
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver((records) => {
      if (records.some((r) => Array.from(r.addedNodes).some((n) => n instanceof Element && (n.matches('.topbar, .nav-wide') || !!n.querySelector('.topbar'))))) schedule();
    }).observe(document.body, { childList: true, subtree: true });
  }
  window.addEventListener('resize', schedule, { passive: true });
  void document.fonts?.ready.then(schedule, () => undefined);
  schedule();
}
