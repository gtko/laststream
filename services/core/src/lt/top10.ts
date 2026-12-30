import { isRecord } from '../sources/http.js';
import { TTL, type LtContext } from './context.js';
import { tmdbGet } from './providers.js';

const TOP_TYPES = ['movie', 'tv', 'all'] as const;
export type TopType = (typeof TOP_TYPES)[number];
export type TopKind = 'movie' | 'tv';
export type TopWindow = 'week' | 'day';

const WINDOW_OF: Record<TopType, TopWindow> = { movie: 'week', tv: 'week', all: 'day' };

export function isTopType(value: string): value is TopType {
  return (TOP_TYPES as readonly string[]).includes(value);
}

export function topWindowOf(type: TopType, requested: string | undefined): TopWindow | null {
  const expected = WINDOW_OF[type];
  return requested === undefined || requested === expected ? expected : null;
}

const TOP_SIZE = 10;
const MAX_PAGES = 8;
const DIGITAL_RELEASE_TYPES: readonly number[] = [4, 5];
const DIRECT_KINDS = ['flatrate', 'free', 'ads'] as const;
const FRESH_MOVIE_DAYS = 365;
const FRESH_SERIES_DAYS = 365;
const NEW_SEASON_DAYS = 120;
const LONG_RUNNER_EPISODES = 100;
const LONG_RUNNER_YEARS = 3;
const EXCLUDED_TV_GENRES: readonly number[] = [10763, 10764, 10766, 10767];
const CHECK_BATCH = 5;
const DAY_MS = 24 * 3600e3;

type Json = Record<string, unknown>;

export interface Top10Page {
  page: number;
  raw: number;
  results: Json[];
}

