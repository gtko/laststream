import { runtimeEnv } from './platform/index.js';
import { LruCache, hashConfigKey } from './cache/lru.js';
import type { Config } from './config/schema.js';
import { getCinemetaTitle, getRuntimeSeconds, getSeasonEpisodeCounts } from './sources/cinemeta.js';
import { type FormatItem, type PlayableCopy, formatStreams } from './engine/format.js';
import { type CopyRef, type GroupedCandidate, groupCopies } from './engine/group.js';
import { filterCandidates, limitPerResolution } from './engine/filter.js';
import { enrichWithProbe } from './probe-step.js';
import type { probeMedia } from './media/probe.js';
import { rankCandidates } from './engine/score.js';
import { getContentMeta } from './engine/tmdb-meta.js';
import { type Candidate, type ContentMeta, type Ranked, infoHashOf, isDirect } from './engine/types.js';
import type { PackStore } from './play/packs.js';
import { parseRawStream } from './parse/index.js';
import { type ReleaseScope, scopeCovers } from './parse/scope.js';
import type { DeviceFetchEntry } from './sources/device-fetch.js';
import { COLLECT_BUDGET_MS, COLLECT_SOFT_MS, type CollectResult, collectStreams, mergeIndexerCopies, type SourceErrorEntry } from './sources/collect.js';
import type { TitleInfo } from './sources/indexers.js';
import { getTitleVariants, movieNotYetDigital, movieReleaseFits, nameMatchesTitles, releaseYearFits, type TitleVariants } from './sources/query-titles.js';
import { resolveInfoHashes } from './torrent/enrich.js';
import { scrubUrl, type TorrentCache } from './torrent/fetch-torrent.js';
import type { ContentRef, RawStream, SourceKind, StremioStream, StreamOrigin } from './types.js';
import type { AnimeMapper } from './anime/mapping.js';

const SOFT_TORRENT_BUDGET_MS = 1_200;
const RESOLVE_TOP_N = 12;
const TITLE_TIMEOUT_MS = 3_000;
const META_TIMEOUT_MS = 4_000;
const ANIME_TIMEOUT_MS = 1_500;

interface StageBudgets {
  sources: number;
  torrents: number;
  probe: number;
}
const STAGE_BUDGET_MS: StageBudgets = { sources: COLLECT_BUDGET_MS, torrents: 3_000, probe: 3_000 };

const RESULT_TTL_MS = 5 * 60 * 1_000;
const RESULT_CACHE_MAX = 200;

const EMPTY_COLLECT: CollectResult = { streams: [], errors: [] };
const NO_TITLES: TitleVariants = { titles: [] };
const sharedResultCache = new LruCache<PipelineResult>({ max: RESULT_CACHE_MAX, ttlMs: RESULT_TTL_MS });

export interface PipelineContext {
  playBaseUrl: string;
  configToken: string;
  secret: string;
  fetch?: typeof fetch;
  deliverTorrents?: boolean;
  torrentCache?: TorrentCache;
  packStore?: Pick<PackStore, 'learn' | 'findEpisode'> & { warm?: PackStore['warm'] };
  cache?: LruCache<PipelineResult> | false;
  probe?: typeof probeMedia;
  probeHosts?: ReadonlySet<string>;
  stageTimer?: (stage: string, ms: number) => void;
  budgetsMs?: Partial<StageBudgets>;
  animeMapper?: Pick<AnimeMapper, 'toAbsolute'>;
  softMs?: number;
  wait?: 'soft' | 'full';
  reuseFailed?: boolean;
}

export interface PipelineResult {
  streams: StremioStream[];
  errors: SourceErrorEntry[];
  partial?: boolean;
  pending?: string[];
  deviceFetch?: DeviceFetchEntry[];
  notYetDigital?: boolean;
  digitalDate?: string;
}

interface Computed {
  result: PipelineResult;
  settled?: Promise<void>;
}

export interface StreamsStatus {
  pending: string[];
  count: number;
}

type Grouped = GroupedCandidate;
type Scored = Ranked & { copies: CopyRef[] };

async function settle<T>(work: () => T | Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch {
    return fallback;
  }
}

function withCopies<T extends Candidate>(items: T[]): (T & { copies: CopyRef[] })[] {
  return items.map((item) => {
    const copies = 'copies' in item && Array.isArray(item.copies) ? (item.copies as CopyRef[]) : [];
    return { ...item, copies };
  });
}

