import { t } from '../i18n';

export interface SourceRatings {
  imdb?: number | null;
  rottentomatoes?: number | null;
  rottentomatoes_audience?: number | null;
  metacritic?: number | null;
  letterboxd?: number | null;
  tmdb?: number | null;
  trakt?: number | null;
}

const MIN_TMDB_VOTES = 20;

export function tmdbVoteFallback(vote: number | string | null | undefined, votes: number | null | undefined): number {
  const v = typeof vote === 'string' ? Number(vote.replace(',', '.')) : Number(vote || 0);
  return Number.isFinite(v) && v > 0 && (votes || 0) >= MIN_TMDB_VOTES ? v * 10 : 0;
}

type ScoreTone = 'hi' | 'mid' | 'lo';

export interface ScoreSummary {
  score: number;
  sources: number;
  keys: Array<keyof SourceRatings>;
  label: string;
  tone: ScoreTone;
}

const SOURCES: Array<[keyof SourceRatings, number, number]> = [
  ['imdb', 10, 1],
  ['rottentomatoes', 1, 1],
  ['rottentomatoes_audience', 1, 1],
  ['metacritic', 1, 1],
  ['letterboxd', 20, 1],
  ['tmdb', 1, 0.5],
  ['trakt', 1, 0.5],
];

const valid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function scoreLabel(score: number): { label: string; tone: ScoreTone } {
  if (score >= 8) return { label: t('Excellent'), tone: 'hi' };
  if (score >= 7) return { label: t('Très bien'), tone: 'hi' };
  if (score >= 6) return { label: t('Bien'), tone: 'mid' };
  if (score >= 5) return { label: t('Mitigé'), tone: 'mid' };
  return { label: t('Décevant'), tone: 'lo' };
}

export function summarize(r: SourceRatings | null | undefined, fallbackTmdb = 0): ScoreSummary | null {
  const notes: SourceRatings = { ...r };
  if (!valid(notes.tmdb) && valid(fallbackTmdb)) notes.tmdb = fallbackTmdb;
  let sum = 0;
  let weight = 0;
  const keys: Array<keyof SourceRatings> = [];
  for (const [key, factor, w] of SOURCES) {
    const v = notes[key];
    if (!valid(v)) continue;
    sum += Math.min(100, v * factor) * w;
    weight += w;
    keys.push(key);
  }
  if (weight === 0) return null;
  const score = Math.round(sum / weight) / 10;
  return { score, sources: keys.length, keys, ...scoreLabel(score) };
}
