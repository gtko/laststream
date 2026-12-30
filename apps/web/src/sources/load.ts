import { getLangPrefs, LANG_VO, type EffectiveLangPrefs, type LangPrefs } from '../data/langPrefs';
import { NoImdbError, resolveImdbId } from '../data/imdbResolve';
import { getBandwidthSetting } from '../data/prefs';
import { episodeIds } from '../data/series';
import { fetchStreamsResult, fetchStreamStatus, planBandwidth, readStoredBandwidth, sortStreams } from '../data/sources';
import type { DeviceTarget } from '../data/sources';
import type { Lang, Stream } from '../data/stream';
import { deviceAddonName, fetchDeviceStreams, mergeDeviceStreams } from './deviceFetch';
import { browserCaps, deviceHardwareCaps, inShell } from '../player/caps';
import { externalSourceRule } from '../player/external';
import { avUsable } from '../player/avSupport';
import { serverLikelyUp } from '../player/server';
import { rangeDenied } from './hostRange';
import { webCompatOf, type WebCompatContext } from './webCompat';
import { applyVerdicts, playableStreams, toSourceViews, withWebPlayback, type SourceView } from './info';
import { CHECK_TOP_N, debrid } from './debridClient';
import { recommend, type Recommendation } from './rank';
import { currentCapHeight } from './resolutionCap';
import type { Stream as MediaStream } from '../data/stream';

function mediaServerStreams(req: SourceRequest, imdb?: string): Promise<MediaStream[]> {
  try {
    if (!globalThis.localStorage?.getItem('ls.mediaServers.v1')?.includes('"enabled":true')) return Promise.resolve([]);
  } catch { return Promise.resolve([]); }
  return import('../mediaServers/streams').then((m) => m.mediaServerStreams(req, imdb)).catch(() => []);
}

export interface SourceRequest {
  type: 'movie' | 'tv';
  id: string;
  name: string;
  season?: number | null;
  episode?: number | null;
  key: string;
  imdb?: string;
  streamId?: string | null;
}

export interface LoadedSources {
  imdb: string;
  views: SourceView[];
  pending: string[];
  notice?: string;
  deviceVersion?: number;
  notYetDigital?: boolean;
  digitalDate?: string;
  serverCount?: number;
  serverPending?: string[];
}

const CACHE_MS = 90_000;
const inflight = new Map<string, { at: number; promise: Promise<LoadedSources> }>();
const PARTIAL_CACHE_MS = 8_000;
const EMPTY_CACHE_MS = 60_000;

function shortenCache(key: string, promise: Promise<LoadedSources>, now: number): void {
  promise.then((r) => {
    if (inflight.get(key)?.promise !== promise) return;
    if (r.pending.length === 0 && r.views.length === 0 && r.deviceVersion !== undefined) {
      inflight.delete(key);
      return;
    }
    const ttl = r.pending.length ? PARTIAL_CACHE_MS : r.views.length === 0 ? EMPTY_CACHE_MS : undefined;
    if (ttl !== undefined) inflight.set(key, { at: now - (CACHE_MS - ttl), promise });
  }).catch(() => { if (inflight.get(key)?.promise === promise) inflight.delete(key); });
}

export const requestKey = (req: Pick<SourceRequest, 'type' | 'id' | 'season' | 'episode'>): string =>
  [req.type, req.id, req.season ?? '', req.episode ?? ''].join(':');

export const CACHE_CHECK_WAIT_MS = 5_000;

export async function annotateClientViews(views: SourceView[], opts: { onlyCached?: boolean; waitMs?: number } = {}): Promise<SourceView[]> {
  const clients = views.filter((v) => v.client);
  if (!clients.length) return views;
  const manager = debrid();
  const hashes = clients.slice(0, CHECK_TOP_N).map((v) => v.stream.infoHash ?? '');
  const work = manager.checkCache(hashes).catch(() => null);
  const verdicts = (await Promise.race([work, new Promise<null>((r) => setTimeout(() => r(null), opts.waitMs ?? CACHE_CHECK_WAIT_MS))])) ?? (await manager.cachedVerdicts(hashes));
  const all = await manager.cachedVerdicts(clients.map((v) => v.stream.infoHash ?? ''));
  for (const [k, v] of verdicts) all.set(k, v);
  const annotated = applyVerdicts(views, all);
  return opts.onlyCached ? annotated.filter((v) => !v.client || all.get((v.stream.infoHash ?? '').toLowerCase())?.cached !== false) : annotated;
}

