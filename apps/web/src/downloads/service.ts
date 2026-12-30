import { Capacitor } from '@capacitor/core';
import { matchesLanguage, QUALITY_GROUP_ORDER, type QualityGroupKey } from '../data/sources';
import type { Lang } from '../data/stream';
import { sourceKeyOf, type SourceView } from '../sources/info';
import { loadSources, watchSources, type LoadedSources, type SourceRequest } from '../sources/load';
import { currentCapHeight, overCap } from '../sources/resolutionCap';
import { isShellEnvironment } from '../player/shell';
import { createAndroidDownloads } from './android';
import { createDownloadIndex } from './index';
import { DownloadManager, type TransferFn } from './manager';
import { bindDownloadLimit, clearPurgePending, getDownloadSettings, getWebDestination, isCellular, isPurgePending, setDownloadSettings } from './settings';
import { isAddonLinkUrl } from './linkHosts';
import { createStreamResolver, findMatch, nativeLinkPolicy, isDownloadable, langsOfView, streamToSource, type LinkPolicy } from './streamResolver';
import { DownloadError, downloadId, type DownloadIndex, type DownloadItem, type DownloadRef, type DownloadSource, type DownloadStore, type ResolvedFile, type SpaceInfo } from './types';
import { createDownloadHttp } from './httpSelect';
import { reportDownloadEvent } from './report';
import { createShellDownloadStore } from './shellStore';
import { createWebDownloadStore, type WebDownloadStore } from './webStore';
import { t as tr } from '../i18n';
import { unlockFeature } from '../data/features';

export type Availability = { ok: true } | { ok: false; reason: string };

export interface DownloadTarget {
  key: string;
  type: 'movie' | 'tv';
  id: string;
  name: string;
  season?: number;
  episode?: number;
}

type PlatformKind = 'android' | 'shell' | 'web';

let registered: { store: DownloadStore; transfer?: TransferFn } | null = null;
let manager: DownloadManager | null = null;
let starting: Promise<DownloadManager | null> | null = null;
let index: DownloadIndex | null = null;
let webStore: WebDownloadStore | null = null;
let unsubscribe: (() => void) | null = null;
let cache: readonly DownloadItem[] = [];
const listeners = new Set<(items: readonly DownloadItem[]) => void>();

function platformKind(): PlatformKind {
  try {
    if (Capacitor.getPlatform() === 'android') return 'android';
  } catch {
  }
  return isShellEnvironment() ? 'shell' : 'web';
}

function webStorageAvailable(): boolean {
  try {
    if (typeof indexedDB !== 'undefined' && indexedDB) return true;
    const storage = (navigator as unknown as { storage?: { getDirectory?: unknown } }).storage;
    return typeof storage?.getDirectory === 'function';
  } catch {
    return false;
  }
}

export function platformAvailability(): Availability {
  const kind = platformKind();
  if (kind === 'android' || registered) return { ok: true };
  if (kind === 'shell') return { ok: true };
  return webStorageAvailable()
    ? { ok: true }
    : { ok: false, reason: tr('Ton navigateur ne peut pas conserver les téléchargements hors ligne.') };
}

export function downloadDestination(): 'device' | 'app' {
  return !registered && platformKind() === 'web' && getWebDestination() === 'device' ? 'device' : 'app';
}

export function registerDownloadPlatform(p: { store: DownloadStore; transfer?: TransferFn }): void {
  registered = p;
}

function usesNativeTransfer(): boolean {
  return registered ? registered.transfer !== undefined : platformKind() === 'android';
}

function linkPolicy(): LinkPolicy {
  return usesNativeTransfer() ? nativeLinkPolicy : isAddonLinkUrl;
}

let ownerGate: Promise<void> | null = null;
let ownerEpoch = 0;

function publish(items: readonly DownloadItem[]): void {
  cache = ownerGate || isPurgePending() ? [] : items;
  for (const fn of [...listeners]) {
    try {
      fn(cache);
    } catch {
    }
  }
}

async function wipeStored(idx: DownloadIndex, store: DownloadStore): Promise<boolean> {
  let rows: DownloadItem[];
  try {
    rows = await idx.all();
  } catch {
    return false;
  }
  let emptied = true;
  for (const row of rows) {
    try {
      await store.remove(row.id);
    } catch {
    }
    try {
      await idx.delete(row.id);
    } catch {
      emptied = false;
    }
  }
  return emptied;
}

