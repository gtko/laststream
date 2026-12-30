import { getLangPrefs, LANG_NONE, LANG_VO } from './langPrefs';
import { getVideoLang, type VideoLang } from './prefs';
import { t as tr } from '../i18n';

export interface TmdbVideo {
  key?: string;
  site?: string;
  type?: string;
  name?: string;
  official?: boolean;
  published_at?: string;
  size?: number;
  iso_639_1?: string | null;
  iso_3166_1?: string | null;
}

export interface TrailerLang extends VideoLang {
  secondary?: string;
}

const COUNTRY: Record<string, string> = { fr: 'FR', en: 'US', es: 'ES', de: 'DE', it: 'IT', ja: 'JP', ko: 'KR', pt: 'BR' };

export function trailerLang(): TrailerLang {
  const base = getVideoLang();
  let lang = base.lang;
  let secondary: string | undefined;
  try {
    const lp = getLangPrefs();
    if (lp.audio && lp.audio !== LANG_VO && lp.audio !== LANG_NONE) lang = lp.audio;
    if (lp.audio2 && lp.audio2 !== LANG_VO && lp.audio2 !== LANG_NONE && lp.audio2 !== lang) secondary = lp.audio2;
  } catch {}
  const core: VideoLang = lang === base.lang ? base : { lang, tag: `${lang}-${COUNTRY[lang] ?? lang.toUpperCase()}`, country: COUNTRY[lang] ?? lang.toUpperCase() };
  return secondary ? { ...core, secondary } : core;
}

export function includeVideoLanguages(pref: TrailerLang): string {
  return [pref.lang, pref.secondary ?? 'en', 'null', 'en'].filter((c, i, all) => all.indexOf(c) === i).join(',');
}

const DUB_MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
  ['fr', /\bvff?\b|version fran[cç]a(?:is|ise)|\bdoubl[é]e?s?\b/i],
  ['en', /\benglish\b/i],
  ['es', /\bdoblad[oa]s?\b|\bespa[ñn]ol(?:a)?\b|\blatino\b|\bcastellano\b/i],
  ['de', /\bdeutsch(?:e|er)?\b|\bsynchronisiert(?:e)?\b|\bsynchro\b/i],
  ['it', /\bitaliano\b|\bdoppiat[oa]\b/i],
];
const SUB_MARKERS: Partial<Record<string, RegExp>> = {
  fr: /\bvost(?:fr)?\b|sous[- ]titr/i,
  es: /\bvose\b|subtitulad|subt[ií]tulo/i,
  de: /\bomu\b|untertitel/i,
  it: /sottotitol|\bsub ita\b/i,
};
const GENERIC_SUB = /\bsubtitles?\b|\bsubtitled\b/i;
const EXCLUDED = /behind the scenes|featurette|bloopers?|b[eê]tisier|\br[ée]cap\b|making[- ]of|coulisses|\bextraits?\b/i;
const CLIP_NAME = /\bclips?\b/i;
const TEASER = /\bteaser\b/i;
const CANDIDATE_TYPES: readonly string[] = [tr('Trailer'), tr('Teaser'), tr('Clip')];
const PROMO = /deauville|cannes|venise|avant[- ]premi[eè]re|festival|au cin[ée]ma le|en salles? le|\bbeach\b|\binterviews?\b|\bspots? tv\b|\btv spots?\b|r[ée]actions?\b|\bbonus\b/i;
const OFFICIAL = /bande[- ]annonce officielle|official trailer|tr[aá]iler oficial|offizieller trailer|trailer ufficiale/i;
const NEWER = /\bnouvel{1,2}e?\b|\bnouveau\b|\bfinale?\b|\bfinal trailer\b|\bnew trailer\b|\bbande[- ]annonce 2\b|\btrailer 2\b/i;
const PLATFORM = /disney\+|netflix|prime video|canal\+|apple tv/i;

function isSubtitled(v: TmdbVideo, pref: TrailerLang): boolean {
  const name = v.name ?? '';
  return (SUB_MARKERS[pref.lang]?.test(name) ?? false) || GENERIC_SUB.test(name);
}

const FR_BANNER = /bande[- ]annonce/i;

export function audioLangOf(v: TmdbVideo): string | null {
  const name = v.name ?? '';
  const dub = DUB_MARKERS.find(([, re]) => re.test(name));
  if (dub) return dub[0];
  if (FR_BANNER.test(name)) return 'fr';
  return v.iso_639_1 || null;
}

function langGroup(v: TmdbVideo, pref: TrailerLang): number {
  if (isSubtitled(v, pref)) return 1;
  const audio = audioLangOf(v);
  if (audio === pref.lang) return 0;
  if (pref.secondary && audio === pref.secondary) return 2;
  if (!audio) return 3;
  return audio === 'en' ? 4 : 5;
}

function kindRank(v: TmdbVideo): number {
  if (v.type === 'Teaser' || (v.type === 'Trailer' && TEASER.test(v.name ?? ''))) return 1;
  return v.type === 'Trailer' ? 0 : 2;
}

