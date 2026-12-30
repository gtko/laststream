import { recordProviderEvent } from '../metrics/index.js';
import { isRecord } from '../sources/http.js';
import { cachedInBlobs } from './blob-cache.js';
import { getJson, keyDigest, LtError, type LtContext, ltRequest, recordAt, TTL, type TvdbVersion } from './context.js';
import { mdblistAdmission, mdblistOpenBreaker } from './mdblist-guard.js';

const TMDB_BASE = 'https://api.themoviedb.org/3/';
const TMDB_PATH = /^(trending|movie|tv|discover|search|collection|watch|person|find|list)(\/[a-z0-9_-]+)*$/;
const TMDB_PUBLIC_PARAMS: ReadonlySet<string> = new Set([
  'language',
  'region',
  'page',
  'query',
  'sort_by',
  'with_genres',
  'with_watch_providers',
  'watch_region',
  'with_watch_monetization_types',
  'certification_country',
  'certification',
  'certification.lte',
  'certification.gte',
  'with_companies',
  'with_networks',
  'without_genres',
  'with_keywords',
  'without_keywords',
  'include_video_language',
  'append_to_response',
  'include_image_language',
  'primary_release_date.gte',
  'primary_release_date.lte',
  'first_air_date.gte',
  'first_air_date.lte',
  'air_date.gte',
  'air_date.lte',
  'vote_count.gte',
  'with_original_language',
  'include_adult',
  'external_source',
  'with_runtime.gte',
  'with_runtime.lte',
  'vote_average.gte',
  'vote_average.lte',
  'vote_count.lte',
  'with_origin_country',
  'with_type',
  'with_status',
  'without_companies',
  'with_people',
  'with_cast',
  'with_crew',
  'first_air_date_year',
  'primary_release_year',
  'year',
  'timezone',
  'screened_theatrically',
  'with_release_type',
  'release_date.gte',
  'release_date.lte',
]);
const TMDB_EXTERNAL_SOURCES: ReadonlySet<string> = new Set(['imdb_id', 'tvdb_id']);

export function tmdbPublicParams(query: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([key, value]) =>
        TMDB_PUBLIC_PARAMS.has(key) &&
        (key !== 'include_adult' || value === 'false') &&
        (key !== 'external_source' || TMDB_EXTERNAL_SOURCES.has(value)),
    ),
  );
}

export function tmdbTtl(sub: string): number {
  const segments = sub.split('/');
  if (segments.includes('watch')) return TTL.tmdbWatch;
  if (segments.includes('trending') && segments.includes('day')) return TTL.tmdbDay;
  if (segments.includes('trending') || segments.includes('popular')) return TTL.tmdbFast;
  return TTL.tmdb;
}

function tmdbUrl(sub: string, params: Record<string, string>): URL {
  const url = new URL(TMDB_BASE + sub);
  const query = new URLSearchParams(params);
  if (!query.has('language')) query.set('language', 'fr-FR');
  if (!query.has('region')) query.set('region', 'FR');
  query.forEach((value, key) => url.searchParams.set(key, value));
  return url;
}

export async function tmdbFetch(ctx: LtContext, token: string, sub: string, params: Record<string, string> = {}): Promise<unknown> {
  if (!TMDB_PATH.test(sub)) throw new LtError(404, 'not_found');
  const url = tmdbUrl(sub, params);
  const load = () => getJson(ctx, url.toString(), { headers: { Authorization: 'Bearer ' + token, accept: 'application/json' } }, undefined, { maxBytes: TMDB_MAX_BYTES });
  try {
    return slimTmdb(await load());
  } catch (err) {
    if (!(err instanceof LtError) || !TMDB_RETRYABLE.test(err.code)) throw err;
    await new Promise((resolve) => setTimeout(resolve, TMDB_RETRY_DELAY_MS));
    return slimTmdb(await load());
  }
}

const TMDB_RETRYABLE = /^upstream_(?:429|5\d\d)$/;
const TMDB_RETRY_DELAY_MS = 500;

export async function tmdbGet(
  ctx: LtContext,
  token: string,
  sub: string,
  params: Record<string, string> = {},
): Promise<unknown> {
  if (!TMDB_PATH.test(sub)) throw new LtError(404, 'not_found');
  const url = tmdbUrl(sub, params);
  const search = sub.split('/')[0] === 'search';
  return ctx.state.cache.get(`tmdb:${url.pathname}${url.search}`, tmdbTtl(sub), () => tmdbFetch(ctx, token, sub, params), {
    provider: 'tmdb',
    swr: true,
    l2: !search,
  });
}