async function build(purge: boolean): Promise<DownloadManager | null> {
  let store: DownloadStore;
  let transfer: TransferFn | undefined;
  if (registered) {
    store = registered.store;
    transfer = registered.transfer;
  } else if (platformKind() === 'android') {
    ({ store, transfer } = createAndroidDownloads());
  } else if (platformKind() === 'shell') {
    store = createShellDownloadStore();
  } else if (platformKind() === 'web') {
    webStore = createWebDownloadStore();
    store = webStore;
  } else {
    return null;
  }
  const idx = createDownloadIndex();
  index = idx;
  if (purge || isPurgePending()) {
    if (!(await wipeStored(idx, store))) throw new Error(tr('purge incomplète'));
    clearPurgePending();
  }
  const created = new DownloadManager({
    resolver: createStreamResolver({ linkPolicy: linkPolicy() }),
    http: createDownloadHttp(transfer === undefined ? platformKind() : 'web'),
    store,
    index: idx,
    transfer,
    limitBytes: getDownloadSettings().limitBytes,
    onLog: (event, data) => reportDownloadEvent(platformKind(), event, data),
  });
  unsubscribe = created.subscribe(publish);
  bindDownloadLimit((bytes) => created.setLimit(bytes));
  await created.init();
  return created;
}

function startManager(purge: boolean): Promise<DownloadManager | null> {
  if (manager) return Promise.resolve(manager);
  if (!platformAvailability().ok) return Promise.resolve(null);
  starting ??= build(purge)
    .then((created) => {
      manager = created;
      return created;
    })
    .catch(() => null)
    .finally(() => {
      starting = null;
    });
  return starting;
}

export function getDownloads(): Promise<DownloadManager | null> {
  if (!ownerGate && isPurgePending()) void purgeForOwnerChange();
  return ownerGate ? ownerGate.then(() => startManager(false)) : startManager(false);
}

export function downloadIdFor(t: DownloadTarget): string {
  return downloadId(t.key, t.season, t.episode);
}

const requestOf = (t: DownloadTarget): SourceRequest => ({
  type: t.type,
  id: t.id,
  name: t.name,
  key: t.key,
  season: t.season ?? null,
  episode: t.episode ?? null,
});

const VIEWS_TTL_MS = 10 * 60 * 1000;
const loadedViews = new Map<string, { at: number; views: readonly SourceView[] }>();

async function downloadableViews(t: DownloadTarget, reuse = false): Promise<readonly SourceView[]> {
  const id = downloadIdFor(t);
  const kept = loadedViews.get(id);
  if (reuse && kept && Date.now() - kept.at < VIEWS_TTL_MS) return kept.views;
  try {
    const loaded = await loadSources(requestOf(t));
    return remember(id, downloadable(loaded.views));
  } catch (err) {
    throw new DownloadError('network', true, err);
  }
}

