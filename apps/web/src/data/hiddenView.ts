import type { HiddenEntry } from './homeFilters';

export type HiddenType = 'all' | 'movie' | 'tv';
type HiddenSort = 'recent' | 'title' | 'year';

export interface HiddenViewOptions {
  query?: string;
  type?: HiddenType;
  sort?: HiddenSort;
  yearOf?: (key: string) => string;
}

const folded = new Map<string, string>();
const FOLD_MAX = 20000;

export function foldText(s: string): string {
  let v = folded.get(s);
  if (v === undefined) {
    v = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/\s+/g, ' ').trim();
    if (folded.size >= FOLD_MAX) folded.clear();
    folded.set(s, v);
  }
  return v;
}

const isTv = (h: HiddenEntry): boolean => h.key.startsWith('tv:');

export function hiddenCounts(list: readonly HiddenEntry[], query = ''): Record<HiddenType, number> {
  const q = foldText(query);
  let movie = 0;
  let tv = 0;
  for (const h of list) {
    if (q && !foldText(h.title).includes(q)) continue;
    if (isTv(h)) tv += 1;
    else movie += 1;
  }
  return { all: movie + tv, movie, tv };
}

export function hiddenView(list: readonly HiddenEntry[], opts: HiddenViewOptions = {}): HiddenEntry[] {
  const q = foldText(opts.query ?? '');
  const type = opts.type ?? 'all';
  const picked: HiddenEntry[] = [];
  for (const h of list) {
    if (type !== 'all' && (type === 'tv') !== isTv(h)) continue;
    if (q && !foldText(h.title).includes(q)) continue;
    picked.push(h);
  }
  const sort = opts.sort ?? 'recent';
  if (sort === 'title') {
    return picked
      .map((h) => ({ h, t: foldText(h.title) }))
      .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.h.key.localeCompare(b.h.key)))
      .map((x) => x.h);
  }
  if (sort === 'year') {
    const yearOf = opts.yearOf ?? (() => '');
    return picked
      .map((h) => {
        const y = Number.parseInt(yearOf(h.key), 10);
        return { h, y: Number.isFinite(y) ? y : -1, t: foldText(h.title) };
      })
      .sort((a, b) => b.y - a.y || (a.t < b.t ? -1 : a.t > b.t ? 1 : a.h.key.localeCompare(b.h.key)))
      .map((x) => x.h);
  }
  return picked.sort((a, b) => b.addedAt - a.addedAt || a.key.localeCompare(b.key));
}
