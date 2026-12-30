import { api } from './lt';

export interface CanonEpisode {
  season: number;
  episode: number;
  absolute?: number;
  name: string;
  overview: string;
  airDate: string;
  runtime?: number;
  still: string;
  streamId?: string;
  mal?: number;
  malEpisode?: number;
  kitsu?: number;
}

export interface CanonSeason {
  number: number;
  name: string;
  airDate: string;
  episodes: CanonEpisode[];
}

export interface Canon {
  source: string;
  seasons: CanonSeason[];
}

type Raw = Record<string, any>;
const pick = (o: Raw, ...keys: string[]): any => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
const day = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 10) : '');
const streamIdOf = (v: unknown): { streamId?: string } => (typeof v === 'string' && v !== '' ? { streamId: v } : {});

function animeIdsOf(e: Raw): Pick<CanonEpisode, 'mal' | 'malEpisode' | 'kitsu'> {
  const id = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined);
  const mal = id(e.mal);
  const malEpisode = id(e.malEpisode);
  if (mal === undefined || malEpisode === undefined) return {};
  const kitsu = id(e.kitsu);
  return { mal, malEpisode, ...(kitsu === undefined ? {} : { kitsu }) };
}

export function altIdsOf(e: Pick<CanonEpisode, 'mal' | 'malEpisode' | 'kitsu'> | null | undefined): string[] {
  if (!e || e.mal === undefined || e.malEpisode === undefined) return [];
  return [`mal:${e.mal}:${e.malEpisode}`, ...(e.kitsu === undefined ? [] : [`kitsu:${e.kitsu}:${e.malEpisode}`])];
}

export function normalizeCanon(raw: unknown): Canon | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Raw;
  const list: Raw[] | undefined = Array.isArray(r.seasons) ? r.seasons : undefined;
  if (!list) return null;
  const seasons: CanonSeason[] = [];
  for (const s of list) {
    const number = num(pick(s, 'number', 'seasonNumber', 'season_number', 'season'));
    if (number === undefined || !Array.isArray(s.episodes)) continue;
    const episodes: CanonEpisode[] = [];
    for (const e of s.episodes as Raw[]) {
      const episode = num(pick(e, 'number', 'episodeNumber', 'episode_number', 'episode'));
      if (episode === undefined) continue;
      episodes.push({
        season: number,
        episode,
        absolute: num(pick(e, 'absolute', 'absoluteNumber', 'absolute_number')),
        name: String(pick(e, 'name', 'title') ?? ''),
        overview: String(pick(e, 'overview', 'description') ?? ''),
        airDate: day(pick(e, 'airDate', 'air_date', 'aired')),
        runtime: num(pick(e, 'runtime', 'length')),
        still: String(pick(e, 'still', 'still_path', 'stillPath', 'image', 'thumbnail') ?? ''),
        ...streamIdOf(pick(e, 'streamId', 'stream_id')),
        ...animeIdsOf(e),
      });
    }
    episodes.sort((a, b) => a.episode - b.episode);
    seasons.push({ number, name: String(pick(s, 'name', 'title') ?? ''), airDate: day(pick(s, 'airDate', 'air_date', 'aired')) || episodes.find((e) => e.airDate)?.airDate || '', episodes });
  }
  if (!seasons.length) return null;
  seasons.sort((a, b) => a.number - b.number);
  return { source: String(pick(r, 'source', 'order') ?? 'canon'), seasons };
}

export interface CanonSummary {
  seasons: Array<{ season_number: number; episode_count: number; air_date: string; name: string }>;
  lastAired: { season_number: number; episode_number: number } | null;
  next: CanonEpisode | null;
  nSeasons: number;
  nEpisodes: number;
}

export function canonSummary(c: Canon, today: string): CanonSummary {
  const real = c.seasons.filter((s) => s.number > 0);
  const all = real.flatMap((s) => s.episodes);
  const aired = all.filter((e) => e.airDate && e.airDate <= today);
  const last = aired[aired.length - 1];
  const next = all.find((e) => e.airDate && e.airDate >= today) ?? null;
  return {
    seasons: c.seasons.map((s) => ({ season_number: s.number, episode_count: s.episodes.length, air_date: s.airDate, name: s.name })),
    lastAired: last ? { season_number: last.season, episode_number: last.episode } : null,
    next,
    nSeasons: real.length,
    nEpisodes: all.length,
  };
}