type Rejection = 'titre' | 'annee' | 'portee';

function rejectionOf(candidate: Candidate, ref: ContentRef, titles: TitleVariants, absolute?: number): Rejection | undefined {
  const { season, episode } = ref;
  const { raw } = candidate;
  if (ref.type === 'movie') {
    if (raw.url !== undefined) return undefined;
    const name = raw.filename ?? raw.title;
    return name !== undefined && name.trim() !== '' && !movieReleaseFits(name, titles) ? 'annee' : undefined;
  }
  if (ref.type !== 'series' || season === undefined || episode === undefined) return undefined;
  if (raw.url !== undefined) return undefined;
  const hasText = [raw.filename, raw.title, raw.name, raw.description].some((text) => text !== undefined && text.trim() !== '');
  if (!hasText) return undefined;
  const release = raw.filename ?? raw.title;
  if (release !== undefined) {
    if (!nameMatchesTitles(release, [...titles.titles, ...(titles.aliases ?? [])])) return 'titre';
    if (!releaseYearFits(release, titles, ref.type)) return 'annee';
  }
  const scope = candidate.parsed.scope ?? {};
  if (raw.altEpisode !== undefined && (scope.absolute === raw.altEpisode || scope.episode === raw.altEpisode)) return undefined;
  const absoluteOnly = scope.absolute !== undefined && scope.episode === undefined && scope.pack === undefined;
  if (absoluteOnly && absolute === undefined) return undefined;
  return scopeCovers(scope, season, episode, absolute) ? undefined : 'portee';
}

const HOME_VIDEO_SOURCES: ReadonlySet<SourceKind> = new Set<SourceKind>(['REMUX', 'BluRay', 'WEB-DL', 'WEBRip']);

function hasHomeVideoRelease(candidates: readonly Candidate[]): boolean {
  return candidates.some((candidate) => HOME_VIDEO_SOURCES.has(candidate.parsed.source));
}

function debugStage(ref: ContentRef, stage: string, details: Record<string, number | string>): void {
  if (runtimeEnv().get('LASTADDON_DEBUG') !== '1') return;
  console.debug(`[pipeline ${ref.id}] ${stage} ${JSON.stringify(details)}`);
}

const DEFAULT_SEASON_EPISODES = 10;
const DEFAULT_COMPLETE_EPISODES = 50;

function packEpisodeCount(scope: ReleaseScope, counts: ReadonlyMap<number, number>): number {
  if (scope.pack === 'season') {
    return (scope.season === undefined ? undefined : counts.get(scope.season)) ?? DEFAULT_SEASON_EPISODES;
  }
  const seasons: number[] = [];
  if (scope.seasons !== undefined) {
    for (let season = scope.seasons.from; season <= scope.seasons.to && seasons.length < 60; season += 1) seasons.push(season);
  } else {
    seasons.push(...[...counts.keys()].filter((season) => season > 0));
  }
  if (seasons.length === 0) return DEFAULT_COMPLETE_EPISODES;
  return seasons.reduce((sum, season) => sum + (counts.get(season) ?? DEFAULT_SEASON_EPISODES), 0);
}

function withEpisodeSize(candidate: Candidate, ref: ContentRef, counts: ReadonlyMap<number, number>): Candidate {
  const { scope } = candidate.parsed;
  const size = candidate.parsed.sizeBytes ?? candidate.raw.sizeBytes;
  if (ref.type !== 'series' || scope?.pack === undefined || size === undefined || !(size > 0)) return candidate;
  const episodes = Math.max(1, packEpisodeCount(scope, counts));
  return { ...candidate, parsed: { ...candidate.parsed, sizeBytes: Math.floor(size / episodes), packSizeBytes: size } };
}

function absoluteOf(ref: ContentRef, mapper: PipelineContext['animeMapper']): Promise<number | undefined> {
  const { season, episode } = ref;
  if (mapper === undefined || ref.type !== 'series' || season === undefined || episode === undefined) {
    return Promise.resolve(undefined);
  }
  return within(
    settle(() => mapper.toAbsolute(ref.imdbId, season, episode), undefined),
    ANIME_TIMEOUT_MS,
    undefined,
  );
}