export const TMDB_MAX_BYTES = 16 * 1024 * 1024;

export function slimTmdb(data: unknown): unknown {
  const episodes = (data as { episodes?: unknown } | null)?.episodes;
  if (Array.isArray(episodes)) {
    for (const ep of episodes) {
      if (ep && typeof ep === 'object') {
        delete (ep as Record<string, unknown>).crew;
        delete (ep as Record<string, unknown>).guest_stars;
      }
    }
  }
  return data;
}

const AUDIENCE_SOURCES = new Set(['imdb', 'tmdb', 'trakt', 'letterboxd', 'popcorn', 'tomatoesaudience']);
const MIN_AUDIENCE_VOTES = 20;

const MDB_TYPES: Record<string, string> = { movie: 'movie', tv: 'show', show: 'show' };

export interface MdbRatings {
  ratings: {
    imdb: number | null;
    rottentomatoes: number | null;
    rottentomatoes_audience: number | null;
    metacritic: number | null;
    letterboxd: number | null;
    tmdb: number | null;
    trakt: number | null;
  };
  score: number | null;
}

export class MdbRateLimited extends LtError {
  readonly retryAfterMs: number | undefined;

  constructor(retryAfterMs: number | undefined) {
    super(502, 'upstream_429', 'mdblist');
    this.name = 'MdbRateLimited';
    this.retryAfterMs = retryAfterMs;
  }
}

export function mdblistRetryDelayMs(headers: Headers, now: number = Date.now()): number | undefined {
  for (const name of ['retry-after', 'x-ratelimit-reset', 'ratelimit-reset', 'x-ratelimit-reset-after']) {
    const raw = headers.get(name)?.trim();
    if (!raw) continue;
    if (/^\d+(\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      return n > 1e9 ? Math.max(0, n * 1000 - now) : n * 1000;
    }
    const date = Date.parse(raw);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  return undefined;
}

export function mdblistTarget(type: string, id: string): { source: 'imdb' | 'tmdb'; mdbType: string; id: string } {
  const mdbType = MDB_TYPES[type];
  if (mdbType === undefined) throw new LtError(404, 'not_found');
  if (/^tt\d{5,12}$/.test(id)) return { source: 'imdb', mdbType, id };
  if (/^\d{1,9}$/.test(id)) return { source: 'tmdb', mdbType, id };
  throw new LtError(404, 'not_found');
}

export async function mdblistFetch(
  ctx: LtContext,
  apiKey: string,
  type: string,
  id: string,
): Promise<{ ratings: MdbRatings; released: string | null }> {
  const target = mdblistTarget(type, id);
  const url = `https://api.mdblist.com/${target.source}/${target.mdbType}/${encodeURIComponent(target.id)}?apikey=${encodeURIComponent(apiKey)}`;
  recordProviderEvent('mdblist', 'call');
  const res = await ltRequest(ctx, url);
  if (res.status === 429) throw new MdbRateLimited(mdblistRetryDelayMs(res.headers));
  if (!res.ok) throw new LtError(502, `upstream_${res.status}`);
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(res.bytes).toString('utf8')) as unknown;
  } catch {
    throw new LtError(502, 'upstream_bad_json');
  }
  if (isRecord(json) && typeof json.error === 'string' && /limit/i.test(json.error)) {
    throw new MdbRateLimited(mdblistRetryDelayMs(res.headers));
  }
  const list: unknown[] = isRecord(json) && Array.isArray(json.ratings) ? json.ratings : [];
  const pick = (name: string): number | null => {
    const entry = list.find((x) => isRecord(x) && x.source === name);
    if (!isRecord(entry) || typeof entry.value !== 'number') return null;
    if (AUDIENCE_SOURCES.has(name) && typeof entry.votes === 'number' && entry.votes < MIN_AUDIENCE_VOTES) return null;
    return entry.value;
  };
  const day = isRecord(json) && typeof json.released === 'string' ? json.released.slice(0, 10) : '';
  return {
    released: AIR_DATE.test(day) ? day : null,
    ratings: {
      ratings: {
        imdb: pick('imdb'),
        rottentomatoes: pick('tomatoes'),
        rottentomatoes_audience: pick('popcorn') ?? pick('tomatoesaudience'),
        metacritic: pick('metacritic'),
        letterboxd: pick('letterboxd'),
        tmdb: pick('tmdb'),
        trakt: pick('trakt'),
      },
      score: isRecord(json) && typeof json.score === 'number' ? json.score : null,
    },
  };
}

