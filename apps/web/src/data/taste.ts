import { t } from '../i18n';

export interface TasteGenre {
  key: string;
  label: string;
  movie: number | null;
  tv: number | null;
}

const TASTE_GENRES: readonly TasteGenre[] = [
  { key: 'action', label: t('Action'), movie: 28, tv: 10759 },
  { key: 'adventure', label: t('Aventure'), movie: 12, tv: 10759 },
  { key: 'animation', label: t('Animation'), movie: 16, tv: 16 },
  { key: 'comedy', label: t('Comédie'), movie: 35, tv: 35 },
  { key: 'crime', label: t('Crime'), movie: 80, tv: 80 },
  { key: 'documentary', label: t('Documentaire'), movie: 99, tv: 99 },
  { key: 'drama', label: t('Drame'), movie: 18, tv: 18 },
  { key: 'family', label: t('Famille'), movie: 10751, tv: 10751 },
  { key: 'fantasy', label: t('Fantastique'), movie: 14, tv: 10765 },
  { key: 'history', label: t('Histoire'), movie: 36, tv: null },
  { key: 'horror', label: t('Horreur'), movie: 27, tv: null },
  { key: 'music', label: t('Musique'), movie: 10402, tv: null },
  { key: 'mystery', label: t('Mystère'), movie: 9648, tv: 9648 },
  { key: 'romance', label: t('Romance'), movie: 10749, tv: null },
  { key: 'scifi', label: t('Science-fiction'), movie: 878, tv: 10765 },
  { key: 'thriller', label: t('Thriller'), movie: 53, tv: null },
  { key: 'war', label: t('Guerre'), movie: 10752, tv: 10768 },
  { key: 'western', label: t('Western'), movie: 37, tv: 37 },
];

const TV_SPLIT: Record<number, string[]> = { 10759: ['action', 'adventure'], 10765: ['scifi', 'fantasy'], 10762: ['family', 'animation'] };

const NEIGHBORS: Record<string, string[]> = {
  action: ['adventure', 'thriller', 'scifi', 'war', 'crime'],
  adventure: ['fantasy', 'action', 'family', 'western', 'history'],
  animation: ['family', 'fantasy', 'comedy', 'adventure'],
  comedy: ['romance', 'family', 'animation', 'drama'],
  crime: ['thriller', 'mystery', 'drama', 'action'],
  documentary: ['history', 'music', 'war', 'drama'],
  drama: ['romance', 'history', 'crime', 'music', 'war'],
  family: ['animation', 'adventure', 'comedy', 'fantasy'],
  fantasy: ['adventure', 'scifi', 'animation', 'horror'],
  history: ['war', 'drama', 'documentary', 'western'],
  horror: ['thriller', 'mystery', 'fantasy', 'scifi'],
  music: ['drama', 'documentary', 'romance', 'comedy'],
  mystery: ['thriller', 'crime', 'horror', 'scifi'],
  romance: ['comedy', 'drama', 'music'],
  scifi: ['fantasy', 'action', 'mystery', 'thriller', 'horror'],
  thriller: ['crime', 'mystery', 'horror', 'action'],
  war: ['history', 'drama', 'action', 'western'],
  western: ['adventure', 'history', 'war', 'action'],
};

const byKey = new Map(TASTE_GENRES.map((g) => [g.key, g]));
const byMovieId = new Map<number, string>(TASTE_GENRES.filter((g) => g.movie !== null).map((g) => [g.movie as number, g.key]));

export const genreOf = (key: string): TasteGenre | undefined => byKey.get(key);

export function genreKeys(ids: readonly number[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const split = TV_SPLIT[id];
    if (split) split.forEach((k) => out.add(k));
    else {
      const key = byMovieId.get(id) ?? TASTE_GENRES.find((g) => g.tv === id)?.key;
      if (key) out.add(key);
    }
  }
  return [...out];
}

export interface TasteSignal {
  genres: readonly number[];
  weight: number;
}

export function ratingWeight(rating: number): number {
  if (rating >= 4.5) return rating === 5 ? 3 : 2.5;
  if (rating >= 4) return 2;
  if (rating >= 3.5) return 1;
  if (rating >= 3) return 0.5;
  if (rating >= 2.5) return -0.5;
  return -2;
}

interface TasteEntry {
  key: string;
  label: string;
  score: number;
  share: number;
}

interface TasteNeighbor {
  key: string;
  label: string;
  from: string;
}

export interface TasteMap {
  liked: TasteEntry[];
  avoided: TasteEntry[];
  nearby: TasteNeighbor[];
  titles: number;
}

const MAX_LIKED = 7;
const MAX_NEARBY = 5;

export function computeTaste(signals: readonly TasteSignal[]): TasteMap {
  const scores = new Map<string, number>();
  let titles = 0;
  for (const s of signals) {
    const keys = genreKeys(s.genres);
    if (!keys.length || !s.weight) continue;
    titles++;
    const part = s.weight / Math.sqrt(keys.length);
    for (const k of keys) scores.set(k, (scores.get(k) ?? 0) + part);
  }
  const entries = [...scores].map(([key, score]) => ({ key, label: byKey.get(key)?.label ?? key, score: Math.round(score * 100) / 100 }));
  const positive = entries.filter((e) => e.score > 0).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const total = positive.reduce((n, e) => n + e.score, 0);
  const liked = positive.slice(0, MAX_LIKED).map((e) => ({ ...e, share: total ? e.score / total : 0 }));
  const avoided = entries.filter((e) => e.score < 0).sort((a, b) => a.score - b.score).map((e) => ({ ...e, share: 0 }));
  const taken = new Set(liked.map((e) => e.key));
  avoided.forEach((e) => taken.add(e.key));
  const nearby: TasteNeighbor[] = [];
  for (let round = 0; nearby.length < MAX_NEARBY && round < 5; round++) {
    for (const e of liked) {
      const next = (NEIGHBORS[e.key] ?? []).find((k) => !taken.has(k));
      if (next === undefined) continue;
      taken.add(next);
      nearby.push({ key: next, label: byKey.get(next)?.label ?? next, from: e.key });
      if (nearby.length >= MAX_NEARBY) break;
    }
  }
  return { liked, avoided, nearby, titles };
}