function withTitleFallback(variants: TitleVariants, fallback: TitleInfo | undefined): TitleVariants {
  if (fallback === undefined) return variants;
  const known = variants.titles.some((title) => title.toLowerCase() === fallback.title.toLowerCase());
  const titles = known ? variants.titles : [...variants.titles, fallback.title];
  const year = variants.year ?? fallback.year;
  return year === undefined ? { ...variants, titles } : { ...variants, titles, year };
}

function firstPassConfig(config: Config): Config {
  return {
    ...config,
    onlyCached: false,
    audio: { ...config.audio, verifiedLanguagesOnly: false },
    filters: { ...config.filters, directVerifiedOnly: false },
  };
}

function rankWithCopies(items: Candidate[], config: Config): Scored[] {
  return withCopies(rankCandidates(items, config));
}

const hashKey = (hash: string): string => `hash:${hash.toLowerCase()}`;
const urlKey = (url: string): string => `url:${url}`;

interface SourceInfo {
  indexers: string[];
  origins: StreamOrigin[];
  guid?: string;
  privateTorrent: boolean;
}

function originsOf(raw: RawStream): StreamOrigin[] {
  if (raw.origin !== undefined) {
    return [{ kind: 'addon', name: raw.origin.name, ...(raw.origin.logo === undefined ? {} : { logo: raw.origin.logo }) }];
  }
  return (raw.indexers ?? []).map((name) => ({ kind: 'indexer' as const, name }));
}

function addOrigins(into: StreamOrigin[], more: readonly StreamOrigin[]): void {
  for (const origin of more) {
    if (!into.some((known) => known.kind === origin.kind && known.name === origin.name)) into.push(origin);
  }
}

function indexSources(candidates: Candidate[]): Map<string, SourceInfo> {
  const index = new Map<string, SourceInfo>();
  for (const candidate of candidates) {
    const hash = infoHashOf(candidate);
    const keys = [hash === undefined ? undefined : hashKey(hash), isDirect(candidate) ? urlKey(candidate.raw.url ?? '') : undefined];
    for (const key of keys) {
      if (key === undefined) continue;
      const info = index.get(key) ?? { indexers: [], origins: [], privateTorrent: false };
      info.indexers.push(...(candidate.raw.indexers ?? []));
      addOrigins(info.origins, originsOf(candidate.raw));
      if (info.guid === undefined && candidate.raw.guid !== undefined) info.guid = candidate.raw.guid;
      if (candidate.raw.privateTorrent === true) info.privateTorrent = true;
      index.set(key, info);
    }
  }
  return index;
}

function playableCopyOf(copy: CopyRef, sources: Map<string, SourceInfo>): PlayableCopy | undefined {
  const out: PlayableCopy = {};
  if (copy.infoHash !== undefined) {
    const info = sources.get(hashKey(copy.infoHash));
    const guid = info?.guid !== undefined && scrubUrl(info.guid) === info.guid ? info.guid : undefined;
    if (info?.privateTorrent === true) {
      if (guid === undefined) return undefined;
      out.guid = guid;
      out.privateTorrent = true;
    }
    out.infoHash = copy.infoHash;
    if (copy.fileIdx !== undefined) out.fileIdx = copy.fileIdx;
    if (copy.filename !== undefined) out.filename = copy.filename;
    if (copy.size !== undefined) out.size = copy.size;
  }
  if (copy.cached !== undefined) out.cached = copy.cached;
  return out;
}

function isPrivateItem(item: Scored, sources: Map<string, SourceInfo>): boolean {
  if (item.raw.privateTorrent === true) return true;
  const hash = infoHashOf(item);
  return hash !== undefined && sources.get(hashKey(hash))?.privateTorrent === true;
}

function toFormatItem(item: Scored, sources: Map<string, SourceInfo>): FormatItem | undefined {
  const copies = item.copies.flatMap((copy) => {
    const playable = playableCopyOf(copy, sources);
    return playable === undefined ? [] : [playable];
  });
  if (copies.length === 0 && isPrivateItem(item, sources)) return undefined;
  const cachedFirst = [...copies].sort((a, b) => Number(b.cached === true) - Number(a.cached === true));
  const indexers = new Set<string>(item.raw.indexers ?? []);
  const origins: StreamOrigin[] = [];
  addOrigins(origins, originsOf(item.raw));
  for (const copy of item.copies) {
    const key = copy.infoHash !== undefined ? hashKey(copy.infoHash) : copy.url !== undefined ? urlKey(copy.url) : undefined;
    for (const name of key === undefined ? [] : (sources.get(key)?.indexers ?? [])) indexers.add(name);
    addOrigins(origins, key === undefined ? [] : (sources.get(key)?.origins ?? []));
  }
  return { ...item, copies: cachedFirst, indexers: [...indexers], origins };
}

