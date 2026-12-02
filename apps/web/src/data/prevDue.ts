/* « Précédemment » (LAST-1724) : la partie chargée au démarrage se limite à savoir s'il faut proposer le résumé. Le
 * résumé lui-même (synopsis TMDB, fenêtre) vit dans ui/previously.js, chargé à la demande. */
import { userStore } from './userStore';

/** Pause à partir de laquelle le résumé est proposé de lui-même (fiche et avant de lancer l'épisode). */
export const PREV_PAUSE_DAYS = 21;
const DAY_MS = 864e5;
const SEEN_KEY = 'ls.prev.seen';

/** Dernière activité sur la série (ms) : dernier épisode fini ou dernière reprise ; 0 si inconnue. */
export function lastActivity(key: string): number {
  let at = userStore.watchedTitle(key)?.lastWatchedAt || 0;
  for (const p of userStore.continueWatching()) if (p.key === key && !p.suggested) at = Math.max(at, p.updatedAt || 0);
  return at;
}

/** Jours de pause entiers, ou null si la date est inconnue. */
export const pauseDays = (last: number, now = Date.now()): number | null => (last > 0 ? Math.floor((now - last) / DAY_MS) : null);

/** Un épisode vu avant l'épisode à reprendre (sinon, rien à résumer). */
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

/** Résumé déjà lu ou passé pour cet épisode : il n'est plus proposé de lui-même jusqu'au prochain arrêt. */
const prevSeen = (key: string, s: number, e: number): boolean => seenMap()[seenId(key)] === s + ':' + e;
export function markPrevSeen(key: string, s: number, e: number): void {
  const map = seenMap();
  map[seenId(key)] = s + ':' + e;
  const ids = Object.keys(map);
  for (const k of ids.slice(0, Math.max(0, ids.length - 200))) delete map[k];
  try { globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify(map)); } catch { /* stockage indisponible */ }
}

/** Le résumé est proposé de lui-même : pause d'au moins 3 semaines, épisode vu avant, pas encore lu ni passé. */
export function prevDue(key: string, s: number | null | undefined, e: number | null | undefined, now = Date.now()): boolean {
  if (!s || !e || !watchedBefore(key, s, e) || prevSeen(key, s, e)) return false;
  const days = pauseDays(lastActivity(key), now);
  return days !== null && days >= PREV_PAUSE_DAYS;
}
