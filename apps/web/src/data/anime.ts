export interface AnimeFacts {
  genreIds?: readonly number[];
  originalLanguage?: string;
  originCountry?: readonly string[];
}

export const isAnime = (it: AnimeFacts | null | undefined): boolean =>
  !!it && (it.genreIds ?? []).includes(16) && (it.originalLanguage === 'ja' || (it.originCountry ?? []).includes('JP'));