function applyLearnedFiles(items: Scored[], ref: ContentRef, store: PipelineContext['packStore']): Scored[] {
  const { season, episode } = ref;
  if (store === undefined || ref.type !== 'series' || season === undefined || episode === undefined) return items;
  const basename = (name: string): string => name.split(/[\\/]/).pop() ?? name;
  return items.map((item) => {
    const copies = item.copies.map((copy) => {
      const file = copy.infoHash === undefined ? undefined : store.findEpisode(copy.infoHash, season, episode);
      if (file === undefined) return copy;
      return { ...copy, fileIdx: file.idx, filename: basename(file.name), size: file.size };
    });
    const hash = infoHashOf(item);
    const file = hash === undefined ? undefined : store.findEpisode(hash, season, episode);
    if (file === undefined) return { ...item, copies };
    return {
      ...item,
      copies,
      raw: { ...item.raw, fileIdx: file.idx, filename: basename(file.name), sizeBytes: file.size },
      parsed: { ...item.parsed, fileIdx: file.idx, sizeBytes: file.size },
    };
  });
}

function withoutLanguageFallback(item: Scored): Scored {
  return { ...item, languageFallback: undefined };
}

function resultCacheKey(config: Config, ref: ContentRef, ctx: PipelineContext): string {
  const id = [ref.type, ref.id, ref.season ?? '', ref.episode ?? '', ctx.playBaseUrl, ctx.configToken, ctx.secret, ctx.deliverTorrents === true ? 'torrents' : ''].join('|');
  return hashConfigKey(config, id);
}

function effectiveConfig(config: Config): Config {
  return { ...config, sources: config.sources.filter((source) => source.type === 'upstream'), onlyCached: false };
}

const inflight = new Map<string, Promise<PipelineResult>>();
const refreshing = new Map<string, Promise<PipelineResult>>();
const EMPTY_RESULT_TTL_MS = 60 * 1_000;

function storeResult(cache: LruCache<PipelineResult>, key: string, result: PipelineResult): void {
  cache.set(key, result, result.streams.length === 0 ? EMPTY_RESULT_TTL_MS : undefined);
}

function refreshInBackground(
  key: string,
  cache: LruCache<PipelineResult>,
  config: Config,
  ref: ContentRef,
  ctx: PipelineContext,
  settled: Promise<void>,
  partial: PipelineResult,
): void {
  const work = (async (): Promise<PipelineResult> => {
    await settled;
    const { result } = await computeStreams(config, ref, { ...ctx, wait: 'full', reuseFailed: true });
    if (result.errors.length === 0) storeResult(cache, key, result);
    else cache.delete(key);
    return result;
  })().catch(() => {
    cache.delete(key);
    return partial;
  });
  refreshing.set(key, work);
  void work.finally(() => {
    if (refreshing.get(key) === work) refreshing.delete(key);
  });
}

export async function getStreams(config: Config, ref: ContentRef, ctx: PipelineContext): Promise<PipelineResult> {
  const effective: Config = effectiveConfig(config);
  const cache = ctx.cache === false ? undefined : (ctx.cache ?? sharedResultCache);
  const key = cache === undefined ? undefined : resultCacheKey(effective, ref, ctx);
  if (cache === undefined || key === undefined) return (await computeStreams(effective, ref, ctx)).result;

  const waitFull = async (result: PipelineResult): Promise<PipelineResult> =>
    result.partial === true && ctx.wait === 'full' ? ((await refreshing.get(key)) ?? result) : result;
  const hit = cache.get(key);
  if (hit !== undefined) return waitFull(hit);
  const running = inflight.get(key);
  if (running !== undefined) return waitFull(await running);

  const work = (async (): Promise<PipelineResult> => {
    const { result, settled } = await computeStreams(effective, ref, ctx);
    if (settled !== undefined && (result.partial === true || result.errors.length === 0)) {
      storeResult(cache, key, result);
      refreshInBackground(key, cache, effective, ref, ctx, settled, result);
    } else if (result.errors.length === 0) {
      storeResult(cache, key, result);
    }
    return result;
  })();
  inflight.set(key, work);
  try {
    return await waitFull(await work);
  } finally {
    if (inflight.get(key) === work) inflight.delete(key);
  }
}

