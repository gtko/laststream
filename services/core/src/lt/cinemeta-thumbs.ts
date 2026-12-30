import { isRecord } from '../sources/http.js';
import { getJson, LtError, type LtContext, TTL } from './context.js';

export interface CinemetaThumb {
  season: number;
  episode: number;
  released: string | null;
  thumbnail: string;
}

const CINEMETA = 'https://v3-cinemeta.strem.io/meta/series';
const IMDB_ID = /^tt\d{5,12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}/;

const intOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export async function cinemetaThumbs(ctx: LtContext, imdbId: string): Promise<CinemetaThumb[]> {
  if (!IMDB_ID.test(imdbId)) return [];
  return ctx.state.cache.get(`cinemeta:thumbs:${imdbId}`, TTL.episodes, async () => {
    let json: unknown;
    try {
      json = await getJson(ctx, `${CINEMETA}/${imdbId}.json`);
    } catch (err) {
      if (err instanceof LtError && err.code === 'upstream_404') return [];
      throw err;
    }
    const videos = isRecord(json) && isRecord(json.meta) && Array.isArray(json.meta.videos) ? json.meta.videos : [];
    return videos.flatMap((raw): CinemetaThumb[] => {
      if (!isRecord(raw)) return [];
      const season = intOf(raw.season);
      const episode = intOf(raw.episode) ?? intOf(raw.number);
      const thumbnail = httpsUrl(raw.thumbnail);
      if (season === null || episode === null || episode < 1 || thumbnail === null) return [];
      const released = typeof raw.released === 'string' && DAY.test(raw.released) ? raw.released.slice(0, 10) : null;
      return [{ season, episode, released, thumbnail }];
    });
  }, { provider: 'cinemeta', swr: true });
}

export function pickThumb(
  thumbs: readonly CinemetaThumb[],
  season: number,
  episode: number,
  airDate: string | null,
  used: Set<CinemetaThumb>,
): string | null {
  const free = thumbs.filter((t) => !used.has(t));
  const byNumber = free.find((t) => t.season === season && t.episode === episode);
  if (byNumber !== undefined && (airDate === null || byNumber.released === null || byNumber.released === airDate)) {
    used.add(byNumber);
    return byNumber.thumbnail;
  }
  if (airDate === null) return null;
  const sameDay = free.filter((t) => t.released === airDate);
  if (sameDay.length !== 1) return null;
  const [hit] = sameDay as [CinemetaThumb];
  used.add(hit);
  return hit.thumbnail;
}
