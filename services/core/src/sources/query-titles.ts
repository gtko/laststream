import type { ContentRef, RawStream } from '../types.js';
import { fetchText, isRecord, type FetchFn } from './http.js';
import type { TitleInfo } from './indexers.js';
import { sharedCache, type TtlCache } from '../cache/ttl-cache.js';

const TMDB_API_URL = 'https://api.themoviedb.org/3';
const DEFAULT_TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TITLES_CACHE_VERSION = 'v2';
const IMDB_ID = /^tt\d+$/;
const MAX_TITLE_LENGTH = 200;

const MAX_QUERIES = 8;
const MAX_ALIASES = 30;

export interface TitleVariants {
  titles: string[];
  year?: number;
  fr?: string;
  en?: string;
  tvdbId?: number;
  aliases?: string[];
  digitalDate?: string;
  released?: string;
  digitalKnown?: boolean;
  watchable?: boolean;
}

export interface TitleVariantsOptions {
  tmdbToken?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
  cache?: TtlCache;
  fallbackTitle?: TitleInfo;
}

interface TmdbTitles extends TitleVariants {
  complete: boolean;
}

export function nameTokens(text: string): string[] {
  return stripAccents(text)
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token !== '');
}

const LEADING_GROUP = /^\s*(?:\[[^\]]*\]\s*|www\.[a-z0-9-]+\.[a-z]{2,6}[\s._|-]+|[a-z0-9-]+\.[a-z]{2,6}\s+[-_|–]+\s*)+/i;

function releaseTokens(name: string): string[] {
  return nameTokens(name.replace(LEADING_GROUP, ''));
}