export function tmdbShape(e: CanonEpisode): Record<string, unknown> {
  return {
    episode_number: e.episode,
    season_number: e.season,
    absolute_number: e.absolute,
    name: e.name,
    overview: e.overview,
    air_date: e.airDate || null,
    runtime: e.runtime,
    still_path: e.still || null,
  };
}

const cache = new Map<string, Promise<Canon | null>>();

export function fetchCanon(tmdbId: string | number, language = 'fr-FR'): Promise<Canon | null> {
  const key = tmdbId + '|' + language;
  if (!cache.has(key)) {
    const p = api<unknown>(`series/${tmdbId}/episodes`, { language })
      .then(normalizeCanon)
      .catch((err: { status?: number; code?: string }) => {
        if (err?.status !== 404) cache.delete(key);
        return null;
      });
    cache.set(key, p);
  }
  return cache.get(key)!;
}

export function pickAiredEpisode(c: Canon, airDate: string): CanonEpisode | null {
  if (!airDate) return null;
  const hits = c.seasons.filter((s) => s.number > 0).flatMap((s) => s.episodes).filter((e) => e.airDate === airDate);
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

export async function canonAiredOn(tmdbId: string | number, airDate: string): Promise<CanonEpisode | null> {
  const c = await fetchCanon(tmdbId);
  return c ? pickAiredEpisode(c, airDate) : null;
}

export const clearCanonCache = (): void => cache.clear();

export function canonFromFiche(raw: unknown): Canon | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Raw;
  if (!Array.isArray(r.seasons) || !Array.isArray(r.episodes)) return null;
  const seasons = r.seasons as Raw[];
  const flat = r.episodes as Raw[];
  const numbers = new Set<number>();
  for (const s of seasons) if (typeof s?.number === 'number') numbers.add(s.number);
  for (const e of flat) if (typeof e?.season === 'number') numbers.add(e.season);
  const nested = [...numbers].map((number) => ({
    ...(seasons.find((s) => s?.number === number) ?? { number }),
    episodes: flat.filter((e) => e?.season === number),
  }));
  return normalizeCanon({ source: r.source, seasons: nested });
}

export function seedCanon(tmdbId: string | number, language: string, canon: Canon): void {
  const key = tmdbId + '|' + language;
  if (!cache.has(key)) cache.set(key, Promise.resolve(canon));
}

export function bonusLast<T extends { season_number: number; episode_count?: number }>(seasons: readonly T[]): T[] {
  const real = seasons.filter((s) => s.season_number > 0).sort((a, b) => a.season_number - b.season_number);
  const bonus = seasons.filter((s) => s.season_number === 0 && (s.episode_count ?? 1) > 0);
  return [...real, ...bonus];
}

export interface EpisodeIds {
  streamId: string;
  season: number;
  episode: number;
  altIds: string[];
}

export async function episodeIds(
  req: { id: string | number; season?: number | null; episode?: number | null; streamId?: string | null },
  imdb: string,
): Promise<EpisodeIds> {
  const season = req.season ?? 1;
  const episode = req.episode ?? 1;
  let canon: Canon | null = null;
  try {
    if (/^\d+$/.test(String(req.id))) canon = await fetchCanon(req.id);
  } catch {
    canon = null;
  }
  const hit = canon?.seasons.find((s) => s.number === season)?.episodes.find((e) => e.episode === episode);
  const streamId = req.streamId || hit?.streamId || `${imdb}:${season}:${episode}`;
  const match = /^(tt\d+):(\d+):(\d+)$/.exec(streamId);
  const own = match !== null && match[1] === imdb;
  return { streamId, season: own ? Number(match[2]) : season, episode: own ? Number(match[3]) : episode, altIds: altIdsOf(hit) };
}