function downloadable(views: readonly SourceView[]): SourceView[] {
  const policy = linkPolicy();
  const seen = new Set<string>();
  return views.filter((v) => {
    if (!isDownloadable(v, policy)) return false;
    const key = sourceKeyOf(v);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function remember(id: string, views: SourceView[]): SourceView[] {
  loadedViews.set(id, { at: Date.now(), views });
  return views;
}

function mergeByKey(kept: readonly SourceView[], incoming: readonly SourceView[]): SourceView[] {
  const merged = new Map<string, SourceView>();
  for (const v of kept) merged.set(sourceKeyOf(v), v);
  for (const v of incoming) merged.set(sourceKeyOf(v), v);
  return [...merged.values()];
}

const matchesAny = (v: SourceView, langs: readonly string[]): boolean => {
  const info = v.info;
  return info !== null && langs.some((l) => matchesLanguage(info, l as Lang));
};

function narrow(views: readonly SourceView[], quality: string | undefined, langs: readonly string[] | undefined): SourceView[] {
  let pool = [...views];
  if (quality) {
    const same = pool.filter((v) => v.group === quality);
    if (same.length > 0) pool = same;
  }
  if (langs && langs.length > 0) {
    const same = pool.filter((v) => matchesAny(v, langs));
    if (same.length > 0) pool = same;
  }
  return rankViews(pool);
}

const groupRank = (g: string): number => {
  const i = QUALITY_GROUP_ORDER.indexOf(g as QualityGroupKey);
  return i < 0 ? QUALITY_GROUP_ORDER.length : i;
};

function rankViews(views: readonly SourceView[]): SourceView[] {
  const kept = getDownloadSettings().langs;
  const langs = kept && kept.length > 0 ? kept : ['fr'];
  return [...views].sort((a, b) =>
    groupRank(a.group) - groupRank(b.group)
    || Number(matchesAny(b, langs)) - Number(matchesAny(a, langs))
    || (b.score || 0) - (a.score || 0)
    || a.sizeBytes - b.sizeBytes);
}

export interface SourceChoice {
  key: string;
  group: QualityGroupKey;
  quality: string;
  sourceType: string;
  codec: string;
  audio: string;
  langs: string[];
  origin: string;
  sizeBytes: number;
  view: SourceView;
}

const choiceOf = (v: SourceView): SourceChoice => ({
  key: sourceKeyOf(v),
  group: v.group,
  quality: v.quality,
  sourceType: v.sourceType,
  codec: v.codec,
  audio: v.audio,
  langs: langsOfView(v),
  origin: v.origins[0]?.name ?? '',
  sizeBytes: v.sizeBytes,
  view: v,
});

interface SourceChoicesOptions {
  exclude?: DownloadRef['match'];
  onUpdate?: (choices: SourceChoice[], pending: boolean) => void;
  signal?: AbortSignal;
}

export async function listSourceChoices(t: DownloadTarget, opts: SourceChoicesOptions = {}): Promise<SourceChoice[]> {
  if (opts.onUpdate) return listProgressive(t, { ...opts, onUpdate: opts.onUpdate });
  const views = await downloadableViews(t, opts.exclude !== undefined);
  const failed = opts.exclude ? findMatch(views, opts.exclude) : undefined;
  return rankViews(failed ? views.filter((v) => v !== failed) : views).map(choiceOf);
}

async function listProgressive(t: DownloadTarget, opts: Required<Pick<SourceChoicesOptions, 'onUpdate'>> & Pick<SourceChoicesOptions, 'exclude' | 'signal'>): Promise<SourceChoice[]> {
  const { onUpdate, signal, exclude } = opts;
  const id = downloadIdFor(t);
  const req = requestOf(t);
  const started = Date.now();
  let shownFirst = false;
  const show = (views: readonly SourceView[], pending: boolean): SourceChoice[] => {
    const failed = exclude ? findMatch(views, exclude) : undefined;
    const list = rankViews(failed ? views.filter((v) => v !== failed) : views).map(choiceOf);
    if (list.length > 0 && !shownFirst) {
      shownFirst = true;
      console.debug('[téléchargement] premier résultat des sources en ' + (Date.now() - started) + ' ms, ' + list.length + ' trouvée(s)');
    }
    if (!signal?.aborted) onUpdate(list, pending);
    return list;
  };
  const kept = loadedViews.get(id);
  const cached = kept && Date.now() - kept.at < VIEWS_TTL_MS ? kept.views : null;
  let displayed: readonly SourceView[] = cached ?? [];
  const take = (incoming: SourceView[], pending: boolean): SourceView[] => {
    displayed = pending ? mergeByKey(displayed, incoming) : incoming;
    if (!pending) remember(id, [...displayed]);
    return [...displayed];
  };
  if (cached) show(cached, true);
  let loaded: LoadedSources;
  try {
    loaded = await loadSources(req);
  } catch (err) {
    if (cached) return show(cached, false);
    throw new DownloadError('network', true, err);
  }
  const partial = loaded.pending.length > 0 && !signal?.aborted;
  let latest = take(downloadable(loaded.views), loaded.pending.length > 0);
  if (!partial) return show(latest, false);
  show(latest, true);
  return new Promise<SourceChoice[]>((resolve) => {
    let stop = (): void => undefined;
    let ended = false;
    const end = (): void => {
      if (ended) return;
      ended = true;
      signal?.removeEventListener('abort', onAbort);
      console.debug('[téléchargement] sources terminées en ' + (Date.now() - started) + ' ms, ' + latest.length + ' source(s) gardée(s)');
      resolve(show(latest, false));
    };
    const onAbort = (): void => {
      stop();
      end();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    stop = watchSources(req, loaded, (next) => {
      const still = next.pending.length > 0;
      latest = take(downloadable(next.views), still);
      show(latest, still);
    }, {
      onEnd: (last) => {
        latest = take(downloadable(last.views), last.pending.length > 0);
        end();
      },
    });
  });
}

export function recommendedChoice(choices: readonly SourceChoice[], freeBytes: number | null): SourceChoice | null {
  const fits = choices.filter((c) => freeBytes === null || c.sizeBytes <= freeBytes);
  const cap = currentCapHeight();
  const underCap = fits.filter((c) => !overCap(c.group, cap));
  const pool = underCap.length > 0 ? underCap : fits;
  const kept = getDownloadSettings().quality;
  return (kept ? pool.find((c) => c.group === kept) : undefined) ?? pool[0] ?? null;
}

function sourceOf(pick: SourceView, t: DownloadTarget, quality: string | undefined, langs: readonly string[] | undefined): DownloadSource {
  return {
    ...streamToSource(pick, t),
    ...(quality ? { quality } : {}),
    ...(langs && langs.length > 0 ? { langs: [...langs] } : {}),
  };
}

export async function requestDownload(t: DownloadTarget, choice?: { quality?: string; langs?: string[]; source?: SourceChoice }): Promise<DownloadItem> {
  const settings = getDownloadSettings();
  if (settings.wifiOnly && isCellular()) throw new DownloadError('network', true);
  const manager = await getDownloads();
  if (!manager) throw new DownloadError('store_failed', false);
  let pick: SourceView;
  let quality: string | undefined;
  let langs: string[] | undefined;
  if (choice?.source) {
    pick = choice.source.view;
    quality = pick.group;
    langs = choice.source.langs;
  } else {
    quality = choice ? choice.quality : settings.quality;
    langs = choice ? choice.langs : settings.langs;
    const pool = narrow(await downloadableViews(t), quality, langs);
    const [first] = pool;
    if (!first) throw new DownloadError('content', false);
    pick = first;
  }
  const source = sourceOf(pick, t, quality, langs);
  const item = await manager.enqueue({
    metaId: t.key,
    title: t.name,
    ...(t.season !== undefined ? { season: t.season } : {}),
    ...(t.episode !== undefined ? { episode: t.episode } : {}),
    source,
    ...(pick.sizeBytes > 0 ? { estimatedSize: pick.sizeBytes } : {}),
  });
  if (choice) setDownloadSettings({ quality: quality ?? '', langs: langs ?? [] });
  unlockFeature('telechargements');
  return item;
}

export async function resolveDeviceLink(t: DownloadTarget, choice: SourceChoice, signal: AbortSignal): Promise<ResolvedFile> {
  const view = choice.view;
  const settings = getDownloadSettings();
  if (settings.wifiOnly && isCellular()) throw new DownloadError('network', true);
  setDownloadSettings({ quality: view.group, langs: choice.langs });
  const url = view.stream.url;
  if (!view.client && typeof url === 'string' && isDownloadable(view, linkPolicy())) {
    return { url, ...(view.sizeBytes > 0 ? { size: view.sizeBytes } : {}), ...(view.filename ? { filename: view.filename } : {}) };
  }
  return createStreamResolver({ linkPolicy: linkPolicy() }).resolve(sourceOf(view, t, view.group, choice.langs), signal);
}

const SEASON_MAX_EPISODES = 50;
const SEASON_CONCURRENCY = 4;

export interface SeasonPlan {
  entries: { target: DownloadTarget; choice: SourceChoice }[];
  unavailable: DownloadTarget[];
  totalBytes: number;
  unknownCount: number;
  capped?: number;
}

const planEpochs = new WeakMap<SeasonPlan, number>();

const emptyPlan = (): SeasonPlan => ({ entries: [], unavailable: [], totalBytes: 0, unknownCount: 0 });

async function seasonChoice(t: DownloadTarget): Promise<SourceChoice | null> {
  try {
    const views = await downloadableViews(t, true);
    return recommendedChoice(rankViews(views).map(choiceOf), null);
  } catch {
    return null;
  }
}

export async function planSeasonDownload(
  targets: DownloadTarget[],
  opts: { onProgress?(done: number, total: number): void; signal?: AbortSignal } = {},
): Promise<SeasonPlan> {
  const m = await getDownloads();
  if (!m) throw new DownloadError('store_failed', false);
  const epoch = ownerEpoch;
  const stale = (): boolean => epoch !== ownerEpoch || ownerGate !== null || isPurgePending();

  const present = new Set(m.list().map((item) => item.id));
  const seen = new Set<string>();
  const candidates: DownloadTarget[] = [];
  for (const t of targets) {
    const id = downloadIdFor(t);
    if (present.has(id) || seen.has(id)) continue;
    seen.add(id);
    candidates.push(t);
  }

  const planned = Math.min(candidates.length, SEASON_MAX_EPISODES);
  const choices: (SourceChoice | null)[] = candidates.map(() => null);
  let next = 0;
  let done = 0;
  const report = (): void => {
    try {
      opts.onProgress?.(done, planned);
    } catch {
    }
  };
  const worker = async (): Promise<void> => {
    while (next < planned && !stale() && !opts.signal?.aborted) {
      const i = next;
      next += 1;
      const target = candidates[i];
      if (target) choices[i] = await seasonChoice(target);
      done += 1;
      report();
    }
  };
  await Promise.all(Array.from({ length: Math.min(SEASON_CONCURRENCY, planned) }, () => worker()));
  if (stale() || opts.signal?.aborted) return emptyPlan();

  const entries: SeasonPlan['entries'] = [];
  const unavailable: DownloadTarget[] = [];
  let totalBytes = 0;
  let unknownCount = 0;
  candidates.forEach((target, i) => {
    const choice = choices[i];
    if (!choice) {
      unavailable.push(target);
      return;
    }
    entries.push({ target, choice });
    if (choice.sizeBytes > 0) totalBytes += choice.sizeBytes;
    else unknownCount += 1;
  });
  const capped = candidates.length - planned;
  const plan: SeasonPlan = { entries, unavailable, totalBytes, unknownCount, ...(capped > 0 ? { capped } : {}) };
  planEpochs.set(plan, epoch);
  return plan;
}

export async function requestSeasonDownload(plan: SeasonPlan): Promise<DownloadItem[]> {
  if (getDownloadSettings().wifiOnly && isCellular()) throw new DownloadError('network', true);
  if (plan.entries.length === 0) return [];
  const epoch = planEpochs.get(plan);
  const caduc = (): boolean => epoch !== ownerEpoch || ownerGate !== null || isPurgePending();
  if (caduc()) return [];
  const m = await getDownloads();
  if (!m) throw new DownloadError('store_failed', false);
  if (caduc()) return [];
  unlockFeature('telechargements');
  return m.enqueueMany(plan.entries.map(({ target: t, choice }) => ({
    metaId: t.key,
    title: t.name,
    ...(t.season !== undefined ? { season: t.season } : {}),
    ...(t.episode !== undefined ? { episode: t.episode } : {}),
    source: sourceOf(choice.view, t, choice.group, choice.langs),
    ...(choice.sizeBytes > 0 ? { estimatedSize: choice.sizeBytes } : {}),
  })));
}

export function subscribeDownloads(fn: (items: readonly DownloadItem[]) => void): () => void {
  if (!platformAvailability().ok) return () => undefined;
  listeners.add(fn);
  void getDownloads();
  fn(isPurgePending() ? [] : cache);
  return () => {
    listeners.delete(fn);
  };
}

export function listDownloads(): readonly DownloadItem[] {
  return isPurgePending() ? [] : cache;
}

export async function getSpace(): Promise<SpaceInfo | null> {
  try {
    const m = await getDownloads();
    return m ? await m.space() : null;
  } catch {
    return null;
  }
}

export async function persistStorage(): Promise<boolean> {
  try {
    await getDownloads();
    return (await webStore?.persist()) ?? false;
  } catch {
    return false;
  }
}

function dropManager(): void {
  unsubscribe?.();
  unsubscribe = null;
  manager = null;
  starting = null;
  index = null;
  webStore = null;
  loadedViews.clear();
  bindDownloadLimit(null);
}

export async function purgeAll(): Promise<void> {
  ownerEpoch += 1;
  try {
    const m = await startManager(true);
    if (m) {
      m.pauseAll();
      for (const item of m.list()) await m.remove(item.id);
    }
    if (m && index) {
      for (const row of await index.all()) await index.delete(row.id);
      if ((await index.all()).length === 0) clearPurgePending();
    }
  } catch {
  } finally {
    dropManager();
    publish([]);
  }
}

export function purgeForOwnerChange(): Promise<void> {
  cache = [];
  const previous = ownerGate;
  const gate: Promise<void> = (previous ? previous.then(() => purgeAll()) : purgeAll()).finally(() => {
    if (ownerGate === gate) ownerGate = null;
  });
  ownerGate = gate;
  return gate;
}

export function resetDownloadsForTests(): void {
  ownerGate = null;
  dropManager();
  registered = null;
  cache = [];
  listeners.clear();
}
