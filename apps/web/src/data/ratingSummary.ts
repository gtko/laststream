/*
 * Note d'ensemble : un seul score sur 10 au lieu des puces IMDb, Rotten Tomatoes, Metacritic, Letterboxd, TMDB et Trakt.
 * Chaque source est ramenée sur 100 puis moyennée ; TMDB et Trakt (notes du public des deux sites, plus dispersées)
 * comptent pour moitié. Sans aucune autre note, la note TMDB du catalogue sert de repli.
 */
import { t } from '../i18n';

/** Notes au format MDBList (forme de la route mdblist et de la fiche serveur). */
export interface SourceRatings {
  imdb?: number | null;
  rottentomatoes?: number | null;
  rottentomatoes_audience?: number | null;
  metacritic?: number | null;
  letterboxd?: number | null;
  tmdb?: number | null;
  trakt?: number | null;
}

/** Votes TMDB en dessous desquels la note du catalogue ne sert pas de repli (« 10,0 Excellent » sur un seul vote). */
export const MIN_TMDB_VOTES = 20;

/**
 * Note TMDB du catalogue (sur 100) en repli, seulement si assez de personnes ont voté. Même règle partout (fiche, bandeau,
 * carte survolée, aperçu TV) pour que le score affiché soit identique : `vote` sur 10 (nombre ou texte « 7,4 »).
 */
export function tmdbVoteFallback(vote: number | string | null | undefined, votes: number | null | undefined): number {
  const v = typeof vote === 'string' ? Number(vote.replace(',', '.')) : Number(vote || 0);
  return Number.isFinite(v) && v > 0 && (votes || 0) >= MIN_TMDB_VOTES ? v * 10 : 0;
}

type ScoreTone = 'hi' | 'mid' | 'lo';

export interface ScoreSummary {
  /** Score sur 10, arrondi au dixième. */
  score: number;
  /** Nombre de sources prises en compte. */
  sources: number;
  /** Sources prises en compte (clés de SourceRatings), dans l'ordre d'affichage. */
  keys: Array<keyof SourceRatings>;
  /** Appréciation courte (« Excellent », « Bien »…). */
  label: string;
  tone: ScoreTone;
}

/** [clé, facteur vers 100, poids]. */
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

/** Appréciation d'un score sur 10. */
function scoreLabel(score: number): { label: string; tone: ScoreTone } {
  if (score >= 8) return { label: t('Excellent'), tone: 'hi' };
  if (score >= 7) return { label: t('Très bien'), tone: 'hi' };
  if (score >= 6) return { label: t('Bien'), tone: 'mid' };
  if (score >= 5) return { label: t('Mitigé'), tone: 'mid' };
  return { label: t('Décevant'), tone: 'lo' };
}

/**
 * Score d'ensemble des notes `r`, ou null sans aucune note. `fallbackTmdb` (sur 100) sert quand `r` n'a pas de note TMDB.
 */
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