export async function mdblistRatings(ctx: LtContext, apiKey: string, type: string, id: string, guarded = false): Promise<MdbRatings> {
  mdblistTarget(type, id);
  return ctx.state.cache.get(`mdb:${type}:${id}`, TTL.mdb, async () => {
    if (guarded && (await mdblistAdmission(ctx)) !== undefined) throw new LtError(503, 'mdblist_unavailable', 'mdblist');
    try {
      return (await mdblistFetch(ctx, apiKey, type, id)).ratings;
    } catch (err) {
      if (guarded && err instanceof MdbRateLimited) await mdblistOpenBreaker(ctx, err.retryAfterMs);
      throw err;
    }
  });
}

export interface TvdbSeries {
  status: string;
  seasonCount: number;
  seasons: { number: number }[];
  nextAired: string;
  lastAired: string;
}

const TVDB_BLOB = 'cache/v2/tvdb';
const TVDB_V4_BASE = 'https://api4.thetvdb.com/v4';
const TVDB_V3_BASE = 'https://api.thetvdb.com';
const TVDB_V4_SESSION_MS = 20 * 24 * 3600e3;
const TVDB_V3_SESSION_MS = 24 * 3600e3;
const TVDB_VERSION_MS = 24 * 3600e3;
const TVDB_V3_MAX_PAGES = 100;
const AIR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function tvdbCredentialId(apiKey: string, pin: string | undefined): string {
  return keyDigest(JSON.stringify([apiKey, pin ?? null]));
}

