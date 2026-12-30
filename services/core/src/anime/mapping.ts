import { fetchBytes, type FetchFn, isRecord, SourceError } from '../sources/http.js';

export const FRIBB_ANIME_LIST_URL = 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MEMORY_TTL_MS = DAY_MS;
const DEFAULT_RETRY_AFTER_MS = 10 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 10_000;
const LIST_MAX_BYTES = 20 * 1024 * 1024;
const IMDB_ID = /^tt\d+$/;

export interface EpisodeMapping {
  absolute: number;
  season: number;
  episode: number;
}

export interface AnimeEntry {
  imdbId: string;
  type?: string;
  season?: number;
  episodeOffset?: number;
  episodeCount?: number;
  episodes?: readonly EpisodeMapping[];
}

export interface SeasonEpisode {
  season: number;
  episode: number;
}

type Index = ReadonlyMap<string, readonly AnimeEntry[]>;

const EMPTY_INDEX: Index = new Map();

const isNonNegativeInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isPositiveInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1;

function normalizeImdbId(value: string): string | undefined {
  const id = value.trim().toLowerCase();
  return IMDB_ID.test(id) ? id : undefined;
}

function seasonFromIds(value: unknown): number | undefined {
  if (!isRecord(value)) return undefined;
  if (isNonNegativeInteger(value.tvdb)) return value.tvdb;
  if (isNonNegativeInteger(value.tmdb)) return value.tmdb;
  return undefined;
}

export function parseFribbList(json: unknown): AnimeEntry[] {
  if (!Array.isArray(json)) throw new SourceError('liste anime au format inattendu');
  const entries: AnimeEntry[] = [];
  for (const raw of json as unknown[]) {
    if (!isRecord(raw) || raw.type === 'MOVIE') continue;
    const imdbId = typeof raw.imdb_id === 'string' ? normalizeImdbId(raw.imdb_id) : undefined;
    if (imdbId === undefined) continue;
    const entry: AnimeEntry = { imdbId };
    if (typeof raw.type === 'string') entry.type = raw.type;
    const season = seasonFromIds(raw.season);
    if (season !== undefined) entry.season = season;
    entries.push(entry);
  }
  return entries;
}

export function fromTmdbEpisodeGroups(groups: unknown): EpisodeMapping[] {
  if (!Array.isArray(groups)) return [];
  const byAbsolute = new Map<number, EpisodeMapping>();
  for (const group of groups as unknown[]) {
    if (!isRecord(group) || !Array.isArray(group.episodes)) continue;
    for (const raw of group.episodes as unknown[]) {
      if (!isRecord(raw)) continue;
      const { order, season_number: season, episode_number: episode } = raw;
      if (!isNonNegativeInteger(order) || !isNonNegativeInteger(season) || !isPositiveInteger(episode)) continue;
      const absolute = order + 1;
      if (!byAbsolute.has(absolute)) byAbsolute.set(absolute, { absolute, season, episode });
    }
  }
  return [...byAbsolute.values()].sort((a, b) => a.absolute - b.absolute);
}

function seasonOffset(entry: AnimeEntry): number | undefined {
  if (entry.episodeOffset !== undefined) return isNonNegativeInteger(entry.episodeOffset) ? entry.episodeOffset : undefined;
  return entry.season === 1 ? 0 : undefined;
}

const hasEpisodes = (entry: AnimeEntry): boolean => (entry.episodes?.length ?? 0) > 0;

function indexByImdb(entries: readonly AnimeEntry[]): Index {
  const index = new Map<string, AnimeEntry[]>();
  for (const entry of entries) {
    const id = normalizeImdbId(entry.imdbId);
    if (id === undefined) continue;
    const list = index.get(id) ?? [];
    list.push(entry);
    index.set(id, list);
  }
  return index;
}

export interface FribbListOptions {
  fetch?: FetchFn;
  timeoutMs?: number;
}

