import { userStore } from './userStore';

export const PREV_PAUSE_DAYS = 21;
const DAY_MS = 864e5;
const SEEN_KEY = 'ls.prev.seen';

export function lastActivity(key: string): number {
  let at = userStore.watchedTitle(key)?.lastWatchedAt || 0;
  for (const p of userStore.continueWatching()) if (p.key === key && !p.suggested) at = Math.max(at, p.updatedAt || 0);
  return at;
}

export const pauseDays = (last: number, now = Date.now()): number | null => (last > 0 ? Math.floor((now - last) / DAY_MS) : null);

export const watchedBefore = (key: string, s: number, e: number): boolean =>
  userStore.watchedEpisodes(key).some((w) => w.season > 0 && (w.season < s || (w.season === s && w.episode < e)));

const seenMap = (): Record<string, string> => {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(SEEN_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
const seenId = (key: string): string => (userStore.currentProfile()?.id || '') + '|' + key;

const prevSeen = (key: string, s: number, e: number): boolean => seenMap()[seenId(key)] === s + ':' + e;
export function markPrevSeen(key: string, s: number, e: number): void {
  const map = seenMap();
  map[seenId(key)] = s + ':' + e;
  const ids = Object.keys(map);
  for (const k of ids.slice(0, Math.max(0, ids.length - 200))) delete map[k];
  try { globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify(map)); } catch {}
}

export function prevDue(key: string, s: number | null | undefined, e: number | null | undefined, now = Date.now()): boolean {
  if (!s || !e || !watchedBefore(key, s, e) || prevSeen(key, s, e)) return false;
  const days = pauseDays(lastActivity(key), now);
  return days !== null && days >= PREV_PAUSE_DAYS;
}
