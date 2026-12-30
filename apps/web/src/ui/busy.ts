const running = new Set<string>();
const cooling = new Map<string, number>();
const ids = new WeakMap<object, number>();
let seq = 0;

export const TOGGLE_COOLDOWN_MS = 350;
export const PLAY_COOLDOWN_MS = 400;
export const MAX_LOCK_MS = 20000;

export function elKey(prefix: string, el: object) {
  let id = ids.get(el);
  if (!id) { id = ++seq; ids.set(el, id); }
  return prefix + '#' + id;
}

const prevDisabled = new WeakMap<Element, string | null>();

export function setBusy(el: unknown, on: boolean) {
  if (!(el instanceof Element)) return;
  el.classList.toggle('is-busy', on);
  if (on) {
    prevDisabled.set(el, el.getAttribute('aria-disabled'));
    el.setAttribute('aria-busy', 'true');
    el.setAttribute('aria-disabled', 'true');
    return;
  }
  el.removeAttribute('aria-busy');
  const prev = prevDisabled.get(el);
  prevDisabled.delete(el);
  if (prev === null || prev === undefined) el.removeAttribute('aria-disabled'); else el.setAttribute('aria-disabled', prev);
}

export function isLocked(key: string) {
  if (running.has(key)) return true;
  const until = cooling.get(key);
  if (until === undefined) return false;
  if (Date.now() < until) return true;
  cooling.delete(key);
  return false;
}

export function runOnce<T>(key: string, fn: () => T, { el = null as Element | null, cooldown = 0, maxMs = MAX_LOCK_MS } = {}): T | undefined {
  if (isLocked(key)) return undefined;
  running.add(key);
  setBusy(el, true);
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    running.delete(key);
    setBusy(el, false);
    if (cooldown > 0) cooling.set(key, Date.now() + cooldown);
  };
  timer = setTimeout(release, maxMs);
  let out: T;
  try {
    out = fn();
  } catch (err) {
    release();
    throw err;
  }
  if (out && typeof (out as { then?: unknown }).then === 'function') return (out as unknown as Promise<unknown>).then((v) => { release(); return v; }, (err: unknown) => { release(); throw err; }) as T;
  release();
  return out;
}

export function resetBusy() {
  running.clear();
  cooling.clear();
}
