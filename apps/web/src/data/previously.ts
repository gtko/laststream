/* « Précédemment » sans IA (LAST-1724) : le résumé se compose des synopsis TMDB des épisodes qui précèdent l'épisode à
 * reprendre, jamais du sien ni des suivants. Aucun coût par requête : les saisons passent par la route TMDB déjà en cache. */

interface RecapEpisode {
  season: number;
  episode: number;
  name: string;
  text: string;
}

export interface RecapSeason {
  season: number;
  /** Résumé TMDB de la saison (vide si inconnu). */
  overview: string;
  /** Épisodes au format TMDB : episode_number, name, overview. */
  episodes: Array<{ episode_number?: number; name?: string; overview?: string }>;
}

export interface Recap {
  /** Saisons terminées avant la saison en cours, en bref (résumé TMDB de la saison). */
  briefs: Array<{ season: number; text: string }>;
  /** Épisodes juste avant le dernier, du plus ancien au plus récent, synopsis raccourcis. */
  before: RecapEpisode[];
  /** Dernier épisode avant celui à reprendre : là où on s'est arrêté, synopsis entier. */
  last: RecapEpisode;
}

/** Épisodes repris en bref avant le dernier. */
const RECAP_BEFORE = 3;
const SHORT_CHARS = 220;
const BRIEF_CHARS = 420;

/** Premières phrases d'un texte, sans dépasser `max` caractères (coupé au mot, avec « … », si une phrase est trop longue). */
export function firstSentences(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const parts = clean.match(/[^.!?…]+[.!?…]+["»”)]?\s*/g) || [];
  let out = '';
  for (const p of parts) {
    if ((out + p).trim().length > max) break;
    out += p;
  }
  if (out.trim()) return out.trim();
  const cut = clean.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,;:]+$/, '') + '…';
}

/**
 * Résumé jusqu'à l'épisode `target` exclu. `seasons` : les saisons utiles (celle de l'épisode et les précédentes),
 * dans n'importe quel ordre. Null si rien ne précède l'épisode ou si aucun synopsis n'est connu.
 */
export function buildRecap(seasons: RecapSeason[], target: { season: number; episode: number }): Recap | null {
  const ordered = seasons.filter((s) => s.season > 0 && s.season <= target.season).sort((a, b) => a.season - b.season);
  const eps: RecapEpisode[] = [];
  for (const s of ordered) {
    const list = s.episodes
      .map((e) => ({ season: s.season, episode: Number(e.episode_number), name: String(e.name || '').trim(), text: String(e.overview || '').trim() }))
      .filter((e) => Number.isInteger(e.episode) && e.episode >= 1 && (s.season < target.season || e.episode < target.episode))
      .sort((a, b) => a.episode - b.episode);
    eps.push(...list);
  }
  const last = eps.at(-1);
  if (!last) return null;
  const before = eps.slice(-1 - RECAP_BEFORE, -1).filter((e) => e.text).map((e) => ({ ...e, text: firstSentences(e.text, SHORT_CHARS) }));
  const firstShown = before[0] ?? last;
  // En bref : les saisons finies qui précèdent les épisodes détaillés, au plus les deux dernières.
  const briefs = ordered
    .filter((s) => s.season < firstShown.season && s.overview.trim())
    .slice(-2)
    .map((s) => ({ season: s.season, text: firstSentences(s.overview, BRIEF_CHARS) }));
  if (!last.text && !before.length && !briefs.length) return null;
  return { briefs, before, last };
}