interface DeviceState {
  at: number;
  streams: Stream[];
  pending: string[];
  version: number;
}
const deviceStates = new Map<string, DeviceState>();

function startDeviceFetch(key: string, targets: readonly DeviceTarget[], now = Date.now(), retry = false): DeviceState | null {
  const known = deviceStates.get(key);
  const finishedEmpty = known !== undefined && known.pending.length === 0 && known.streams.length === 0;
  if (known && now - known.at < CACHE_MS && !(retry && finishedEmpty)) return known;
  if (!targets.length) return null;
  const state: DeviceState = { at: now, streams: [], pending: targets.map(deviceAddonName), version: 0 };
  deviceStates.set(key, state);
  void fetchDeviceStreams(targets, {
    onAddon: (target, streams) => {
      state.streams = mergeDeviceStreams(state.streams, streams);
      const i = state.pending.indexOf(deviceAddonName(target));
      if (i >= 0) state.pending.splice(i, 1);
      state.version += 1;
    },
  });
  return state;
}

export function viewFromStream(stream: Stream): SourceView {
  const [view] = withWebPlayback(toSourceViews([stream]), inShell() ? null : browserCaps(), { appAudio: false });
  if (!view) throw new Error('source_view');
  return view;
}

function ownOnly(own: readonly Stream[], imdb: string): LoadedSources {
  return { imdb, views: withWebPlayback(toSourceViews(sortStreams([...own])), inShell() ? null : browserCaps(), { appAudio: false }), pending: [] };
}

export const pendingSources = (req: Pick<SourceRequest, 'type' | 'id' | 'season' | 'episode'>): Promise<LoadedSources> | null => inflight.get(requestKey(req))?.promise ?? null;

async function fetchSources(req: SourceRequest, retry: boolean): Promise<LoadedSources> {
  let imdb = req.imdb;
  if (!imdb) {
    const found = await resolveImdbId(req.type, req.id);
    if (!found.imdb) {
      const own = await mediaServerStreams(req);
      if (own.length) return ownOnly(own, '');
      if (found.failed) throw new Error('imdb-lookup-failed');
      throw new NoImdbError(found.tried);
    }
    imdb = found.imdb;
  }
  const ownWork = mediaServerStreams(req, imdb);
  const clientOk = debrid().hasAny();
  const ids = req.type === 'tv' ? await episodeIds(req, imdb) : null;
  let res: Awaited<ReturnType<typeof fetchStreamsResult>>;
  try {
    res = await fetchStreamsResult(req.type, imdb, req.season, req.episode, { torrents: clientOk, streamId: ids?.streamId ?? req.streamId, altIds: ids?.altIds });
  } catch (err) {
    const own = await ownWork;
    if (own.length) return ownOnly(own, imdb);
    throw err;
  }
  const own = await ownWork;
  const yet = res.notYetDigital === true && own.length === 0;
  const skipAddons = res.notYetDigital === true;
  const device = skipAddons ? undefined : startDeviceFetch(requestKey(req), res.deviceFetch ?? [], Date.now(), retry);
  const addons = device ? mergeDeviceStreams(res.streams, device.streams) : res.streams;
  const all = skipAddons ? [...own] : mergeDeviceStreams(own, addons);
  const streams = yet ? [] : sortStreams(playableStreams(all, clientOk));
  let views = withWebPlayback(toSourceViews(streams), inShell() ? null : browserCaps(), { appAudio: false });
  const pending = [...res.pending, ...(device?.pending ?? [])];
  if (req.type === 'tv') void import('../data/dubAvail').then((m) => m.noteRequest(req, all, clientOk && !pending.length)).catch(() => undefined);
  if (clientOk) views = await annotateClientViews(views, { onlyCached: res.onlyCached });
  return {
    imdb, views,
    pending,
    notice: res.notice,
    ...(yet ? { notYetDigital: true, ...(res.digitalDate !== undefined ? { digitalDate: res.digitalDate } : {}) } : {}),
    ...(device ? { deviceVersion: device.version, serverCount: res.streams.length, serverPending: res.pending } : {}),
  };
}