function isoDay(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

function releasedBy(value: unknown, today: string): boolean {
  const day = isoDay(value);
  return day !== null && day <= today;
}

function within(value: unknown, from: string, to: string): boolean {
  const day = isoDay(value);
  return day !== null && day >= from && day <= to;
}

export function shiftDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function yearsBefore(day: string, years: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

function usableReleases(detail: Json, region: string): Json[] {
  const block = detail.release_dates;
  const entries = isRecord(block) && Array.isArray(block.results) ? block.results.filter(isRecord) : [];
  const datesOf = (code: string): Json[] => {
    const entry = entries.find((r) => r.iso_3166_1 === code);
    return entry !== undefined && Array.isArray(entry.release_dates) ? entry.release_dates.filter(isRecord) : [];
  };
  const own = datesOf(region);
  return own.length > 0 ? own : datesOf('US');
}

function hasDirectProviderIn(detail: Json, region: string): boolean {
  const block = detail['watch/providers'];
  if (!isRecord(block) || !isRecord(block.results)) return false;
  const country = block.results[region];
  if (!isRecord(country)) return false;
  return DIRECT_KINDS.some((kind) => {
    const list = country[kind];
    return Array.isArray(list) && list.length > 0;
  });
}

function digitalReleased(detail: Json, region: string, today: string): boolean {
  return usableReleases(detail, region).some((r) => typeof r.type === 'number' && DIGITAL_RELEASE_TYPES.includes(r.type) && releasedBy(r.release_date, today));
}

export function movieAvailable(detail: Json, region: string, today: string): boolean {
  return hasDirectProviderIn(detail, region) || digitalReleased(detail, region, today);
}

export function movieFresh(detail: Json, today: string): boolean {
  return within(detail.release_date, shiftDays(today, -FRESH_MOVIE_DAYS), today);
}

export function seriesAired(detail: Json, today: string): boolean {
  const last = detail.last_episode_to_air;
  const lastAirDate = isRecord(last) ? last.air_date : undefined;
  return releasedBy(detail.first_air_date, today) || releasedBy(lastAirDate, today);
}

function seasonNumberOf(season: Json): number {
  return typeof season.season_number === 'number' ? season.season_number : 0;
}

function latestAiredSeason(detail: Json, today: string): Json | null {
  const seasons = Array.isArray(detail.seasons) ? detail.seasons.filter(isRecord) : [];
  const aired = seasons.filter((season) => seasonNumberOf(season) > 0 && releasedBy(season.air_date, today));
  return aired.length > 0 ? aired.reduce((latest, season) => (seasonNumberOf(season) > seasonNumberOf(latest) ? season : latest)) : null;
}

function hasNewSeason(detail: Json, today: string): boolean {
  const season = latestAiredSeason(detail, today);
  return season !== null && within(season.air_date, shiftDays(today, -NEW_SEASON_DAYS), today);
}

export function seriesFresh(detail: Json, today: string): boolean {
  return within(detail.first_air_date, shiftDays(today, -FRESH_SERIES_DAYS), today) || hasNewSeason(detail, today);
}

export function isLongRunner(detail: Json, today: string): boolean {
  const episodes = typeof detail.number_of_episodes === 'number' ? detail.number_of_episodes : 0;
  if (episodes <= LONG_RUNNER_EPISODES) return false;
  const day = isoDay(detail.first_air_date);
  return day === null || day < yearsBefore(today, LONG_RUNNER_YEARS);
}

export function hasExcludedTvGenre(detail: Json): boolean {
  const genres = Array.isArray(detail.genres) ? detail.genres.filter(isRecord) : [];
  return genres.some((genre) => typeof genre.id === 'number' && EXCLUDED_TV_GENRES.includes(genre.id));
}

async function isAvailable(ctx: LtContext, token: string, kind: TopKind, item: Json, region: string, today: string): Promise<boolean> {
  const id = item.id;
  if (typeof id !== 'number') return false;
  try {
    if (kind === 'movie') {
      const detail = await tmdbGet(ctx, token, `movie/${id}`, { append_to_response: 'release_dates,watch/providers' });
      return isRecord(detail) && movieAvailable(detail, region, today) && movieFresh(detail, today);
    }
    const detail = await tmdbGet(ctx, token, `tv/${id}`);
    return (
      isRecord(detail) &&
      seriesAired(detail, today) &&
      seriesFresh(detail, today) &&
      !isLongRunner(detail, today) &&
      !hasExcludedTvGenre(detail)
    );
  } catch {
    return false;
  }
}

function kindOf(type: TopType, item: Json): TopKind | null {
  if (type !== 'all') return type;
  return item.media_type === 'movie' || item.media_type === 'tv' ? item.media_type : null;
}

export interface ListSource {
  path: string;
  params: Record<string, string>;
}

export function discoverParams(kind: TopKind, region: string, today: string): Record<string, string> {
  const dateField = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
  const days = kind === 'movie' ? FRESH_MOVIE_DAYS : FRESH_SERIES_DAYS;
  const params: Record<string, string> = {
    watch_region: region,
    with_watch_monetization_types: DIRECT_KINDS.join('|'),
    sort_by: 'popularity.desc',
    include_adult: 'false',
    [`${dateField}.gte`]: shiftDays(today, -days),
    [`${dateField}.lte`]: today,
  };
  if (kind === 'tv') params.without_genres = EXCLUDED_TV_GENRES.join(',');
  return params;
}

export function sourcesOf(type: TopType, region: string, today: string): ListSource[] {
  if (type === 'all') {
    return [
      { path: 'trending/all/day', params: {} },
      { path: 'trending/all/week', params: {} },
    ];
  }
  return [
    { path: `trending/${type}/week`, params: {} },
    { path: `discover/${type}`, params: discoverParams(type, region, today) },
    { path: `${type}/popular`, params: {} },
  ];
}

async function listPage(ctx: LtContext, token: string, source: ListSource, page: number): Promise<Json[]> {
  const json = await tmdbGet(ctx, token, source.path, { ...source.params, page: String(page) });
  return isRecord(json) && Array.isArray(json.results) ? json.results.filter(isRecord).filter((r) => typeof r.id === 'number') : [];
}

async function buildTop10Page(ctx: LtContext, token: string, type: TopType, region: string, page: number, today: string): Promise<Top10Page> {
  const checked = new Set<string>();
  const results: Json[] = [];
  let raw = 0;
  let pagesRead = 0;
  for (const source of sourcesOf(type, region, today)) {
    for (let current = page; pagesRead < MAX_PAGES && results.length < TOP_SIZE; current++) {
      pagesRead++;
      const received = await listPage(ctx, token, source, current);
      if (received.length === 0) break;
      raw += received.length;
      const fresh: Array<{ kind: TopKind; item: Json }> = [];
      for (const item of received) {
        const kind = kindOf(type, item);
        if (kind === null) continue;
        const key = `${kind}:${item.id as number}`;
        if (checked.has(key)) continue;
        checked.add(key);
        fresh.push({ kind, item });
      }
      for (let i = 0; i < fresh.length && results.length < TOP_SIZE; i += CHECK_BATCH) {
        const batch = fresh.slice(i, i + CHECK_BATCH);
        const keep = await Promise.all(batch.map(({ kind, item }) => isAvailable(ctx, token, kind, item, region, today)));
        batch.forEach(({ item }, j) => {
          if (keep[j] === true && results.length < TOP_SIZE) results.push(item);
        });
      }
    }
  }
  return { page, raw, results };
}

export function todayOf(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function top10Page(ctx: LtContext, token: string, type: TopType, region: string, page: number, now: number): Promise<Top10Page> {
  const today = todayOf(now);
  const ttl = WINDOW_OF[type] === 'day' ? TTL.tmdbDay : TTL.tmdbFast;
  return ctx.state.cache.get(`top10v3:${type}:${region}:${today}:${page}`, ttl, () => buildTop10Page(ctx, token, type, region, page, today), {
    provider: 'tmdb',
    swr: true,
  });
}