export async function getStreamsStatus(config: Config, ref: ContentRef, ctx: PipelineContext): Promise<StreamsStatus> {
  const effective: Config = effectiveConfig(config);
  const cache = ctx.cache === false ? undefined : (ctx.cache ?? sharedResultCache);
  if (cache === undefined) return { pending: [], count: 0 };
  const key = resultCacheKey(effective, ref, ctx);
  const hit = cache.get(key);
  if (hit !== undefined) return { pending: hit.partial === true ? (hit.pending ?? []) : [], count: hit.streams.length };
  return { pending: inflight.has(key) ? ['search'] : [], count: 0 };
}

function stageClock(timer: PipelineContext['stageTimer']): (stage: string) => void {
  let last = Date.now();
  return (stage) => {
    const now = Date.now();
    timer?.(stage, now - last);
    if (runtimeEnv().get('LASTADDON_DEBUG') === '1') console.debug(`[pipeline] étape ${stage} ${now - last} ms`);
    last = now;
  };
}

function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

async function computeStreams(config: Config, ref: ContentRef, ctx: PipelineContext): Promise<Computed> {
  const fetchFn = ctx.fetch;
  const tmdbToken = config.services.tmdbToken;
  const budget: StageBudgets = { ...STAGE_BUDGET_MS, ...ctx.budgetsMs };
  const lap = stageClock(ctx.stageTimer);
  const [tmdbTitles, cinemetaTitle, absolute] = await Promise.all([
    settle(() => getTitleVariants(ref, { tmdbToken, fetch: fetchFn, timeoutMs: TITLE_TIMEOUT_MS }), NO_TITLES),
    settle(() => getCinemetaTitle(ref, { fetch: fetchFn, timeoutMs: TITLE_TIMEOUT_MS }), undefined),
    absoluteOf(ref, ctx.animeMapper),
  ]);
  const titles = withTitleFallback(tmdbTitles, cinemetaTitle);
  lap('a.titres');
  const collecting = settle(
    () =>
      collectStreams(config, ref, {
        fetch: fetchFn,
        budgetMs: budget.sources,
        softMs: ctx.wait === 'full' ? undefined : (ctx.softMs ?? COLLECT_SOFT_MS),
        reuseFailed: ctx.reuseFailed,
      }),
    EMPTY_COLLECT,
  );
  const metaLoading = Promise.all([
    settle(() => getRuntimeSeconds(ref, { fetch: fetchFn }), undefined),
    settle(() => getContentMeta(ref, { tmdbToken, fetch: fetchFn, timeoutMs: META_TIMEOUT_MS }), {} as ContentMeta),
    settle(() => getSeasonEpisodeCounts(ref, { fetch: fetchFn }), new Map<number, number>()),
  ]);
  const collected = await collecting;
  lap('b.sources');
  const [runtime, contentMeta, seasonCounts] = await metaLoading;
  const meta: ContentMeta = { ...contentMeta };
  if (meta.runtimeSeconds === undefined && runtime !== undefined) meta.runtimeSeconds = runtime;

  const read = await settle(
    () =>
      resolveInfoHashes(collected.streams, {
        fetch: fetchFn,
        topN: RESOLVE_TOP_N,
        cache: ctx.torrentCache,
        budgetMs: ctx.wait === 'full' ? budget.torrents : Math.min(budget.torrents, SOFT_TORRENT_BUDGET_MS),
      }),
    collected.streams,
  );
  const unresolved = ctx.wait === 'full' ? 0 : read.filter((raw) => raw.infoHash === undefined && raw.downloadUrl !== undefined).length;
  lap('c.torrents');
  const streams = mergeIndexerCopies(read);
  if (ctx.packStore !== undefined) {
    for (const raw of streams) {
      if (raw.infoHash !== undefined && raw.packFiles !== undefined && raw.packFiles.length > 0) {
        ctx.packStore.learn(raw.infoHash, raw.packFiles);
      }
    }
  }

  const parsedAll: Candidate[] = streams.map((raw) => withEpisodeSize({ raw, parsed: parseRawStream(raw) }, ref, seasonCounts));
  const rejections = parsedAll.map((candidate) => rejectionOf(candidate, ref, titles, absolute));
  const candidates: Candidate[] = parsedAll.filter((_candidate, index) => rejections[index] === undefined);
  debugStage(ref, 'c.parse', {
    collected: collected.streams.length,
    withHash: read.length,
    parsed: parsedAll.length,
    rejetTitre: rejections.filter((r) => r === 'titre').length,
    rejetAnnee: rejections.filter((r) => r === 'annee').length,
    rejetPortee: rejections.filter((r) => r === 'portee').length,
    gardes: candidates.length,
    titres: titles.titles.join(' | '),
  });
  if (runtimeEnv().get('LASTADDON_DEBUG_NAMES') === '1') {
    parsedAll.forEach((candidate, index) => {
      console.debug(`[pipeline ${ref.id}] ${rejections[index] ?? 'garde'} ${JSON.stringify(candidate.parsed.scope ?? {})} ${candidate.raw.title ?? ''} ${candidate.raw.sizeBytes ?? ''}`);
    });
  }
  const sources = indexSources(candidates);
  const pool = candidates;
  const firstPass = await settle(() => filterCandidates(pool, firstPassConfig(config), meta, Date.now()), []);
  const groups: Grouped[] = await settle(() => groupCopies(firstPass), []);
  lap('d.filtre1');
  debugStage(ref, 'd.filtre1', { entree: pool.length, apresFiltres: firstPass.length, apresGroupement: groups.length });

  const ranked = limitPerResolution(rankWithCopies(groups, config), config);
  const probed = withCopies(
    await settle(
      () =>
        enrichWithProbe(ranked, {
          topN: config.audio.probeTopN,
          fetch: fetchFn,
          probe: ctx.probe,
          probeHosts: ctx.probeHosts,
          budgetMs: budget.probe,
        }),
      ranked,
    ),
  );
  lap('g.sonde');
  const unflagged = probed.map(withoutLanguageFallback);
  const verified = withCopies(await settle(() => filterCandidates(unflagged, config, meta, Date.now()), unflagged));
  const finalRanked = limitPerResolution(rankWithCopies(verified, config), config);
  lap('h.filtre2');
  debugStage(ref, 'h.final', { sonde: probed.length, apresFiltre2: verified.length, final: finalRanked.length });

  await ctx.packStore?.warm?.(finalRanked.flatMap((item) => [...item.copies.flatMap((copy) => (copy.infoHash === undefined ? [] : [copy.infoHash])), ...(infoHashOf(item) === undefined ? [] : [infoHashOf(item) as string])]));
  const learned = applyLearnedFiles(finalRanked, ref, ctx.packStore);
  const items = learned.flatMap((item) => {
    const formatItem = toFormatItem(item, sources);
    return formatItem === undefined ? [] : [formatItem];
  });
  const formatted = formatStreams(items, {
    playBaseUrl: ctx.playBaseUrl,
    configToken: ctx.configToken,
    secret: ctx.secret,
    template: config.display.template,
    runtimeSeconds: meta.runtimeSeconds,
    certificationFr: typeof meta.certificationFr === 'number' ? meta.certificationFr : undefined,
    releaseDate: meta.releaseDate,
    maxResults: config.maxResults,
    hasDebrid: config.debrid !== undefined && ctx.deliverTorrents === true,
    clientDebrid: ctx.deliverTorrents === true,
    season: ref.season,
    episode: ref.episode,
  });
  lap('i.format');
  const result: PipelineResult = { streams: formatted, errors: collected.errors };
  if (collected.deviceFetch !== undefined) result.deviceFetch = collected.deviceFetch;
  if (ref.type === 'movie' && movieNotYetDigital(titles) && !hasHomeVideoRelease(candidates)) {
    result.notYetDigital = true;
    if (titles.digitalDate !== undefined) result.digitalDate = titles.digitalDate;
  }
  const pending = collected.pending ?? [];
  if (pending.length > 0) {
    result.partial = true;
    result.pending = pending;
    for (const stream of result.streams) stream.laststream = { ...stream.laststream, partial: true };
  }
  debugStage(ref, 'i.format', { streams: formatted.length, pending: pending.join(',') });
  const settled = collected.settled ?? (unresolved > 0 ? Promise.resolve() : undefined);
  return { result, settled };
}
