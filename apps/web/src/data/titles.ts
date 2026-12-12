/**
 * Titre affiché d'un film ou d'une série : titre original (ex. « See » au lieu de « Jour noir ») quand le réglage est
 * actif et que la langue d'origine s'écrit en alphabet latin ; sinon titre traduit (un titre japonais ou coréen reste
 * lisible). Même règle pour le logo du titre. Fonctions pures, sans accès au stockage.
 */

/** Langues d'origine dont le titre original reste lisible pour tous (alphabet latin). */
const LATIN_LANGS: ReadonlySet<string> = new Set([
  'en', 'fr', 'es', 'it', 'de', 'pt', 'nl', 'sv', 'da', 'no', 'nb', 'nn', 'fi', 'is', 'pl', 'cs', 'sk', 'sl', 'hr', 'bs',
  'ro', 'hu', 'tr', 'id', 'ms', 'tl', 'ca', 'eu', 'gl', 'et', 'lv', 'lt', 'ga', 'cy', 'af', 'sq', 'vi', 'mt', 'lb',
]);

/** Langues demandées à TMDB pour les logos : traduites, sans texte, et langues d'origine courantes. */
export const IMAGE_LANGS = 'fr,en,null,es,it,de,pt,nl,sv,da,no,pl';

export const isLatinLang = (lang: string | null | undefined): boolean => !!lang && LATIN_LANGS.has(lang);

interface TitleSource {
  title?: string | null; name?: string | null; original_title?: string | null; original_name?: string | null; original_language?: string | null;
}

/** Titre traduit renvoyé par TMDB (langue de la requête), à défaut l'original. */
export function translatedTitle(raw: TitleSource): string {
  return raw.title || raw.name || raw.original_title || raw.original_name || '';
}

/** Titre à afficher selon le réglage « titres originaux ». */
export function displayTitle(raw: TitleSource, preferOriginal: boolean): string {
  const original = raw.original_title || raw.original_name || '';
  if (preferOriginal && original && isLatinLang(raw.original_language)) return original;
  return translatedTitle(raw);
}

/** Rang d'un logo (plus petit = préféré) : langue d'origine d'abord si les titres originaux sont choisis, sinon français. */
export function logoRank(logoLang: string | null | undefined, origLang: string | null | undefined, preferOriginal: boolean): number {
  if (preferOriginal && isLatinLang(origLang)) {
    if (logoLang === origLang) return 0;
    if (logoLang == null) return 1;
    return logoLang === 'fr' ? 2 : logoLang === 'en' ? 3 : 4;
  }
  return logoLang === 'fr' ? 0 : logoLang === 'en' ? 1 : logoLang == null ? 2 : 3;
}
