const KEY = 'lsLayer';
const BOOT = Math.random().toString(36).slice(2, 8);
const SKIP_MS = 1500;

const stack: { id: string; close: () => void }[] = [];
let seq = 0;
let skipAt = 0;
let pressHref = '';

function layerOfState(): string | null {
  try {
    const s = history.state;
    return s && typeof s[KEY] === 'string' ? s[KEY] : null;
  } catch (_) { return null; }
}
const here = () => ({ layer: layerOfState(), href: location.href });
let last = here();

const live = (id: string | null) => !!id && stack.some((l) => l.id === id);

function skip() {
  skipAt = Date.now();
  history.back();
}

export function pushLayer(close: () => void): () => void {
  const id = BOOT + ':' + ++seq;
  try { history.pushState({ [KEY]: id }, '', location.href); } catch (_) { return () => {}; }
  const entry = { id, close };
  stack.push(entry);
  last = { layer: id, href: location.href };
  return () => {
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
  };
}

export const hasLayers = () => stack.length > 0;

export function handlePopState(): boolean {
  const prev = last;
  const cur = here();
  last = cur;
  const sameHref = cur.href === prev.href;
  const skipping = Date.now() - skipAt < SKIP_MS;
  skipAt = 0;
  if (!skipping) pressHref = prev.href;
  let closed = false;
  while (stack.length && (stack[stack.length - 1] as { id: string }).id !== cur.layer) {
    const top = stack.pop() as { close: () => void };
    closed = true;
    try { top.close(); } catch (_) {}
  }
  if (closed) return sameHref;
  if (cur.layer && !live(cur.layer)) { skip(); return sameHref; }
  if (cur.href === pressHref && prev.layer && !live(prev.layer)) { skip(); return sameHref; }
  return skipping ? sameHref : false;
}

window.addEventListener('hashchange', () => { last = here(); });

export function resetBackStack() {
  stack.length = 0;
  skipAt = 0;
  pressHref = '';
  last = here();
}
