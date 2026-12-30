type Axis = 'left' | 'top';
interface Run { target: number; pos: number; v: number; raf: number; last: number; bounded: boolean }

const OMEGA = 13;
const STALE_MS = 250;
const TV_RAIL_SEL = '.row, .cast-row, .vid-row, .f-posters, .wk-track';
const RAIL_TRANSITION = 'transform 220ms cubic-bezier(0.2, 0, 0, 1)';
const runs = new WeakMap<Element, Partial<Record<Axis, Run>>>();

let cachedMqFn: typeof window.matchMedia | undefined;
let cachedMq: MediaQueryList | null = null;

function reduced(): boolean {
  const fn = typeof matchMedia === 'function' ? matchMedia : undefined;
  if (!fn) return false;
  if (fn !== cachedMqFn) {
    cachedMqFn = fn;
    cachedMq = fn('(prefers-reduced-motion: reduce)');
  }
  return !!cachedMq?.matches;
}

const isTv = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.device === 'tv';
const isTvGpuRail = (el: Element): el is HTMLElement => isTv() && el instanceof HTMLElement && el.matches(TV_RAIL_SEL);

const read = (el: Element, axis: Axis): number => (axis === 'top' ? el.scrollTop : el.scrollLeft);
function write(el: Element, axis: Axis, v: number): void {
  if (axis === 'top') el.scrollTop = v;
  else el.scrollLeft = v;
}

function maxScrollOf(el: Element, axis: Axis): number {
  return axis === 'top' ? Math.max(0, el.scrollHeight - el.clientHeight) : Math.max(0, el.scrollWidth - el.clientWidth);
}

function prepareTvRail(el: HTMLElement): void {
  if (el.dataset.tvRailPrep === '1') return;
  el.dataset.tvRailPrep = '1';
  el.dataset.railPadEnd = String(parseFloat(getComputedStyle(el).paddingInlineEnd) || 0);
  el.style.overflow = 'visible';
  el.style.contain = 'layout style';
  const parent = el.parentElement;
  if (parent && parent !== document.body && parent !== document.documentElement) {
    const pr = parent.getBoundingClientRect();
    const rr = el.getBoundingClientRect();
    const left = Math.min(0, Math.round(rr.left - pr.left));
    const right = Math.min(0, Math.round(pr.right - rr.right));
    parent.style.clipPath = 'inset(-100vh ' + right + 'px -100vh ' + left + 'px)';
    parent.style.overflowY = 'visible';
  }
}

export function setTvRailX(el: HTMLElement, value: number, instant = false): number {
  prepareTvRail(el);
  const viewW = Math.min(el.clientWidth || innerWidth, el.parentElement?.clientWidth || innerWidth);
  const rawMax = Math.max(0, el.scrollWidth + (Number(el.dataset.railPadEnd) || 0) - viewW);
  const clamped = Math.round(Math.max(0, rawMax > 0 ? Math.min(rawMax, value) : value));
  const sign = document.documentElement.dir === 'rtl' ? 1 : -1;
  el.dataset.railX = String(clamped);
  el.style.transition = instant || reduced() ? 'none' : RAIL_TRANSITION;
  el.style.transform = clamped === 0 ? 'translate3d(0px, 0, 0)' : 'translate3d(' + (sign * clamped) + 'px, 0, 0)';
  if (el.scrollLeft !== 0) el.scrollLeft = 0;
  return clamped;
}

export function springStep(s: { pos: number; v: number }, target: number, dtMs: number): { pos: number; v: number } {
  const dt = Math.min(Math.max(dtMs, 0), 32) / 1000;
  const v = s.v + (OMEGA * OMEGA * (target - s.pos) - 2 * OMEGA * s.v) * dt;
  return { pos: s.pos + v * dt, v };
}

export function glideTo(el: Element, axis: Axis, value: number): void {
  if (axis === 'left' && isTvGpuRail(el)) {
    setTvRailX(el, value, false);
    return;
  }
  const all = runs.get(el) ?? {};
  runs.set(el, all);
  const run = all[axis];
  const rawMax = maxScrollOf(el, axis);
  const bounded = rawMax > 0;
  const target = bounded ? Math.max(0, Math.min(rawMax, value)) : Math.max(0, value);
  if (reduced()) {
    if (run) cancelAnimationFrame(run.raf);
    delete all[axis];
    write(el, axis, target);
    return;
  }
  if (run && performance.now() - run.last < STALE_MS) { run.target = target; run.bounded = bounded; return; }
  if (run) cancelAnimationFrame(run.raf);
  const r: Run = { target, pos: read(el, axis), v: 0, raf: 0, last: performance.now(), bounded };
  all[axis] = r;
  const stop = (): void => { delete all[axis]; };
  const frame = (now: number): void => {
    if (all[axis] !== r) return;
    const cur = read(el, axis);
    if (Math.abs(cur - r.pos) > 2) { r.pos = cur; r.v = 0; }
    const next = springStep(r, r.target, now - r.last);
    r.last = now;
    r.pos = next.pos;
    r.v = next.v;
    if (Math.abs(r.target - r.pos) < 0.5 && Math.abs(r.v) < 5) { write(el, axis, r.target); stop(); return; }
    write(el, axis, r.pos);
    if (!r.bounded && Math.abs(read(el, axis) - r.pos) > 2) { stop(); return; }
    r.raf = requestAnimationFrame(frame);
  };
  r.raf = requestAnimationFrame(frame);
}
