export interface OwnProgress {
  type: 'movie' | 'series';
  tmdbId: number;
  season: number | null;
  episode: number | null;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
  finished: boolean;
}

export type OwnSyncEvent =
  | { t: 'progress'; item: OwnProgress }
  | { t: 'continue_hidden'; type: 'movie' | 'series'; tmdbId: number };

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isKind = (x: unknown): x is 'movie' | 'series' => x === 'movie' || x === 'series';
const isId = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isSlot = (x: unknown): x is number | null => x === null || (typeof x === 'number' && Number.isInteger(x) && x >= 0);

function ownProgressOf(v: unknown): OwnProgress | null {
  if (!isRec(v) || !isKind(v.type) || !isId(v.tmdbId) || !isSlot(v.season) || !isSlot(v.episode)) return null;
  if (!isNum(v.positionSec) || !isNum(v.durationSec) || typeof v.updatedAt !== 'string') return null;
  return {
    type: v.type, tmdbId: v.tmdbId, season: v.season, episode: v.episode,
    positionSec: v.positionSec, durationSec: v.durationSec, updatedAt: v.updatedAt, finished: v.finished === true,
  };
}

export function parseOwnSync(data: unknown): OwnSyncEvent | null {
  let v: unknown = data;
  if (typeof data === 'string') {
    if (!data.includes('"progress"') && !data.includes('"continue_hidden"')) return null;
    try { v = JSON.parse(data); } catch { return null; }
  }
  if (!isRec(v)) return null;
  if (v.t === 'progress') {
    const item = ownProgressOf(v.item);
    return item ? { t: 'progress', item } : null;
  }
  if (v.t === 'continue_hidden' && isKind(v.type) && isId(v.tmdbId)) return { t: 'continue_hidden', type: v.type, tmdbId: v.tmdbId };
  return null;
}

const listeners = new Set<(ev: OwnSyncEvent) => void>();

export function onOwnSync(fn: (ev: OwnSyncEvent) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function dispatchOwnSync(data: unknown): boolean {
  const ev = parseOwnSync(data);
  if (!ev) return false;
  listeners.forEach((fn) => {
    try { fn(ev); } catch {}
  });
  return true;
}
