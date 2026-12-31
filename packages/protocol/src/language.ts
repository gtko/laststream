export type Lang = 'fr' | 'en' | 'es' | 'de' | 'it' | 'multi' | 'original';
export type FrVariant = 'VFF' | 'VFQ' | 'VF2' | 'TRUEFRENCH' | 'FRENCH' | 'VOSTFR' | 'SUBFRENCH';

export interface LanguageInfo {
  languages: Lang[];
  frVariant?: FrVariant;
  multi: boolean;
  subsFr: boolean;
}

const LANG_ORDER: readonly Lang[] = ['fr', 'multi', 'en', 'es', 'de', 'it', 'original'];

const FLAG_LANGS: ReadonlyArray<readonly [string, Lang]> = [
  ['\u{1F1EB}\u{1F1F7}', 'fr'],
  ['\u{1F1EC}\u{1F1E7}', 'en'],
  ['\u{1F1EA}\u{1F1F8}', 'es'],
  ['\u{1F1E9}\u{1F1EA}', 'de'],
  ['\u{1F1EE}\u{1F1F9}', 'it'],
];

const VOSTFR_RE = /\b(?:vostfr|vo stfr|vost fr)\b/g;
const SUBFRENCH_RE =
  /\b(?:subfrench|stfr|st fr|(?:sub|subs|subtitles?) (?:french|francais|fr)|(?:french|francais|fr) ?(?:sub|subs|subbed|subtitles?)(?! (?:eng|en|english|forced)))\b/g;
const MULTI_SUBS_RE = /\bmulti(?:ple)? ?(?:language )?(?:subs?|subbed|subtitles?)\b/g;

const VFF_RE = /\b(?:vff|vf france)\b/;
const VFQ_RE = /\b(?:vfq|vfqc|vf quebec|vf qc)\b/;
const VF2_RE = /\bvf2\b/;
const TRUEFRENCH_RE = /\b(?:truefrench|true french)\b/;

const GENERIC_FRENCH_TOKEN_RE = /^(?:french|francais|vf|fr)$/;
const TITLE_END_TOKEN_RE = /^(?:(?:19|20)\d{2}|s\d{1,2}e\d{1,2}|\d{3,4}p|2160p|4k)$/;
const RELEASE_MARKER_TOKEN_RE = /^(?:\d{3,4}p|2160p|4k|web|webrip|bluray|blu|bdrip|brrip|hdtv|hdrip|dvdrip|x26[45]|h26[45]|hevc|avc|s\d{1,2}(?:e\d{1,3})?)$/;
const UPPER_FRENCH_RE = /(?<![\p{L}\p{N}])FRENCH(?![\p{L}\p{N}])/u;
const SUBTITLE_RAW_RE =
  /(?<![\p{L}\p{N}])(?:vostfr|vo[\s._-]+stfr|vost[\s._-]+fr|subfrench|subs?[\s._-]+french|stfr|french[\s._-]?(?:subs?|subbed|subtitles?)(?![\s._-]+(?:eng|en|english|forced)))(?![\p{L}\p{N}])/giu;

const MULTI_RE = /\bmulti\b/;
const DUAL_RE = /\bdual\b/;

const EN_RE = /\b(?:english|eng|en|vosten|vo anglais|vo anglaise)\b/;
const ES_RE = /\b(?:spanish|esp|latino|castellano)\b/;
const DE_RE = /\b(?:german|deutsch|ger)\b/;
const IT_RE = /\b(?:italian|ita)\b/;

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function hasGenericFrench(s: string, raw: string): boolean {
  const tokens = s.split(' ').filter((token) => token !== '');
  const titleEnd = tokens.findIndex((token) => TITLE_END_TOKEN_RE.test(token));
  const cut = titleEnd > 0 ? titleEnd : 0;
  const tagged = tokens.some((token, index) => {
    if (!GENERIC_FRENCH_TOKEN_RE.test(token)) return false;
    if (index >= cut) return true;
    return tokens.slice(index + 1, index + 3).some((next) => RELEASE_MARKER_TOKEN_RE.test(next));
  });
  return tagged || UPPER_FRENCH_RE.test(raw);
}

function flagLanguages(text: string): Set<Lang> {
  return new Set(FLAG_LANGS.filter(([flag]) => text.includes(flag)).map(([, lang]) => lang));
}

export function parseLanguages(text: string): LanguageInfo {
  let s = normalize(text);

  const multiSubs = s.search(MULTI_SUBS_RE) !== -1;
  s = s.replace(MULTI_SUBS_RE, ' ');

  const vostfr = s.search(VOSTFR_RE) !== -1;
  const subFrench = s.search(SUBFRENCH_RE) !== -1;
  s = s.replace(VOSTFR_RE, ' ').replace(SUBFRENCH_RE, ' ');

  const flagLangs = multiSubs ? new Set<Lang>() : flagLanguages(text);
  if (vostfr || subFrench) flagLangs.delete('fr');

  const vff = VFF_RE.test(s);
  const vfq = VFQ_RE.test(s);
  const vf2 = VF2_RE.test(s);
  const truefrench = TRUEFRENCH_RE.test(s);
  const french = hasGenericFrench(s, text.replace(SUBTITLE_RAW_RE, ' '));
  const multiTag = MULTI_RE.test(s);
  const dual = DUAL_RE.test(s);

  const subsFr = vostfr || subFrench;
  const frAudio = vff || vfq || vf2 || truefrench || french || multiTag || flagLangs.has('fr');

  const langs = new Set<Lang>(flagLangs);
  if (frAudio) langs.add('fr');
  if (multiTag || dual) langs.add('multi');
  if (EN_RE.test(s)) langs.add('en');
  if (ES_RE.test(s)) langs.add('es');
  if (DE_RE.test(s)) langs.add('de');
  if (IT_RE.test(s)) langs.add('it');
  if (multiTag || dual || (subsFr && !frAudio)) langs.add('original');
  if (langs.size === 0) langs.add('original');

  const frVariant = (
    [
      [vff, 'VFF'],
      [truefrench, 'TRUEFRENCH'],
      [vf2, 'VF2'],
      [vfq, 'VFQ'],
      [french, 'FRENCH'],
      [vostfr, 'VOSTFR'],
      [subFrench, 'SUBFRENCH'],
    ] as const
  ).find(([present]) => present)?.[1];

  const languages = LANG_ORDER.filter((lang) => langs.has(lang));
  const multi = multiTag || dual;

  return frVariant === undefined
    ? { languages, multi, subsFr }
    : { languages, frVariant, multi, subsFr };
}