export function videoTier(v: TmdbVideo, pref: TrailerLang): number {
  return (v.type === 'Clip' ? 100 : 0) + (PROMO.test(v.name ?? '') ? 50 : 0) + langGroup(v, pref) * 3 + kindRank(v);
}

export function titleScore(v: TmdbVideo, pref: TrailerLang): number {
  const name = v.name ?? '';
  const explicit = DUB_MARKERS.find(([lang]) => lang === pref.lang)?.[1].test(name) ? 4 : 0;
  return explicit + (OFFICIAL.test(name) ? 3 : 0) + (NEWER.test(name) ? 2 : 0) - (PLATFORM.test(name) ? 1 : 0);
}

function compareVideos(a: TmdbVideo, b: TmdbVideo, pref: TrailerLang): number {
  const t = videoTier(a, pref) - videoTier(b, pref);
  if (t) return t;
  const region = (v: TmdbVideo) => (langGroup(v, pref) === 0 && v.iso_3166_1 === pref.country ? 0 : 1);
  return titleScore(b, pref) - titleScore(a, pref)
    || region(a) - region(b)
    || Number(!!b.official) - Number(!!a.official)
    || (Date.parse(b.published_at ?? '') || 0) - (Date.parse(a.published_at ?? '') || 0)
    || Number(b.size === 1080) - Number(a.size === 1080);
}

const playable = (v: TmdbVideo): boolean => v.site === 'YouTube' && !!v.key;

export function isTrailerCandidate(v: TmdbVideo): boolean {
  const name = v.name ?? '';
  return playable(v) && CANDIDATE_TYPES.includes(v.type ?? '') && !EXCLUDED.test(name) && (v.type === 'Clip' || !CLIP_NAME.test(name));
}

export function pickTrailer(videos: TmdbVideo[] | null | undefined, pref: TrailerLang): { key: string; vo: boolean } {
  return pickTrailers(videos, pref, 1)[0] ?? { key: '', vo: false };
}

export function pickTrailers(videos: TmdbVideo[] | null | undefined, pref: TrailerLang, limit = 5): Array<{ key: string; vo: boolean }> {
  const pool = (videos ?? []).filter(isTrailerCandidate).sort((a, b) => compareVideos(a, b, pref));
  const seen = new Set<string>();
  const out: Array<{ key: string; vo: boolean }> = [];
  for (const v of pool) {
    const key = v.key ?? '';
    if (out.length >= limit) break;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, vo: langGroup(v, pref) !== 0 });
  }
  return out;
}

export function pickTrailerKey(videos: TmdbVideo[] | null | undefined, pref: TrailerLang): string {
  return pickTrailer(videos, pref).key;
}

export function isVoVideo(v: TmdbVideo, pref: TrailerLang): boolean {
  return langGroup(v, pref) !== 0;
}

export function hasTrailerInLang(videos: TmdbVideo[] | null | undefined, pref: TrailerLang): boolean {
  return (videos ?? []).some((v) => isTrailerCandidate(v) && langGroup(v, pref) === 0);
}

export function sortVideos<T extends TmdbVideo>(videos: T[], typeOrder: (v: T) => number, pref: TrailerLang): T[] {
  return videos.slice().sort((a, b) => typeOrder(a) - typeOrder(b) || compareVideos(a, b, pref));
}

const REGIONAL_TAGS: Partial<Record<string, readonly string[]>> = { fr: ['fr-FR', 'fr-CA', 'fr-BE', 'fr-CH'] };

export function trailerFallbackTags(pref: TrailerLang): string[] {
  return [...(REGIONAL_TAGS[pref.lang] ?? [])];
}

export function mergeVideos(a: TmdbVideo[], b: TmdbVideo[]): TmdbVideo[] {
  const seen = new Set(a.map((v) => `${v.site}:${v.key}`));
  const extra = b.filter((v) => {
    const id = `${v.site}:${v.key}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return a.concat(extra);
}

export type VideosFetcher = (path: string, params: Record<string, string>) => Promise<{ results?: TmdbVideo[] } | null | undefined>;

export async function completeVideos(
  list: TmdbVideo[],
  type: 'movie' | 'tv',
  id: string | number,
  pref: TrailerLang,
  fetchVideos: VideosFetcher,
): Promise<TmdbVideo[]> {
  const include = includeVideoLanguages(pref);
  const steps: Array<readonly [string, string]> = type === 'tv'
    ? [[`tv/${id}/season/1/videos`, pref.tag]]
    : trailerFallbackTags(pref).map((tag) => [`movie/${id}/videos`, tag] as const);
  let all = list;
  for (const [path, language] of steps) {
    if (hasTrailerInLang(all, pref)) break;
    try {
      all = mergeVideos(all, (await fetchVideos(path, { language, include_video_language: include }))?.results ?? []);
    } catch {
    }
  }
  if (all.some(isTrailerCandidate)) return all;
  try {
    return mergeVideos(all, (await fetchVideos(`${type}/${id}/videos`, { language: 'en-US' }))?.results ?? []);
  } catch {
    return all;
  }
}