function titleTokenForms(title: string): string[][] {
  const forms = [nameTokens(title), nameTokens(title.replace(/['’]/g, ' '))].filter((tokens) => tokens.length > 0);
  const seen = new Set<string>();
  return forms.filter((tokens) => {
    const key = tokens.join(' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const YEAR_TOKEN_ONLY = /^(?:19|20)\d{2}$/;
const EPISODE_TOKEN = /^(?:s\d{1,3}(?:e\d{1,4})*|(?:e|ep)\d{1,4}|\d{1,2}x\d{2,3})$/;
const RESOLUTION_TOKEN = /^(?:\d{3,4}[pi]|[248]k|uhd|hd|hdr)$/;
const BARE_NUMBER = /^\d{1,4}$/;
const LABEL_TOKENS = new Set([
  'saison', 'saisons', 'season', 'seasons', 'integrale', 'complete',
  'multi', 'vf', 'vff', 'vfq', 'vfi', 'vf2', 'vfb', 'vo', 'vost', 'vostfr', 'vostf', 'subfrench', 'truefrench', 'french', 'fr',
  'english', 'eng', 'en', 'dual',
  'web', 'webrip', 'webdl', 'dl', 'bluray', 'blu', 'ray', 'bdrip', 'brrip', 'bd', 'hdtv', 'dvdrip', 'dvd', 'hdrip', 'remux',
  'amzn', 'nf', 'ddp', 'x264', 'x265', 'h264', 'h265', 'hevc', '10bit',
]);

function isTitleEndMarker(token: string): boolean {
  return YEAR_TOKEN_ONLY.test(token) || EPISODE_TOKEN.test(token) || RESOLUTION_TOKEN.test(token) || LABEL_TOKENS.has(token);
}

function titleEndsAt(tokens: readonly string[], index: number): boolean {
  if (index === tokens.length) return true;
  if (isTitleEndMarker(tokens[index])) return true;
  return BARE_NUMBER.test(tokens[index]) && (index + 1 === tokens.length || isTitleEndMarker(tokens[index + 1]));
}

function openingTitleLength(tokens: readonly string[], titles: readonly string[]): number | undefined {
  let best: number | undefined;
  for (const title of titles) {
    for (const form of titleTokenForms(title)) {
      if (form.length > tokens.length || !form.every((token, index) => tokens[index] === token)) continue;
      if (!titleEndsAt(tokens, form.length)) continue;
      if (best === undefined || form.length > best) best = form.length;
    }
  }
  return best;
}

export function nameMatchesTitles(name: string, titles: readonly string[]): boolean {
  if (!titles.some((title) => titleTokenForms(title).length > 0)) return true;
  return openingTitleLength(releaseTokens(name), titles) !== undefined;
}

function tvdbIdFrom(external: Record<string, unknown> | undefined): number | undefined {
  const id = external?.tvdb_id;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : undefined;
}

function cleanTitle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
  return trimmed === '' ? undefined : trimmed;
}

function unique(values: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (value === undefined) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function yearOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{4}/.test(value)) return undefined;
  return Number(value.slice(0, 4));
}

export function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}+/gu, '');
}

export function stripPunctuation(text: string): string {
  return text.replace(/[:'’"«»().,!?[\]&/-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function tmdbIdFrom(found: Record<string, unknown>, type: ContentRef['type']): number | undefined {
  const results = found[type === 'movie' ? 'movie_results' : 'tv_results'];
  if (!Array.isArray(results) || !isRecord(results[0])) return undefined;
  const id = results[0].id;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : undefined;
}

async function getJson(
  url: string,
  token: string,
  fetchFn: FetchFn,
  timeoutMs: number,
): Promise<Record<string, unknown> | undefined> {
  try {
    const res = await fetchText(
      fetchFn,
      url,
      { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
      timeoutMs,
    );
    if (!res.ok) return undefined;
    const json: unknown = JSON.parse(res.text);
    return isRecord(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

async function fetchTmdbTitles(ref: ContentRef, token: string, fetchFn: FetchFn, timeoutMs: number): Promise<TmdbTitles> {
  const found = await getJson(`${TMDB_API_URL}/find/${ref.imdbId}?external_source=imdb_id`, token, fetchFn, timeoutMs);
  if (found === undefined) return { titles: [], complete: false };
  const id = tmdbIdFrom(found, ref.type);
  if (id === undefined) return { titles: [], complete: true };

  const isMovie = ref.type === 'movie';
  const kind = isMovie ? 'movie' : 'tv';
  const titleKey = isMovie ? 'title' : 'name';
  const originalKey = isMovie ? 'original_title' : 'original_name';
  const dateKey = isMovie ? 'release_date' : 'first_air_date';
  const [en, fr, external, releases, providers] = await Promise.all([
    getJson(`${TMDB_API_URL}/${kind}/${id}?language=en-US&append_to_response=alternative_titles`, token, fetchFn, timeoutMs),
    getJson(`${TMDB_API_URL}/${kind}/${id}?language=fr-FR`, token, fetchFn, timeoutMs),
    isMovie ? Promise.resolve(undefined) : getJson(`${TMDB_API_URL}/tv/${id}/external_ids`, token, fetchFn, timeoutMs),
    isMovie ? getJson(`${TMDB_API_URL}/movie/${id}/release_dates`, token, fetchFn, timeoutMs) : Promise.resolve(undefined),
    isMovie ? getJson(`${TMDB_API_URL}/movie/${id}/watch/providers`, token, fetchFn, timeoutMs) : Promise.resolve(undefined),
  ]);
  const titles = unique([
    cleanTitle(en?.[originalKey]) ?? cleanTitle(fr?.[originalKey]),
    cleanTitle(en?.[titleKey]),
    cleanTitle(fr?.[titleKey]),
  ]);
  const year = yearOf(en?.[dateKey]) ?? yearOf(fr?.[dateKey]);
  const out: TmdbTitles = {
    titles,
    year,
    fr: cleanTitle(fr?.[titleKey]),
    en: cleanTitle(en?.[titleKey]),
    complete: en !== undefined && fr !== undefined,
  };
  const tvdbId = tvdbIdFrom(external);
  if (tvdbId !== undefined) out.tvdbId = tvdbId;
  const aliases = aliasesOf(en, isMovie, titles);
  if (aliases.length > 0) out.aliases = aliases;
  const released = isMovie ? (dayOf(en?.[dateKey]) ?? dayOf(fr?.[dateKey])) : undefined;
  if (released !== undefined) out.released = released;
  if (isMovie && releases !== undefined) {
    out.digitalKnown = true;
    const digital = digitalDateOf(releases);
    if (digital !== undefined) out.digitalDate = digital;
  }
  if (isMovie && providers !== undefined && watchableIn(providers)) out.watchable = true;
  return out;
}

function watchableIn(providers: Record<string, unknown>): boolean {
  const block = providers.results;
  const country = isRecord(block) ? block.FR : undefined;
  if (!isRecord(country)) return false;
  return ['flatrate', 'free', 'ads', 'rent', 'buy'].some((kind) => {
    const list = country[kind];
    return Array.isArray(list) && list.length > 0;
  });
}

function dayOf(value: unknown): string | undefined {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : undefined;
}

function digitalDateOf(releases: Record<string, unknown>): string | undefined {
  const entries = Array.isArray(releases.results) ? releases.results.filter(isRecord) : [];
  const daysOf = (regions: Record<string, unknown>[]): string[] =>
    regions
      .flatMap((entry) => (Array.isArray(entry.release_dates) ? entry.release_dates.filter(isRecord) : []))
      .filter((d) => d.type === 4 || d.type === 5)
      .map((d) => dayOf(d.release_date))
      .filter((day): day is string => day !== undefined)
      .sort();
  const own = daysOf(entries.filter((r) => r.iso_3166_1 === 'FR'));
  return own[0] ?? daysOf(entries)[0];
}

function aliasesOf(en: Record<string, unknown> | undefined, isMovie: boolean, titles: readonly string[]): string[] {
  const block = en?.alternative_titles;
  const list = isRecord(block) ? block[isMovie ? 'titles' : 'results'] : undefined;
  if (!Array.isArray(list)) return [];
  const known = new Set(titles.map((title) => title.toLowerCase()));
  const aliases = unique(list.map((entry: unknown) => (isRecord(entry) ? cleanTitle(entry.title) : undefined)))
    .filter((title) => !known.has(title.toLowerCase()));
  return aliases.slice(0, MAX_ALIASES);
}

function finish(found: TitleVariants, fallback: TitleInfo | undefined): TitleVariants {
  const titles = unique([...found.titles, cleanTitle(fallback?.title)]);
  const out: TitleVariants = { titles };
  const year = found.year ?? fallback?.year;
  if (year !== undefined) out.year = year;
  if (found.fr !== undefined) out.fr = found.fr;
  if (found.en !== undefined) out.en = found.en;
  if (found.tvdbId !== undefined) out.tvdbId = found.tvdbId;
  if (found.aliases !== undefined) out.aliases = found.aliases;
  if (found.released !== undefined) out.released = found.released;
  if (found.digitalKnown !== undefined) out.digitalKnown = found.digitalKnown;
  if (found.digitalDate !== undefined) out.digitalDate = found.digitalDate;
  if (found.watchable !== undefined) out.watchable = found.watchable;
  return out;
}

export async function getTitleVariants(ref: ContentRef, opts: TitleVariantsOptions = {}): Promise<TitleVariants> {
  const fallback = opts.fallbackTitle;
  try {
    const token = opts.tmdbToken?.trim();
    if (token === undefined || token === '' || !IMDB_ID.test(ref.imdbId)) return finish({ titles: [] }, fallback);

    const found = await (opts.cache ?? sharedCache()).get<TmdbTitles>(
      `titles:${TITLES_CACHE_VERSION}:${ref.type}:${ref.imdbId}`,
      (result) => (result.complete && result.titles.length > 0 ? CACHE_TTL_MS : 0),
      () => fetchTmdbTitles(ref, token, opts.fetch ?? fetch, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      { provider: 'tmdb', swr: true },
    );
    return finish(found, fallback);
  } catch {
    return finish({ titles: [] }, fallback);
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function seriesSuffixes(ref: ContentRef): string[] {
  const { season, episode } = ref;
  if (season === undefined) return [''];
  if (episode === undefined) return [` Saison ${season}`, ` S${pad2(season)}`];
  return [` S${pad2(season)}`, ` Saison ${season}`, ' Intégrale', ' complete', ` S${pad2(season)}E${pad2(episode)}`];
}

const hasLatinLetter = (text: string): boolean => /\p{Script=Latin}/u.test(text);

export function idQueryOf(variants: TitleVariants): string | undefined {
  return orderedEntries(variants)
    .map((entry) => cleanTitle(entry.text))
    .find((text): text is string => text !== undefined && hasLatinLetter(text));
}

const FOLDS: readonly ((text: string) => string)[] = [
  (text) => text,
  stripAccents,
  (text) => stripPunctuation(stripAccents(text)),
  stripPunctuation,
];

interface TitleEntry {
  text: string;
  lang: 'fr' | 'en' | 'other';
}

function orderedEntries(variants: TitleVariants): TitleEntry[] {
  const entries: TitleEntry[] = [];
  const seen = new Set<string>();
  const add = (text: string | undefined, lang: TitleEntry['lang']): void => {
    if (text === undefined) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ text, lang });
  };
  add(cleanTitle(variants.fr), 'fr');
  add(cleanTitle(variants.en), 'en');
  for (const title of variants.titles) add(cleanTitle(title), 'other');
  return entries;
}

function movieQueries(variants: TitleVariants): string[] {
  const year = variants.year;
  const queries: string[] = [];
  for (const fold of FOLDS) {
    for (const { text, lang } of orderedEntries(variants)) {
      const base = cleanTitle(fold(text));
      if (base === undefined) continue;
      const withYear = year === undefined ? undefined : `${base} ${year}`;
      const pair = lang === 'en' ? [withYear, base] : [base, withYear];
      for (const query of pair) {
        if (query !== undefined) queries.push(query);
      }
    }
  }
  return queries;
}

function seriesQueries(variants: TitleVariants, ref: ContentRef): string[] {
  const bases = orderedEntries(variants)
    .map((entry) => cleanTitle(entry.text))
    .filter((text): text is string => text !== undefined && hasLatinLetter(text));
  const suffixes = seriesSuffixes(ref);
  const queries: string[] = [];
  for (const fold of FOLDS) {
    for (const base of bases) {
      for (const suffix of suffixes) {
        const folded = cleanTitle(fold(`${base}${suffix}`));
        if (folded !== undefined) queries.push(folded);
      }
    }
  }
  return queries;
}

export function buildQueries(variants: TitleVariants, ref: ContentRef): string[] {
  const queries = ref.type === 'movie' ? movieQueries(variants) : seriesQueries(variants, ref);
  return unique(queries.map(cleanTitle)).slice(0, MAX_QUERIES);
}

export function releaseYear(name: string, titles: readonly string[] = []): number | undefined {
  const tokens = releaseTokens(name);
  const from = openingTitleLength(tokens, titles) ?? 0;
  let last: number | undefined;
  for (const token of tokens.slice(from)) {
    if (YEAR_TOKEN_ONLY.test(token)) last = Number(token);
  }
  return last;
}

export function detectYear(title: string): number | undefined {
  return releaseYear(title);
}

export function yearMatches(resultTitle: string, year: number | undefined, titles: readonly string[] = []): boolean {
  if (year === undefined) return true;
  const detected = releaseYear(resultTitle, titles);
  return detected === undefined || Math.abs(detected - year) <= 1;
}

export function releaseYearFits(name: string, variants: TitleVariants, type: ContentRef['type']): boolean {
  const year = variants.year;
  if (year === undefined) return true;
  const detected = releaseYear(name, [...variants.titles, ...(variants.aliases ?? [])]);
  if (detected === undefined) return true;
  return type === 'movie' ? Math.abs(detected - year) <= 1 : detected >= year - 1;
}

function dayOfTime(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

const RECENT_RELEASE_YEARS = 3;

const DIGITAL_WINDOW_DAYS = 120;

export function movieNotYetDigital(variants: TitleVariants, now: number = Date.now()): boolean {
  if (variants.digitalKnown !== true || variants.year === undefined || variants.watchable === true) return false;
  if (variants.year < new Date(now).getUTCFullYear() - RECENT_RELEASE_YEARS) return false;
  if (variants.digitalDate !== undefined) return variants.digitalDate > dayOfTime(now);
  return variants.released === undefined || variants.released > dayOfTime(now - DIGITAL_WINDOW_DAYS * 24 * 3600e3);
}

function movieYearsOf(variants: TitleVariants): number[] {
  const digitalYear = variants.digitalDate === undefined ? undefined : Number(variants.digitalDate.slice(0, 4));
  return [variants.year, digitalYear].filter((y): y is number => y !== undefined && Number.isInteger(y));
}

export function movieReleaseFits(name: string, variants: TitleVariants, now: number = Date.now()): boolean {
  const year = variants.year;
  if (year === undefined) return true;
  const detected = releaseYear(name, [...variants.titles, ...(variants.aliases ?? [])]);
  if (movieNotYetDigital(variants, now)) return detected === year;
  if (detected === undefined) return true;
  return movieYearsOf(variants).some((y) => Math.abs(detected - y) <= 1);
}

export function filterByYear(streams: RawStream[], ref: ContentRef, variants: TitleVariants | undefined, now: number = Date.now()): RawStream[] {
  if (ref.type !== 'movie' || variants === undefined || variants.year === undefined) return streams;
  return streams.filter((stream) => movieReleaseFits(stream.title ?? stream.filename ?? '', variants, now));
}
