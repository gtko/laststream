const LATIN_LANGS: ReadonlySet<string> = new Set([
  'en', 'fr', 'es', 'it', 'de', 'pt', 'nl', 'sv', 'da', 'no', 'nb', 'nn', 'fi', 'is', 'pl', 'cs', 'sk', 'sl', 'hr', 'bs',
  'ro', 'hu', 'tr', 'id', 'ms', 'tl', 'ca', 'eu', 'gl', 'et', 'lv', 'lt', 'ga', 'cy', 'af', 'sq', 'vi', 'mt', 'lb',
]);

export const IMAGE_LANGS = 'fr,en,null,es,it,de,pt,nl,sv,da,no,pl';

const isLatinLang = (lang: string | null | undefined): boolean => !!lang && LATIN_LANGS.has(lang);

interface TmdbTranslation { iso_3166_1?: string; iso_639_1?: string; data?: { name?: string; title?: string } | null }

interface TitleSource {
  title?: string | null; name?: string | null; original_title?: string | null; original_name?: string | null; original_language?: string | null;
  translations?: { translations?: readonly TmdbTranslation[] } | null;
}

export interface TitleContext { lang: string; region: string; preferOriginal: boolean }

export function translatedTitle(raw: TitleSource): string {
  return raw.title || raw.name || raw.original_title || raw.original_name || '';
}

export function displayTitle(raw: TitleSource, ctx: TitleContext): string {
  const original = originalOf(raw);
  if (original && (raw.original_language === ctx.lang || (ctx.preferOriginal && isLatinLang(raw.original_language)))) return original;
  const list = raw.translations && raw.translations.translations;
  if (!list) return translatedTitle(raw);
  return localTitle(list, ctx) || (original && isLatinLang(raw.original_language) ? original : translatedTitle(raw));
}

const originalOf = (raw: TitleSource): string => raw.original_title || raw.original_name || '';

function localTitle(list: readonly TmdbTranslation[], ctx: TitleContext): string {
  const local = list.find((x) => x.iso_639_1 === ctx.lang && x.iso_3166_1 === ctx.region);
  const data = local && local.data;
  return data ? (data.title || data.name || '').trim() : '';
}

export function showsOriginal(raw: TitleSource, shown: string): boolean {
  const original = originalOf(raw);
  return !!original && shown === original;
}

export function logoRank(logoLang: string | null | undefined, origLang: string | null | undefined, original: boolean, lang: string): number | null {
  if (original) {
    if (logoLang && logoLang === origLang) return 0;
    if (logoLang == null) return 1;
    return null;
  }
  return logoLang === lang ? 0 : null;
}