export function loadSources(req: SourceRequest, now = Date.now()): Promise<LoadedSources> {
  const key = requestKey(req);
  const hit = inflight.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.promise;
  const promise = fetchSources(req, true);
  inflight.set(key, { at: now, promise });
  shortenCache(key, promise, now);
  return promise;
}

let preloading: string | null = null;

export function preloadSources(req: SourceRequest, now = Date.now()): boolean {
  if (preloading !== null) return false;
  const key = requestKey(req);
  const hit = inflight.get(key);
  if (hit && now - hit.at < CACHE_MS) return false;
  preloading = key;
  void loadSources(req, now).catch(() => undefined).finally(() => { if (preloading === key) preloading = null; });
  return true;
}

export function clearSourceCache(): void { inflight.clear(); deviceStates.clear(); }

export async function refreshSources(req: SourceRequest): Promise<LoadedSources> {
  const now = Date.now();
  const promise = fetchSources(req, false);
  inflight.set(requestKey(req), { at: now, promise });
  shortenCache(requestKey(req), promise, now);
  return promise;
}

export function statusChanged(known: { count: number; pending: readonly string[] }, status: { count: number; pending: readonly string[] }): boolean {
  return status.count !== known.count || status.pending.length !== known.pending.length;
}

export const POLL_EVERY_MS = 600;
export const POLL_MAX_MS = 20_000;
export const LAUNCH_GRACE_MS = 2_500;
export const LAUNCH_MAX_MS = 8_000;
export const LANG_FALLBACK_WAIT_MS = 12_000;

export async function pollSources(req: SourceRequest, current: LoadedSources): Promise<LoadedSources> {
  if (!current.pending.length) return current;
  const refresh = async (): Promise<LoadedSources> => {
    try {
      return await refreshSources({ ...req, imdb: current.imdb });
    } catch {
      return current;
    }
  };
  const device = deviceStates.get(requestKey(req));
  if (device && device.version !== (current.deviceVersion ?? 0)) return refresh();
  const serverPending = current.serverPending ?? current.pending;
  if (!serverPending.length) return current;
  const ids = req.type === 'tv' ? await episodeIds(req, current.imdb) : null;
  const status = await fetchStreamStatus(req.type, current.imdb, req.season, req.episode, { torrents: debrid().hasAny(), streamId: ids?.streamId ?? req.streamId, altIds: ids?.altIds });
  if (!status) return device?.pending.length ? current : { ...current, pending: [] };
  if (statusChanged({ count: current.serverCount ?? current.views.length, pending: serverPending }, status)) return refresh();
  return current;
}

export function watchSources(req: SourceRequest, start: LoadedSources, onUpdate: (next: LoadedSources, added: number) => void, opts: { every?: number; maxMs?: number; onEnd?: (last: LoadedSources) => void } = {}): () => void {
  let stopped = false;
  let current = start;
  const t0 = Date.now();
  const every = opts.every ?? POLL_EVERY_MS;
  const maxMs = opts.maxMs ?? POLL_MAX_MS;
  const step = async (): Promise<void> => {
    if (stopped) return;
    if (!current.pending.length || Date.now() - t0 >= maxMs) {
      stopped = true;
      opts.onEnd?.(current);
      return;
    }
    const next = await pollSources(req, current);
    if (stopped) return;
    if (next !== current) {
      const added = next.views.length - current.views.length;
      current = next;
      onUpdate(next, Math.max(0, added));
    }
    setTimeout(() => { void step(); }, every);
  };
  setTimeout(() => { void step(); }, every);
  return () => { stopped = true; };
}

function until<T>(work: Promise<T>, at: number): Promise<T | null> {
  return Promise.race([work, new Promise<null>((r) => setTimeout(() => r(null), Math.max(0, at - Date.now())))]);
}

