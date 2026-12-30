import { fetchText, isRecord } from '../sources/http.js';
import type { ContentRef } from '../types.js';
import type { ContentMeta } from './types.js';
import { sharedCache, type TtlCache } from '../cache/ttl-cache.js';

const TMDB_API_URL = 'https://api.themoviedb.org/3';
const TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4000;
const IMDB_ID = /^tt\d+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const FR_AGES: ReadonlySet<number> = new Set([10, 12, 16, 18]);
const EPISODE_WINDOW_DAYS = 14;

export interface TmdbMetaOptions {
  tmdbToken?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  cache?: TtlCache;
  cinemetaRuntimeSeconds?: number;
}

type JsonResult = { kind: 'ok'; json: unknown } | { kind: 'absent' } | { kind: 'error' };

export function certificationAge(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === 'TP') return 0;
  const age = Number(trimmed.replace(/^-/, ''));
  return FR_AGES.has(age) ? age : undefined;
}

function strictestAge(values: readonly unknown[]): number | undefined {
  const ages = values.map(certificationAge).filter((age): age is number => age !== undefined);
  return ages.length > 0 ? Math.max(...ages) : undefined;
}

function resultsFor(container: unknown, country: string): Record<string, unknown>[] {
  if (!isRecord(container) || !Array.isArray(container.results)) return [];
  return container.results.filter(isRecord).filter((entry) => entry.iso_3166_1 === country);
}

function movieCertification(json: Record<string, unknown>): number | undefined {
  const values = resultsFor(json.release_dates, 'FR').flatMap((entry) =>
    Array.isArray(entry.release_dates) ? entry.release_dates.filter(isRecord).map((date) => date.certification) : [],
  );
  return strictestAge(values);
}

function seriesCertification(json: Record<string, unknown>): number | undefined {
  return strictestAge(resultsFor(json.content_ratings, 'FR').map((entry) => entry.rating));
}

function minutesToSeconds(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value * 60) : undefined;
}

function isoDate(value: unknown): string | undefined {
  return typeof value === 'string' && ISO_DATE.test(value) ? value : undefined;
}

function compact(meta: ContentMeta): ContentMeta {
  const result: ContentMeta = {};
  if (meta.runtimeSeconds !== undefined) result.runtimeSeconds = meta.runtimeSeconds;
  if (meta.certificationFr !== undefined) result.certificationFr = meta.certificationFr;
  if (meta.releaseDate !== undefined) result.releaseDate = meta.releaseDate;
  if (meta.releaseWindowDays !== undefined) result.releaseWindowDays = meta.releaseWindowDays;
  return result;
}

function withCinemetaRuntime(meta: ContentMeta, cinemetaSeconds: number | undefined): ContentMeta {
  if (meta.runtimeSeconds !== undefined) return meta;
  if (cinemetaSeconds === undefined || !Number.isFinite(cinemetaSeconds) || cinemetaSeconds <= 0) return meta;
  return { ...meta, runtimeSeconds: cinemetaSeconds };
}

async function getJson(url: string, token: string, fetchFn: typeof fetch, timeoutMs: number): Promise<JsonResult> {
  try {
    const response = await fetchText(
      fetchFn,
      url,
      { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
      timeoutMs,
    );
    if (response.status === 404) return { kind: 'absent' };
    if (!response.ok) return { kind: 'error' };
    return { kind: 'ok', json: JSON.parse(response.text) as unknown };
  } catch {
    return { kind: 'error' };
  }
}

function tmdbIdFrom(found: unknown, type: ContentRef['type']): number | undefined {
  if (!isRecord(found)) return undefined;
  const results = found[type === 'movie' ? 'movie_results' : 'tv_results'];
  if (!Array.isArray(results) || !isRecord(results[0])) return undefined;
  const id = results[0].id;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : undefined;
}

interface FetchOutcome {
  meta: ContentMeta;
  complete: boolean;
}

async function fetchTmdbMeta(
  ref: ContentRef,
  token: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<FetchOutcome> {
  const findUrl = `${TMDB_API_URL}/find/${ref.imdbId}?external_source=imdb_id`;
  const found = await getJson(findUrl, token, fetchFn, timeoutMs);
  if (found.kind === 'error') return { meta: {}, complete: false };
  if (found.kind === 'absent') return { meta: {}, complete: true };

  const id = tmdbIdFrom(found.json, ref.type);
  if (id === undefined) return { meta: {}, complete: true };

  if (ref.type === 'movie') {
    const movieUrl = `${TMDB_API_URL}/movie/${id}?append_to_response=release_dates`;
    const movie = await getJson(movieUrl, token, fetchFn, timeoutMs);
    if (movie.kind === 'error') return { meta: {}, complete: false };
    const json = movie.kind === 'ok' && isRecord(movie.json) ? movie.json : undefined;
    if (json === undefined) return { meta: {}, complete: true };
    return {
      meta: compact({
        runtimeSeconds: minutesToSeconds(json.runtime),
        certificationFr: movieCertification(json),
        releaseDate: isoDate(json.release_date),
      }),
      complete: true,
    };
  }

  const hasEpisode = Number.isInteger(ref.season) && Number.isInteger(ref.episode);
  const [show, episode] = await Promise.all([
    getJson(`${TMDB_API_URL}/tv/${id}?append_to_response=content_ratings`, token, fetchFn, timeoutMs),
    hasEpisode
      ? getJson(`${TMDB_API_URL}/tv/${id}/season/${ref.season}/episode/${ref.episode}`, token, fetchFn, timeoutMs)
      : Promise.resolve<JsonResult>({ kind: 'absent' }),
  ]);
  const complete = show.kind !== 'error' && episode.kind !== 'error';
  const meta: ContentMeta = {};
  if (show.kind === 'ok' && isRecord(show.json)) {
    const certificationFr = seriesCertification(show.json);
    if (certificationFr !== undefined) meta.certificationFr = certificationFr;
  }
  if (episode.kind === 'ok' && isRecord(episode.json)) {
    const runtimeSeconds = minutesToSeconds(episode.json.runtime);
    const releaseDate = isoDate(episode.json.air_date);
    if (runtimeSeconds !== undefined) meta.runtimeSeconds = runtimeSeconds;
    if (releaseDate !== undefined) {
      meta.releaseDate = releaseDate;
      meta.releaseWindowDays = EPISODE_WINDOW_DAYS;
    }
  }
  return { meta: compact(meta), complete };
}

function cacheKey(ref: ContentRef): string {
  return `${ref.type}:${ref.imdbId}:${ref.season ?? '-'}:${ref.episode ?? '-'}`;
}

export async function getContentMeta(ref: ContentRef, opts: TmdbMetaOptions = {}): Promise<ContentMeta> {
  const cinemetaSeconds = opts.cinemetaRuntimeSeconds;
  try {
    const token = opts.tmdbToken?.trim();
    if (token === undefined || token === '') return withCinemetaRuntime({}, cinemetaSeconds);
    if (ref.type !== 'movie' && ref.type !== 'series') return withCinemetaRuntime({}, cinemetaSeconds);
    if (!IMDB_ID.test(ref.imdbId)) return withCinemetaRuntime({}, cinemetaSeconds);

    const outcome = await (opts.cache ?? sharedCache()).get(
      `meta:${cacheKey(ref)}`,
      (result) => (result.complete ? TTL_MS : 0),
      () => fetchTmdbMeta(ref, token, opts.fetch ?? fetch, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      { provider: 'tmdb', swr: true },
    );
    return withCinemetaRuntime(outcome.meta, cinemetaSeconds);
  } catch {
    return withCinemetaRuntime({}, cinemetaSeconds);
  }
}
