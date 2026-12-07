import type { MarkKind, SkipSegment } from './skip';

/* Repères posés à la main (outil « Marquer ») : gardés sur l'appareil par épisode, ils priment au prochain visionnage, même
 * quand une base externe (IntroDB…) donne d'autres bornes. Ils sont aussi envoyés à lastAddon pour la communauté. */

const KEY = 'laststream.player.ownMarks';
const MAX_EPISODES = 200;

type Store = Record<string, { at: number; marks: Array<{ kind: MarkKind; start: number; end: number }> }>;

export const ownMarksKey = (imdbId: string, season: number, episode: number): string => imdbId + ':' + season + ':' + episode;

function read(): Store {
  try {
    const v: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Store) : {};
  } catch { return {}; }
}

/** Repères gardés pour cet épisode (vide si aucun). */
export function loadOwnMarks(key: string): SkipSegment[] {
  const entry = read()[key];
  if (!entry || !Array.isArray(entry.marks)) return [];
  return entry.marks
    .filter((m) => m && typeof m.start === 'number' && typeof m.end === 'number' && m.end > m.start)
    .map((m) => ({ kind: m.kind, start: m.start, end: m.end, own: true }));
}

/** Garde (ou remplace) le repère de ce type pour l'épisode ; les épisodes les plus anciens sont oubliés au-delà de 200. */
export function saveOwnMark(key: string, kind: MarkKind, start: number, end: number, now = Date.now()): SkipSegment[] {
  const store = read();
  const marks = (store[key]?.marks ?? []).filter((m) => m.kind !== kind);
  marks.push({ kind, start, end });
  store[key] = { at: now, marks };
  const keys = Object.keys(store).sort((a, b) => (store[b]?.at ?? 0) - (store[a]?.at ?? 0));
  for (const k of keys.slice(MAX_EPISODES)) delete store[k];
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(store)); } catch { /* stockage plein : repère gardé pour la session */ }
  return loadOwnMarks(key);
}

/** Retire le repère de ce type (retour « ce n'est pas le générique »). */
export function dropOwnMark(key: string, kind: MarkKind): void {
  const store = read();
  const entry = store[key];
  if (!entry) return;
  entry.marks = entry.marks.filter((m) => m.kind !== kind);
  if (!entry.marks.length) delete store[key];
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(store)); } catch { /* ignoré */ }
}
