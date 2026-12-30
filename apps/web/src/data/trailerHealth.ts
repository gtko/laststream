export const FAIL_STORAGE_KEY = 'ls.trailerFail';
export const FAIL_TTL_MS = 7 * 24 * 3600 * 1000;
export const FAIL_MAX = 200;

type FailMap = Record<string, number>;

let lastRaw: string | null = null;
let lastParsed: unknown = null;

function read(now: number): FailMap {
  const out: FailMap = {};
  try {
    const raw = globalThis.localStorage?.getItem(FAIL_STORAGE_KEY) ?? null;
    if (raw !== lastRaw) {
      lastParsed = raw ? JSON.parse(raw) : null;
      lastRaw = raw;
    }
    const parsed = lastParsed;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, t] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof t === 'number' && Number.isFinite(t) && now - t < FAIL_TTL_MS) out[k] = t;
      }
    }
  } catch {
    lastRaw = null;
    lastParsed = null;
  }
  return out;
}

export function markTrailerFailed(key: string, now: number = Date.now()): void {
  if (!key) return;
  const map = read(now);
  map[key] = now;
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, FAIL_MAX);
  try { globalThis.localStorage?.setItem(FAIL_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries))); } catch {}
}

export function isTrailerFailed(key: string, now: number = Date.now()): boolean {
  return !!key && key in read(now);
}

export function parseYoutubeError(data: unknown): number | null {
  let d: unknown = data;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { return null; }
  }
  if (!d || typeof d !== 'object') return null;
  const m = d as { event?: unknown; info?: unknown };
  return m.event === 'onError' && typeof m.info === 'number' ? m.info : null;
}

export function isUnplayableError(code: number | null): boolean {
  return typeof code === 'number' && Number.isFinite(code);
}
