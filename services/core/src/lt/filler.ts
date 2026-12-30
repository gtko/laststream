import { isRecord } from '../sources/http.js';
import { LtError, type LtContext, ltRequest, recordAt, thirdPartyOf, TTL } from './context.js';
import { type SeriesEpisode, type SeriesServices, seriesEpisodes } from './episodes.js';
import { armEntries, type ArmEntry } from './skip.js';

type FillerKind = 'filler' | 'recap';

interface FillerEpisode {
  season: number;
  episode: number;
  kind: FillerKind;
}

interface FillersResponse {
  fillers: FillerEpisode[];
}

export interface FillersResult extends FillersResponse {
  degraded: boolean;
}

interface MalFillers {
  filler: number[];
  recap: number[];
}

const JIKAN_BASE = 'https://api.jikan.moe/v4';
const MAX_PAGES = 20;
const IMDB_PREFIX = /^(tt\d{5,12}):/;

export const jikanTiming = { pageGapMs: 400, retryDefaultMs: 1000, retryMaxMs: 3000 };

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) ? value : undefined);
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(headers: Headers): number {
  const seconds = Number(headers.get('retry-after'));
  const ms = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : jikanTiming.retryDefaultMs;
  return Math.min(ms, jikanTiming.retryMaxMs);
}

async function jikanPage(ctx: LtContext, url: string): Promise<unknown> {
  let res = await ltRequest(ctx, url);
  if (res.status === 429) {
    await pause(retryDelay(res.headers));
    res = await ltRequest(ctx, url);
  }
  if (!res.ok) throw new LtError(502, `upstream_${res.status}`, undefined, thirdPartyOf(url));
  try {
    return JSON.parse(Buffer.from(res.bytes).toString('utf8')) as unknown;
  } catch {
    throw new LtError(502, 'upstream_bad_json', undefined, thirdPartyOf(url));
  }
}

async function malFillers(ctx: LtContext, malId: number): Promise<MalFillers> {
  return ctx.state.cache.get<MalFillers>(
    `jikan:fillers:${malId}`,
    (value) => (value.filler.length + value.recap.length > 0 ? TTL.fillers : TTL.fillersEmpty),
    async () => {
      const result: MalFillers = { filler: [], recap: [] };
      for (let page = 1; page <= MAX_PAGES; page++) {
        if (page > 1) await pause(jikanTiming.pageGapMs);
        const json = await jikanPage(ctx, `${JIKAN_BASE}/anime/${malId}/episodes?page=${page}`);
        const data = isRecord(json) && Array.isArray(json.data) ? json.data.filter(isRecord) : [];
        for (const entry of data) {
          const n = num(entry.mal_id);
          if (n === undefined) continue;
          if (entry.recap === true) result.recap.push(n);
          else if (entry.filler === true) result.filler.push(n);
        }
        if (recordAt(json, 'pagination').has_next_page !== true) break;
      }
      return result;
    },
    { provider: 'jikan' },
  );
}

function imdbOf(episodes: readonly SeriesEpisode[]): string | undefined {
  for (const e of episodes) {
    const match = e.streamId === undefined ? null : IMDB_PREFIX.exec(e.streamId);
    if (match?.[1] !== undefined) return match[1];
  }
  return undefined;
}

interface MalTarget {
  mal: number;
  find: (n: number) => SeriesEpisode | undefined;
}

function malTargets(entries: readonly ArmEntry[], episodes: readonly SeriesEpisode[]): MalTarget[] {
  const withMal = entries.filter((entry) => entry.mal !== undefined);
  const single = withMal.length === 1 && withMal[0]?.tmdbSeason === undefined ? withMal[0] : undefined;
  if (single?.mal !== undefined) return [{ mal: single.mal, find: (n) => episodes.find((e) => e.absolute === n) }];
  const perSeason = new Map<number, number>();
  for (const entry of withMal) {
    if (entry.tmdbSeason !== undefined) perSeason.set(entry.tmdbSeason, (perSeason.get(entry.tmdbSeason) ?? 0) + 1);
  }
  return withMal.flatMap((entry): MalTarget[] => {
    const season = entry.tmdbSeason;
    if (entry.mal === undefined || season === undefined || perSeason.get(season) !== 1) return [];
    return [{ mal: entry.mal, find: (n) => episodes.find((e) => e.tmdbSeason === season && e.tmdbEpisode === n) }];
  });
}

function numberedTargets(episodes: readonly SeriesEpisode[]): MalTarget[] {
  const ids = [...new Set(episodes.map((e) => e.mal).filter((id): id is number => id !== undefined))];
  return ids.map((mal) => ({ mal, find: (n) => episodes.find((e) => e.mal === mal && e.malEpisode === n) }));
}

export async function seriesFillers(
  ctx: LtContext,
  svc: SeriesServices,
  tmdbId: string,
  language: string | undefined,
): Promise<FillersResult> {
  const structure = await seriesEpisodes(ctx, svc, tmdbId, language);
  let targets: MalTarget[];
  if (structure.numbering === 'mal') {
    targets = numberedTargets(structure.episodes);
  } else {
    const imdbId = imdbOf(structure.episodes);
    if (imdbId === undefined) return { fillers: [], degraded: false };
    try {
      targets = malTargets(await armEntries(ctx, imdbId), structure.episodes);
    } catch (err) {
      console.warn(`[lt][fillers] ARM indisponible (statut amont : ${err instanceof LtError ? err.code : 'inconnu'})`);
      return { fillers: [], degraded: true };
    }
  }
  const fillers: FillerEpisode[] = [];
  let degraded = false;
  for (const target of targets) {
    let marks: MalFillers;
    try {
      marks = await malFillers(ctx, target.mal);
    } catch (err) {
      console.warn(`[lt][fillers] Jikan indisponible (statut amont : ${err instanceof LtError ? err.code : 'inconnu'})`);
      degraded = true;
      continue;
    }
    for (const [kind, list] of [['recap', marks.recap], ['filler', marks.filler]] as const) {
      for (const n of list) {
        const hit = target.find(n);
        if (hit !== undefined) fillers.push({ season: hit.season, episode: hit.episode, kind });
      }
    }
  }
  fillers.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return { fillers, degraded };
}
