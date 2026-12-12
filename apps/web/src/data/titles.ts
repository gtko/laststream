/**
 * Titre et logo d'un film ou d'une série tels qu'on les connaît dans le pays du profil : traduction TMDB propre au pays
 * (fr-FR, et non le titre québécois que TMDB rend faute de mieux), sinon titre original. Le logo doit montrer le même
 * titre : logo de la langue d'origine pour un titre original, logo de la langue du profil pour un titre traduit, sinon
 * aucun logo (le titre s'affiche en texte). Fonctions pures, sans accès au stockage.
 */

/** Langues d'origine dont le titre original reste lisible pour tous (alphabet latin). */
const LATIN_LANGS: ReadonlySet<string> = new Set([
  'en', 'fr', 'es', 'it', 'de', 'pt', 'nl', 'sv', 'da', 'no', 'nb', 'nn', 'fi', 'is', 'pl', 'cs', 'sk', 'sl', 'hr', 'bs',
  'ro', 'hu', 'tr', 'id', 'ms', 'tl', 'ca', 'eu', 'gl', 'et', 'lv', 'lt', 'ga', 'cy', 'af', 'sq', 'vi', 'mt', 'lb',
]);

/** Langues demandées à TMDB pour les logos : traduites, sans texte, et langues d'origine courantes. */
export const IMAGE_LANGS = 'fr,en,null,es,it,de,pt,nl,sv,da,no,pl';

const isLatinLang = (lang: string | null | undefined): boolean => !!lang && LATIN_LANGS.has(lang);

interface TmdbTranslation { iso_3166_1?: string; iso_639_1?: string; data?: { name?: string; title?: string } | null }

interface TitleSource {
  title?: string | null; name?: string | null; original_title?: string | null; original_name?: string | null; original_language?: string | null;
  /** `append_to_response=translations` : toutes les traductions, par langue et pays. */
  translations?: { translations?: readonly TmdbTranslation[] } | null;
}

/** Profil : langue (`fr`), pays (`FR`) et réglage « titres originaux ». */
export interface TitleContext { lang: string; region: string; preferOriginal: boolean }

/** Titre traduit renvoyé par TMDB (langue de la requête), à défaut l'original. */
export function translatedTitle(raw: TitleSource): string {
  return raw.title || raw.name || raw.original_title || raw.original_name || '';
}

/**
 * Titre affiché. Sans la liste des traductions : le titre rendu par TMDB. Avec : la traduction du pays du profil ; s'il
 * n'y en a pas (ou qu'elle n'a pas de titre), le titre original quand il s'écrit en alphabet latin.
 */
export function displayTitle(raw: TitleSource, ctx: TitleContext): string {
  const original = originalOf(raw);
  if (original && (raw.original_language === ctx.lang || (ctx.preferOriginal && isLatinLang(raw.original_language)))) return original;
  const list = raw.translations && raw.translations.translations;
  if (!list) return translatedTitle(raw);
  return localTitle(list, ctx) || (original && isLatinLang(raw.original_language) ? original : translatedTitle(raw));
}

const originalOf = (raw: TitleSource): string => raw.original_title || raw.original_name || '';

/** Titre de la traduction propre à la langue et au pays du profil, chaîne vide s'il n'y en a pas. */
function localTitle(list: readonly TmdbTranslation[], ctx: TitleContext): string {
  const local = list.find((x) => x.iso_639_1 === ctx.lang && x.iso_3166_1 === ctx.region);
  const data = local && local.data;
  return data ? (data.title || data.name || '').trim() : '';
}

/** Vrai si le titre affiché est le titre original (le logo doit alors être celui de la langue d'origine). */
export function showsOriginal(raw: TitleSource, shown: string): boolean {
  const original = originalOf(raw);
  return !!original && shown === original;
}

/**
 * Rang d'un logo, plus petit = préféré ; null = logo écarté (il montrerait un autre titre que celui affiché).
 * Titre original : langue d'origine, puis sans langue. Titre traduit : langue du profil seulement.
 */
export function logoRank(logoLang: string | null | undefined, origLang: string | null | undefined, original: boolean, lang: string): number | null {
  if (original) {
    if (logoLang && logoLang === origLang) return 0;
    if (logoLang == null) return 1;
    return null;
  }
  return logoLang === lang ? 0 : null;
}
