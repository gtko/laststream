/** Champs TMDB lus pour reconnaître un anime : identifiants de genre, langue et pays d'origine. */
export interface AnimeFacts {
  genreIds?: readonly number[];
  /** `original_language` TMDB (ISO 639-1, ex. `ja`). */
  originalLanguage?: string;
  /** `origin_country` TMDB (ISO 3166-1, ex. `JP`). */
  originCountry?: readonly string[];
}

/** TMDB n'a pas de genre « anime » : un anime est un titre classé Animation (16) d'origine japonaise (langue `ja` ou pays `JP`). */
export const isAnime = (it: AnimeFacts | null | undefined): boolean =>
  !!it && (it.genreIds ?? []).includes(16) && (it.originalLanguage === 'ja' || (it.originCountry ?? []).includes('JP'));

/** Genres TMDB : Animation, Documentaire, Jeunesse (séries « Kids »). */
const ANIMATION = 16;
const DOCUMENTARY = 99;
const KIDS_TV = 10762;

/**
 * Genres d'un titre pour les règles de langue (voir `resolveTitleLangPrefs`), du plus précis au plus large :
 * anime, dessin animé (Animation ou Jeunesse, hors anime), documentaire, série.
 */
export function langKindsOf(it: (AnimeFacts & { type?: string }) | null | undefined): Array<'anime' | 'cartoon' | 'docs' | 'series'> {
  if (!it) return [];
  const g = it.genreIds ?? [];
  const out: Array<'anime' | 'cartoon' | 'docs' | 'series'> = [];
  if (isAnime(it)) out.push('anime');
  else if (g.includes(ANIMATION) || g.includes(KIDS_TV)) out.push('cartoon');
  if (g.includes(DOCUMENTARY)) out.push('docs');
  if (it.type === 'tv' || it.type === 'series') out.push('series');
  return out;
}
