import { QUIET_CLASS } from './playback';

export const QUIET_GAP_PX = 12;

function ringRoom(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).getPropertyValue('--ring-room')) || 0;
}
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';
const SETTLE_MS = 600;

interface QuietSel { title: string; anchor: string; box: string }

const FICHE: QuietSel = { title: '.f-info .f-title', anchor: '.f-actions > .btn-primary', box: '.f-info' };
export const HERO_QUIET: QuietSel = { title: '.hero-title', anchor: '.hero-actions > .btn-primary', box: '.hero-content' };

let ctl: (() => void) | null = null;

const reduced = () => !!(window.matchMedia && window.matchMedia(REDUCED_QUERY).matches);
const px = (n: number): string => Math.round(n * 100) / 100 + 'px';

function pagePos(el: HTMLElement) {
  let x = 0, y = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop; }
  return { x, y };
}

function quietOffset(title: HTMLElement, anchor: HTMLElement) {
  const t = pagePos(title);
  const a = pagePos(anchor);
  return { dx: a.x - t.x, dy: Math.max(0, a.y - QUIET_GAP_PX - ringRoom(anchor) - (t.y + title.offsetHeight)) };
}

export function quietGlide(zone: Element | null | undefined, sel: QuietSel): (() => void) | null {
  const box = zone && zone.querySelector(sel.box);
  if (!box || !box.querySelector(sel.title) || !box.querySelector(sel.anchor)) return null;
  const ac = new AbortController();
  const z = zone as Element;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const title = () => z.querySelector<HTMLElement>(sel.title);
  const apply = () => {
    const t = title();
    const a = z.querySelector<HTMLElement>(sel.anchor);
    if (stopped || !t || !a) return;
    const { dx, dy } = quietOffset(t, a);
    t.style.setProperty('--f-qx', px(dx));
    t.style.setProperty('--f-qy', px(dy));
  };
  const quiet = () => z.classList.contains(QUIET_CLASS);
  const settle = (on?: boolean) => {
    clearTimeout(timer);
    const t = title();
    if (!t) return;
    if (reduced()) {
      t.style.transition = 'none';
      t.style.willChange = '';
      return;
    }
    t.style.removeProperty('transition');
    if (on !== undefined) {
      t.style.willChange = 'transform';
      timer = setTimeout(() => { t.style.willChange = ''; }, SETTLE_MS);
    }
  };
  let was = quiet();
  const mo = new MutationObserver((records) => {
    if (records.some((r) => r.type === 'childList')) apply();
    const now = quiet();
    if (now === was) return;
    was = now;
    settle(now);
  });
  mo.observe(z, { attributes: true, attributeFilter: ['class'] });
  mo.observe(box, { childList: true });
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(apply);
    ro.observe(title() as HTMLElement);
    ro.observe(box);
  }
  window.addEventListener('resize', apply, { signal: ac.signal });
  settle();
  apply();
  return () => {
    if (stopped) return;
    stopped = true;
    ac.abort();
    mo.disconnect();
    if (ro) ro.disconnect();
    clearTimeout(timer);
    const t = title();
    if (t) {
      t.style.removeProperty('--f-qx');
      t.style.removeProperty('--f-qy');
      t.style.removeProperty('transition');
      t.style.willChange = '';
    }
  };
}

export function ficheQuietSetup(zone: Element | null): void {
  ficheQuietStop();
  ctl = quietGlide(zone, FICHE);
}

export function ficheQuietStop(): void {
  if (!ctl) return;
  const stop = ctl;
  ctl = null;
  stop();
}
