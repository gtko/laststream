export type Verdict = 'readable' | 'torrents' | 'unknown';

export interface CheckRecord {
  at: number;
  verdict: Verdict;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'laststream.srcCheck.';
const VERDICTS: string[] = ['readable', 'torrents', 'unknown'];

const memory = new Map<string, CheckRecord>();

function isReadableUrl(raw: string, addonOrigin: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const { protocol } = new URL(trimmed, addonOrigin);
    return protocol === 'http:' || protocol === 'https:';
  } catch (_) {
    return false;
  }
}

export function classifyStreams(streams: unknown, addonOrigin: string): Verdict {
  if (!Array.isArray(streams) || !streams.length) return 'unknown';
  let torrents = false;
  for (const item of streams) {
    if (!item || typeof item !== 'object') continue;
    const st = item as Record<string, unknown>;
    if (typeof st.url === 'string' && isReadableUrl(st.url, addonOrigin)) return 'readable';
    if (typeof st.infoHash === 'string' && st.infoHash.trim() !== '') torrents = true;
  }
  return torrents ? 'torrents' : 'unknown';
}

export function checkKey(manifestUrl: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < manifestUrl.length; i += 1) {
    h ^= manifestUrl.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function readCheck(key: string): CheckRecord | null {
  const known = memory.get(key);
  if (known) return known;
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const rec = JSON.parse(raw) as Partial<CheckRecord>;
    if (typeof rec.at === 'number' && typeof rec.verdict === 'string' && VERDICTS.includes(rec.verdict)) {
      return { at: rec.at, verdict: rec.verdict as Verdict };
    }
  } catch (_) {}
  return null;
}

export function writeCheck(key: string, rec: CheckRecord): void {
  memory.set(key, rec);
  try { globalThis.localStorage?.setItem(STORAGE_PREFIX + key, JSON.stringify(rec)); } catch (_) {}
}

export function isDue(rec: CheckRecord | null, now: number): boolean {
  return !rec || now - rec.at >= DAY_MS || now < rec.at;
}
