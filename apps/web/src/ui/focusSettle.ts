const FAST_GAP_MS = 220;
const FAST_HOLD_MS = 260;

interface Sub { cb: (el: HTMLElement) => void; delay: number; timer: ReturnType<typeof setTimeout> | null }

const subs = new Set<Sub>();
let wired = false;
let lastKeyAt = -Infinity;
let fastUntil = -Infinity;

function armSub(sub: Sub, el: HTMLElement): void {
  if (sub.timer !== null) clearTimeout(sub.timer);
  sub.timer = setTimeout(() => {
    sub.timer = null;
    if (typeof document === 'undefined') return;
    if (document.activeElement === el && el.isConnected) sub.cb(el);
  }, sub.delay);
}

function onFocusIn(e: FocusEvent): void {
  const el = e.target;
  if (!(el instanceof HTMLElement) || el === document.body) {
    for (const s of subs) { if (s.timer !== null) { clearTimeout(s.timer); s.timer = null; } }
    return;
  }
  for (const s of subs) armSub(s, el);
}

function ensureWired(): void {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  document.addEventListener('focusin', onFocusIn);
}

export function markUserKeyActivity(): void {
  const now = performance.now();
  if (now - lastKeyAt < FAST_GAP_MS) fastUntil = now + FAST_HOLD_MS;
  lastKeyAt = now;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  for (const s of subs) {
    if (s.timer === null) continue;
    clearTimeout(s.timer);
    s.timer = null;
    if (active instanceof HTMLElement && active !== document.body && active.isConnected) armSub(s, active);
  }
}

export function isFastScrolling(): boolean {
  return performance.now() < fastUntil;
}

export function onFocusSettle(cb: (el: HTMLElement) => void, delayMs = 220): () => void {
  ensureWired();
  const sub: Sub = { cb, delay: delayMs, timer: null };
  subs.add(sub);
  return () => {
    if (sub.timer !== null) clearTimeout(sub.timer);
    sub.timer = null;
    subs.delete(sub);
  };
}
