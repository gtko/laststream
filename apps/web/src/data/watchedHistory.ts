import { t as tr, intlLocale } from '../i18n';
export interface WatchedTitle {
  key: string;
  type: 'movie' | 'tv';
  id: number;
  watched: number;
  lastWatchedAt: number;
}

export interface WatchedTitleWire {
  type: 'movie' | 'series';
  tmdbId: number | null;
  watched: number;
  lastWatchedAt: string;
}

export type WatchedSort = 'recent' | 'title' | 'year';

export interface WatchedSortable {
  lastWatchedAt: number;
  name: string;
  year: string;
}

const byTitle = (a: WatchedSortable, b: WatchedSortable): number => a.name.localeCompare(b.name, intlLocale());

export function compareWatched(sort: WatchedSort): (a: WatchedSortable, b: WatchedSortable) => number {
  if (sort === 'title') return byTitle;
  if (sort === 'year') return (a, b) => (Number(b.year) || 0) - (Number(a.year) || 0) || byTitle(a, b);
  return (a, b) => b.lastWatchedAt - a.lastWatchedAt || byTitle(a, b);
}

export function watchedProgressLabel(watched: number, total: number): string {
  const n = Math.max(0, Math.floor(watched));
  const unit = n > 1 ? tr('épisodes vus') : tr('épisode vu');
  if (total > 0) return Math.min(n, total) + '/' + total + ' ' + unit;
  return n + ' ' + unit;
}

export function isWatchedComplete(t: Pick<WatchedTitle, 'type' | 'watched'>, total: number): boolean {
  return t.type === 'movie' ? t.watched > 0 : total > 0 && t.watched >= total;
}

export function watchedTitlesFromSeen(seen: readonly string[]): WatchedTitle[] {
  const out = new Map<string, WatchedTitle>();
  for (const k of seen) {
    const p = k.split(':');
    if (p.slice(1).some((x) => !Number.isFinite(Number(x)) || x === '')) continue;
    if (p[0] === 'movie' && p.length === 2) {
      out.set('movie:' + p[1], { key: 'movie:' + p[1], type: 'movie', id: Number(p[1]), watched: 1, lastWatchedAt: 0 });
    } else if (p[0] === 'tv' && p.length === 4 && Number(p[2]) > 0) {
      const key = 'tv:' + p[1];
      const cur = out.get(key);
      out.set(key, { key, type: 'tv', id: Number(p[1]), watched: (cur ? cur.watched : 0) + 1, lastWatchedAt: 0 });
    }
  }
  return [...out.values()].filter((t) => t.watched > 0);
}

export function watchedTitleFromWire(w: WatchedTitleWire): WatchedTitle | null {
  if (w.tmdbId == null || !Number.isFinite(w.tmdbId)) return null;
  const type = w.type === 'series' ? 'tv' : 'movie';
  return { key: type + ':' + w.tmdbId, type, id: w.tmdbId, watched: Math.max(0, w.watched), lastWatchedAt: Date.parse(w.lastWatchedAt) || 0 };
}