export async function fetchFribbList(opts: FribbListOptions = {}): Promise<AnimeEntry[]> {
  try {
    const result = await fetchBytes(
      opts.fetch ?? fetch,
      FRIBB_ANIME_LIST_URL,
      { headers: { accept: 'application/json' } },
      opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      { maxBytes: LIST_MAX_BYTES },
    );
    if (!result.ok) throw new SourceError(`liste anime indisponible (HTTP ${result.status})`);
    return parseFribbList(JSON.parse(new TextDecoder('utf-8').decode(result.bytes)));
  } catch (err) {
    if (err instanceof SourceError) throw err;
    throw new SourceError('liste anime indisponible');
  }
}

export interface AnimeMapperOptions {
  loadMap: () => Promise<readonly AnimeEntry[]>;
  ttlMs?: number;
  retryAfterMs?: number;
  now?: () => number;
}

export class AnimeMapper {
  private readonly loadMap: () => Promise<readonly AnimeEntry[]>;
  private readonly ttlMs: number;
  private readonly retryAfterMs: number;
  private readonly now: () => number;
  private index: Index | undefined;
  private loadedAt = 0;
  private failedAt: number | undefined;
  private loading: Promise<Index> | undefined;

  constructor(opts: AnimeMapperOptions) {
    this.loadMap = opts.loadMap;
    this.ttlMs = opts.ttlMs ?? DEFAULT_MEMORY_TTL_MS;
    this.retryAfterMs = opts.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS;
    this.now = opts.now ?? Date.now;
  }

  async toAbsolute(imdbId: string, season: number, episode: number): Promise<number | undefined> {
    const id = normalizeImdbId(imdbId);
    if (id === undefined || !isNonNegativeInteger(season) || !isPositiveInteger(episode)) return undefined;
    const entries = (await this.table()).get(id);
    if (entries === undefined) return undefined;

    const explicit = entries.filter(hasEpisodes);
    if (explicit.length > 0) {
      for (const entry of explicit) {
        for (const mapping of entry.episodes ?? []) {
          if (mapping.season === season && mapping.episode === episode) return mapping.absolute;
        }
      }
      return undefined;
    }

    for (const entry of entries) {
      if (entry.season !== season) continue;
      const offset = seasonOffset(entry);
      if (offset === undefined) continue;
      if (entry.episodeCount !== undefined && episode > entry.episodeCount) continue;
      return offset + episode;
    }
    return undefined;
  }

  async toSeasonEpisode(imdbId: string, absolute: number): Promise<SeasonEpisode | undefined> {
    const id = normalizeImdbId(imdbId);
    if (id === undefined || !isPositiveInteger(absolute)) return undefined;
    const entries = (await this.table()).get(id);
    if (entries === undefined) return undefined;

    const explicit = entries.filter(hasEpisodes);
    if (explicit.length > 0) {
      for (const entry of explicit) {
        for (const mapping of entry.episodes ?? []) {
          if (mapping.absolute === absolute) return { season: mapping.season, episode: mapping.episode };
        }
      }
      return undefined;
    }

    const segments = entries
      .flatMap((entry) => {
        const offset = seasonOffset(entry);
        if (entry.season === undefined || offset === undefined || offset >= absolute) return [];
        return [{ entry, season: entry.season, offset }];
      })
      .sort((a, b) => b.offset - a.offset);
    for (const segment of segments) {
      const episode = absolute - segment.offset;
      if (segment.entry.episodeCount !== undefined && episode > segment.entry.episodeCount) continue;
      return { season: segment.season, episode };
    }
    return undefined;
  }

  private async table(): Promise<Index> {
    const now = this.now();
    if (this.index !== undefined && now - this.loadedAt < this.ttlMs) return this.index;
    if (this.failedAt !== undefined && now - this.failedAt < this.retryAfterMs) return this.index ?? EMPTY_INDEX;
    if (this.loading === undefined) {
      this.loading = this.refresh().finally(() => {
        this.loading = undefined;
      });
    }
    return this.loading;
  }

  private async refresh(): Promise<Index> {
    try {
      this.index = indexByImdb(await this.loadMap());
      this.loadedAt = this.now();
      this.failedAt = undefined;
    } catch {
      this.failedAt = this.now();
    }
    return this.index ?? EMPTY_INDEX;
  }
}