export interface LaunchOptions {
  request: SourceRequest;
  since?: number;
  readable: (views: readonly SourceView[]) => boolean;
  recommend: (views: readonly SourceView[]) => Recommendation | null;
  good: (rec: Recommendation | null) => boolean;
  stop?: () => boolean;
  onUpdate?: (next: LoadedSources) => void;
  onWait?: (cur: LoadedSources, rec: Recommendation | null) => void;
  fallbackWaitMs?: number;
}

export interface LaunchChoice {
  loaded: LoadedSources;
  rec: Recommendation | null;
}

export async function awaitLaunchable(start: LoadedSources, opts: LaunchOptions): Promise<LaunchChoice> {
  const t0 = opts.since ?? Date.now();
  let cur = start;
  let rec = opts.recommend(cur.views);
  let readableAt = 0;
  while (!opts.stop?.() && cur.pending.length && !opts.good(rec)) {
    const now = Date.now();
    if (!readableAt && opts.readable(cur.views)) readableAt = now;
    const usual = readableAt ? Math.min(readableAt + LAUNCH_GRACE_MS, t0 + LAUNCH_MAX_MS) : t0 + POLL_MAX_MS;
    const deadline = rec?.languageFallback ? Math.max(usual, t0 + (opts.fallbackWaitMs ?? LANG_FALLBACK_WAIT_MS)) : usual;
    if (now >= deadline) break;
    opts.onWait?.(cur, rec);
    await new Promise((r) => setTimeout(r, Math.min(POLL_EVERY_MS, deadline - now)));
    if (opts.stop?.()) break;
    const next = await until(pollSources(opts.request, cur).catch(() => cur), deadline);
    if (next && next !== cur) {
      cur = next;
      rec = opts.recommend(cur.views);
      opts.onUpdate?.(cur);
    }
  }
  return { loaded: cur, rec };
}

const SUPPORTED: readonly Lang[] = ['fr', 'en', 'es', 'de', 'it'];

export function sourceLangFor(lp: LangPrefs | EffectiveLangPrefs, originalLang?: string): Lang {
  const learning = lp.learn && lp.learnLang !== lp.audio;
  const remembered = 'sourceAudio' in lp ? lp.sourceAudio : undefined;
  const want = learning ? lp.learnLang : remembered || lp.audio;
  if (want === LANG_VO) return 'original';
  if (remembered && remembered === originalLang?.trim().toLowerCase()) return 'original';
  if (SUPPORTED.includes(want as Lang)) return want as Lang;
  if (!learning) return 'original';
  return originalLang?.trim().toLowerCase() === want ? 'original' : 'multi';
}

export function audioLangsFor(lp: LangPrefs, remembered?: string, originalLang?: string): string[] {
  const learning = lp.learn && lp.learnLang !== lp.audio;
  return [remembered, learning ? lp.learnLang : sourceLangFor(lp, originalLang)].filter((l): l is string => !!l);
}

function alsoAccepted(lp: LangPrefs): readonly Lang[] {
  return lp.learn ? ['original', 'multi'] : [];
}

export function webCompatContext(): WebCompatContext {
  const web = !inShell();
  return { web, serverUp: serverLikelyUp(), rangeDenied, external: web ? externalSourceRule() : null, av: web && avUsable() };
}

export function recommendFor(views: readonly SourceView[], bwKbps: number | null, originalLang?: string, maxHeight?: number | null, lp: LangPrefs = getLangPrefs()): Recommendation | null {
  const checked = views.map((v) => (v.appAudio === 'app' && rangeDenied(v.stream?.url) ? { ...v, appAudio: 'unsupported' as const } : v));
  const web = !inShell();
  const ctx = webCompatContext();
  const eligible = web ? checked.filter((v) => webCompatOf(v, ctx).level === 'ok') : checked;
  return recommend(eligible, bwKbps, sourceLangFor(lp, originalLang), {
    preferDirect: web,
    preferAac: web && browserCaps().dolbyNative !== true,
    alsoAccept: alsoAccepted(lp),
    maxHeight: maxHeight === undefined ? currentCapHeight() : maxHeight,
    hwCaps: web ? null : deviceHardwareCaps(),
  });
}

export function knownBandwidthKbps(): number | null {
  const plan = planBandwidth(getBandwidthSetting(), readStoredBandwidth(), Date.now());
  return plan.kind === 'measure' ? null : plan.kbps;
}