async function tvdbLogin(ctx: LtContext, version: TvdbVersion, apiKey: string, pin: string | undefined): Promise<string> {
  const payload = version === 'v4' && pin !== undefined ? { apikey: apiKey, pin } : { apikey: apiKey };
  const json = await getJson(ctx, `${version === 'v4' ? TVDB_V4_BASE : TVDB_V3_BASE}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  const token = version === 'v4' ? recordAt(json, 'data').token : isRecord(json) ? json.token : undefined;
  if (typeof token !== 'string' || token === '') throw new LtError(502, 'tvdb_login_failed');
  return token;
}

async function tvdbToken(
  ctx: LtContext,
  version: TvdbVersion,
  apiKey: string,
  pin: string | undefined,
  force: boolean,
): Promise<string> {
  const sessionKey = `${version}:${tvdbCredentialId(apiKey, pin)}`;
  const session = ctx.state.tvdbSessions.get(sessionKey);
  if (!force && session !== undefined && session.exp > Date.now()) return session.token;
  const token = await tvdbLogin(ctx, version, apiKey, pin);
  const ttl = version === 'v4' ? TVDB_V4_SESSION_MS : TVDB_V3_SESSION_MS;
  ctx.state.tvdbSessions.set(sessionKey, { token, exp: Date.now() + ttl });
  return token;
}

export async function tvdbApiVersion(ctx: LtContext, apiKey: string, pin: string | undefined): Promise<TvdbVersion> {
  const credentialId = tvdbCredentialId(apiKey, pin);
  const known = ctx.state.tvdbVersions.get(credentialId);
  if (known !== undefined && known.exp > Date.now()) return known.version;
  let version: TvdbVersion = 'v4';
  try {
    await tvdbToken(ctx, 'v4', apiKey, pin, false);
  } catch (err) {
    if (!(err instanceof LtError) || err.code !== 'upstream_401') throw err;
    await tvdbToken(ctx, 'v3', apiKey, pin, false);
    version = 'v3';
  }
  ctx.state.tvdbVersions.set(credentialId, { version, exp: Date.now() + TVDB_VERSION_MS });
  return version;
}

async function withTvdbToken<T>(
  ctx: LtContext,
  apiKey: string,
  pin: string | undefined,
  run: (version: TvdbVersion, token: string) => Promise<T>,
): Promise<T> {
  const version = await tvdbApiVersion(ctx, apiKey, pin);
  const token = await tvdbToken(ctx, version, apiKey, pin, false);
  try {
    return await run(version, token);
  } catch (err) {
    if (!(err instanceof LtError) || err.code !== 'upstream_401') throw err;
    return run(version, await tvdbToken(ctx, version, apiKey, pin, true));
  }
}

function toTvdbSeries(status: unknown, seasonNumbers: number[], nextAired: unknown, lastAired: unknown): TvdbSeries {
  const seasons = seasonNumbers.map((number) => ({ number }));
  return {
    status: typeof status === 'string' ? status : '',
    seasonCount: seasons.length,
    seasons,
    nextAired: typeof nextAired === 'string' ? nextAired : '',
    lastAired: typeof lastAired === 'string' ? lastAired : '',
  };
}

async function tvdbV4Series(ctx: LtContext, token: string, id: string): Promise<TvdbSeries> {
  const json = await getJson(ctx, `${TVDB_V4_BASE}/series/${id}/extended?short=true`, {
    headers: { Authorization: 'Bearer ' + token, accept: 'application/json' },
  });
  const data = recordAt(json, 'data');
  const rawSeasons: unknown[] = Array.isArray(data.seasons) ? data.seasons : [];
  const seasonNumbers = rawSeasons
    .filter(isRecord)
    .filter((s) => isRecord(s.type) && s.type.type === 'official' && typeof s.number === 'number' && s.number > 0)
    .map((s) => Number(s.number));
  return toTvdbSeries(recordAt(data, 'status').name, seasonNumbers, data.nextAired, data.lastAired);
}

async function tvdbPages(
  ctx: LtContext,
  first: number,
  url: (page: number) => string,
  init: RequestInit,
  rows: (json: unknown) => unknown,
): Promise<unknown[]> {
  const out: unknown[] = [];
  let page: number | null = first;
  for (let read = 0; page !== null; read += 1) {
    if (read >= TVDB_V3_MAX_PAGES) throw new LtError(502, 'tvdb_too_many_pages');
    const json = await getJson(ctx, url(page), init);
    const list = rows(json);
    if (Array.isArray(list)) out.push(...list);
    const next: unknown = recordAt(json, 'links').next;
    page = typeof next === 'number' && next > page ? next : null;
  }
  return out;
}

async function tvdbV3Episodes(ctx: LtContext, token: string, id: string): Promise<unknown[]> {
  const init = { headers: { Authorization: 'Bearer ' + token, accept: 'application/json' } };
  return tvdbPages(ctx, 1, (page) => `${TVDB_V3_BASE}/series/${id}/episodes?page=${page}`, init, (json) =>
    isRecord(json) ? json.data : undefined,
  );
}

async function tvdbV3Series(ctx: LtContext, token: string, id: string): Promise<TvdbSeries> {
  const init = { headers: { Authorization: 'Bearer ' + token, accept: 'application/json' } };
  const [series, summary, episodes] = await Promise.all([
    getJson(ctx, `${TVDB_V3_BASE}/series/${id}`, init),
    getJson(ctx, `${TVDB_V3_BASE}/series/${id}/episodes/summary`, init),
    tvdbV3Episodes(ctx, token, id),
  ]);
  const airedSeasons = recordAt(summary, 'data').airedSeasons;
  const seasonNumbers = (Array.isArray(airedSeasons) ? [...new Set<number>(airedSeasons.map(Number))] : [])
    .filter((n) => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b);
  const today = new Date(Date.now()).toISOString().slice(0, 10);
  let nextAired = '';
  let lastAired = '';
  for (const episode of episodes) {
    if (!isRecord(episode) || typeof episode.airedSeason !== 'number' || episode.airedSeason <= 0) continue;
    const date = episode.firstAired;
    if (typeof date !== 'string' || !AIR_DATE.test(date)) continue;
    if (date > today) {
      if (nextAired === '' || date < nextAired) nextAired = date;
    } else if (date > lastAired) {
      lastAired = date;
    }
  }
  return toTvdbSeries(recordAt(series, 'data').status, seasonNumbers, nextAired, lastAired);
}

export async function tvdbSeries(ctx: LtContext, apiKey: string, id: string, pin?: string): Promise<TvdbSeries> {
  if (!/^\d{1,9}$/.test(id)) throw new LtError(404, 'not_found');
  return cachedInBlobs(
    ctx,
    `${TVDB_BLOB}/series/${id}.json`,
    TTL.tvdb,
    () =>
      withTvdbToken(ctx, apiKey, pin, (version, token) =>
        version === 'v4' ? tvdbV4Series(ctx, token, id) : tvdbV3Series(ctx, token, id),
      ),
    'tvdb',
  );
}

export type TvdbLang = 'fr' | 'en';

export interface TvdbAiredEpisode {
  season: number;
  number: number;
  name: string | null;
  overview: string | null;
  airDate: string | null;
  runtime: number | null;
  image: string | null;
}

const TVDB_V4_LANG: Record<TvdbLang, string> = { fr: 'fra', en: 'eng' };

function intOf(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function airDateOf(value: unknown): string | null {
  return typeof value === 'string' && AIR_DATE.test(value) ? value : null;
}

const TVDB_ARTWORK = 'https://artworks.thetvdb.com';

function tvdbImage(value: unknown): string | null {
  const text = nonEmpty(value)?.trim();
  if (text === undefined) return null;
  if (/^https:\/\//i.test(text)) return text;
  if (/^http:\/\//i.test(text)) return 'https://' + text.slice('http://'.length);
  if (/^[\w./-]+$/.test(text) && !text.includes('..')) return `${TVDB_ARTWORK}/banners/${text.replace(/^\/+(banners\/)?/, '')}`;
  return null;
}

function airedFromV4(raw: unknown): TvdbAiredEpisode | undefined {
  if (!isRecord(raw)) return undefined;
  const season = intOf(raw.seasonNumber);
  const number = intOf(raw.number);
  if (season === null || number === null || number < 1) return undefined;
  return {
    season,
    number,
    name: nonEmpty(raw.name),
    overview: nonEmpty(raw.overview),
    airDate: airDateOf(raw.aired),
    runtime: intOf(raw.runtime) || null,
    image: tvdbImage(raw.image),
  };
}

function airedFromV3(raw: unknown): TvdbAiredEpisode | undefined {
  if (!isRecord(raw)) return undefined;
  const season = intOf(raw.airedSeason);
  const number = intOf(raw.airedEpisodeNumber);
  if (season === null || number === null || number < 1) return undefined;
  return {
    season,
    number,
    name: nonEmpty(raw.episodeName),
    overview: nonEmpty(raw.overview),
    airDate: airDateOf(raw.firstAired),
    runtime: null,
    image: tvdbImage(raw.filename),
  };
}

type TvdbOrder = 'default' | 'official';

async function tvdbAired(ctx: LtContext, token: string, id: string, lang: TvdbLang, version: TvdbVersion, order: TvdbOrder): Promise<TvdbAiredEpisode[]> {
  if (version === 'v4') {
    const init = { headers: { Authorization: 'Bearer ' + token, accept: 'application/json' } };
    const rows = await tvdbPages(
      ctx,
      0,
      (page) => `${TVDB_V4_BASE}/series/${id}/episodes/${order}/${TVDB_V4_LANG[lang]}?page=${page}`,
      init,
      (json) => recordAt(json, 'data').episodes,
    );
    return rows.map(airedFromV4).filter((e): e is TvdbAiredEpisode => e !== undefined);
  }
  const init = { headers: { Authorization: 'Bearer ' + token, accept: 'application/json', 'accept-language': lang } };
  const rows = await tvdbPages(ctx, 1, (page) => `${TVDB_V3_BASE}/series/${id}/episodes?page=${page}`, init, (json) =>
    isRecord(json) ? json.data : undefined,
  );
  return rows.map(airedFromV3).filter((e): e is TvdbAiredEpisode => e !== undefined);
}

export async function tvdbAiredEpisodes(
  ctx: LtContext,
  apiKey: string,
  id: string,
  lang: TvdbLang,
  pin?: string,
): Promise<TvdbAiredEpisode[]> {
  if (!/^\d{1,9}$/.test(id)) throw new LtError(404, 'not_found');
  return cachedInBlobs(
    ctx,
    `${TVDB_BLOB}/aired-v2/${id}/${lang}.json`,
    TTL.tvdb,
    () =>
      withTvdbToken(ctx, apiKey, pin, async (version, token) => {
        const rows = await tvdbAired(ctx, token, id, lang, version, 'default');
        if (rows.length > 0 || version !== 'v4') return rows;
        return tvdbAired(ctx, token, id, lang, version, 'official');
      }),
    'tvdb',
  );
}
