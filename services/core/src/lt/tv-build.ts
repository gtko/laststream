import { guardedFetch } from '../egress/debrid-guard.js';
import { scanJson, scanJsonArray, scanLines } from './json-stream.js';
import {
  buildCatalog,
  type CatalogInput,
  type FastEntry,
  type IptvOrgRaw,
  type TvCatalog,
  type TvChannel,
  tvgEpgId,
} from './tv-catalog.js';
import { fastEntry, M3uAccumulator, type Programme, XmltvIngest } from './tv-feed.js';
import { applyHealth, type HealthChange, type HealthMap, type HealthOptions, type HealthReport } from './tv-health.js';
import { epgSourceId, type PassPlan, type TvPassTrace } from './tv-passes.js';

const TV_SOURCES = {
  freetv: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
  pluto: 'https://i.mjh.nz/PlutoTV/.channels.json',
  samsung: 'https://i.mjh.nz/SamsungTVPlus/.channels.json',
  iptvApi: 'https://iptv-org.github.io/api/',
  epg: [
    'https://xmltvfr.fr/xmltv/xmltv_tnt.xml.gz',
    'https://iptv-epg.org/files/epg-fr.xml.gz',
    'https://i.mjh.nz/PlutoTV/fr.xml.gz',
    'https://i.mjh.nz/SamsungTVPlus/fr.xml.gz',
  ],
} as const;

export const DEFAULT_TV_COUNTRIES: readonly string[] = [];

export const TV_KEYS = { catalog: 'catalog.json', epg: 'epg.json', probe: 'probe.json' } as const;

export const TV_EPG_URLS: readonly string[] = TV_SOURCES.epg;

export function fullPlan(probe: boolean): PassPlan {
  return { kind: 'full', catalog: true, epg: TV_EPG_URLS, probes: probe, health: probe };
}

function errorCode(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'delai_depasse';
    if (/^(upstream_\d{3}|source_too_large|epg_too_large)$/.test(error.message)) return error.message;
  }
  return 'erreur_reseau';
}

async function timedSource<T>(trace: TvPassTrace | undefined, id: string, work: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const value = await work();
    if (trace !== undefined) trace.sources[id] = { ok: true, durationMs: Date.now() - started };
    return value;
  } catch (error) {
    if (trace !== undefined) trace.sources[id] = { ok: false, durationMs: Date.now() - started, error: errorCode(error) };
    throw error;
  }
}

export interface TvBlobStore {
  get(key: string): Promise<string | undefined>;
  put(key: string, value: string): Promise<void>;
}

export interface CatalogSnapshot {
  v: 1;
  builtAt: number;
  catalog: TvCatalog;
}

export interface EpgSnapshot {
  v: 1;
  builtAt: number;
  epgStats: { url: string; programmes: number; ok: boolean }[];
  programmes: Record<string, Programme[]>;
}

export interface ProbeSnapshot {
  v: 1;
  results: Record<string, [0 | 1, number, string?]>;
  failed?: Record<string, number>;
  health?: HealthMap;
  report?: HealthReport;
}

export interface TvBuildOptions {
  fetch?: typeof fetch;
  countries?: readonly string[];
  probeOrigin?: string;
  probe?: boolean;
  maxProbes?: number;
  probeBudgetMs?: number;
  now?: () => number;
  probeTtlSec?: number;
  health?: Omit<HealthOptions, 'fetch' | 'now' | 'check'>;
  plan?: PassPlan;
  trace?: TvPassTrace;
  epgOnly?: readonly string[];
  epgSeed?: EpgSnapshot;
}

const HEADERS = { 'user-agent': 'Mozilla/5.0 Laststream', accept: '*/*' };
const MAX_JSON_BYTES = 64 * 1024 * 1024;
const MAX_PLAYLIST_BYTES = 8 * 1024 * 1024;
const MAX_EPG_COMPRESSED_BYTES = 96 * 1024 * 1024;
const MAX_EPG_CHARS = 768 * 1024 * 1024;
const EPG_AHEAD_SECONDS = 24 * 3600;
const EPG_BEHIND_SECONDS = 1800;

function limited(stream: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > max) throw new Error('source_too_large');
        controller.enqueue(chunk);
      },
    }),
  );
}

async function openStream(fetcher: typeof fetch, url: string, timeoutMs: number, maxBytes: number): Promise<ReadableStream<Uint8Array>> {
  const res = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok || res.body === null) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`upstream_${res.status}`);
  }
  return limited(res.body as ReadableStream<Uint8Array>, maxBytes);
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

async function collect(
  fetcher: typeof fetch,
  file: string,
  pick: (record: Record<string, unknown>) => Record<string, unknown> | null,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const stream = await openStream(fetcher, TV_SOURCES.iptvApi + file + '.json', 120000, MAX_JSON_BYTES);
  await scanJsonArray(stream, (record) => {
    const kept = pick(record);
    if (kept !== null) out.push(kept);
  });
  return out;
}

type CountryFilter = (code: string) => boolean;

export function countryFilter(codes: readonly string[]): CountryFilter {
  const set = new Set(codes.map((code) => code.toUpperCase()));
  return set.size === 0 ? () => true : (code) => set.has(code.toUpperCase());
}

async function loadIptvOrg(fetcher: typeof fetch, keep: CountryFilter): Promise<IptvOrgRaw> {
  const allStreams = await collect(fetcher, 'streams', (r) => (str(r.channel) === '' ? null : { channel: r.channel, feed: r.feed, url: r.url, quality: r.quality, labels: r.labels }));
  const streamed = new Set(allStreams.map((stream) => str(stream.channel)));
  const channels = await collect(fetcher, 'channels', (r) => {
    const country = str(r.country).toUpperCase();
    if (!keep(country)) return null;
    const flagged = Boolean(r.closed) || r.is_nsfw === true;
    if (!flagged && !streamed.has(str(r.id))) return null;
    return {
      id: r.id,
      name: r.name,
      country,
      categories: r.categories,
      alt_names: r.alt_names,
      closed: r.closed,
      is_nsfw: r.is_nsfw,
    };
  });
  const ids = new Set(channels.map((channel) => str(channel.id)));
  const streams = allStreams.filter((stream) => ids.has(str(stream.channel)));
  const [feeds, logos, countryList, languages, blocklist] = await Promise.all([
    collect(fetcher, 'feeds', (r) => (ids.has(str(r.channel)) ? { channel: r.channel, id: r.id, languages: r.languages } : null)),
    collect(fetcher, 'logos', (r) =>
      ids.has(str(r.channel)) && r.in_use === true ? { channel: r.channel, feed: r.feed, in_use: true, url: r.url } : null,
    ),
    collect(fetcher, 'countries', (r) => ({ code: r.code, name: r.name, languages: r.languages })),
    collect(fetcher, 'languages', (r) => ({ code: r.code, name: r.name })),
    collect(fetcher, 'blocklist', (r) => (ids.has(str(r.channel)) ? { channel: r.channel } : null)),
  ]);
  return { channels, streams, feeds, logos, countries: countryList, languages, blocklist };
}

async function loadFreeTv(fetcher: typeof fetch, keep: CountryFilter) {
  const acc = new M3uAccumulator((entry) => keep(entry.attrs['tvg-country'] ?? ''));
  await scanLines(await openStream(fetcher, TV_SOURCES.freetv, 60000, MAX_PLAYLIST_BYTES), (line) => acc.push(line));
  return acc.entries;
}

async function loadFast(fetcher: typeof fetch, url: string, source: 'pluto' | 'samsung', prefix: string, slug: string): Promise<FastEntry[]> {
  const out: FastEntry[] = [];
  await scanJson(await openStream(fetcher, url, 60000, MAX_JSON_BYTES), ['regions', 'fr', 'channels'], (text) => {
    try {
      const entry = JSON.parse('{' + text + '}') as Record<string, unknown>;
      for (const [id, info] of Object.entries(entry)) {
        if (typeof info === 'object' && info !== null) out.push(fastEntry(id, info as Record<string, unknown>, source, prefix, slug));
      }
    } catch {
    }
  });
  return out;
}

export async function buildCatalogStreaming(options: TvBuildOptions = {}): Promise<TvCatalog> {
  const fetcher = guardedFetch(options.fetch ?? fetch, 'tv-build');
  const countries = countryFilter(options.countries ?? DEFAULT_TV_COUNTRIES);
  const trace = options.trace;
  const [iptv, freetv, pluto, samsung] = await Promise.allSettled([
    timedSource(trace, 'iptv', () => loadIptvOrg(fetcher, countries)),
    timedSource(trace, 'freetv', () => loadFreeTv(fetcher, countries)),
    timedSource(trace, 'pluto', () => loadFast(fetcher, TV_SOURCES.pluto, 'pluto', 'plu', 'https://jmp2.uk/plu-{id}.m3u8')),
    timedSource(trace, 'samsung', () => loadFast(fetcher, TV_SOURCES.samsung, 'samsung', 'stv', 'https://jmp2.uk/stvp-{id}')),
  ]);
  const input: CatalogInput = {
    iptv: iptv.status === 'fulfilled' ? iptv.value : null,
    freetv: freetv.status === 'fulfilled' ? freetv.value : null,
    fast: [...(pluto.status === 'fulfilled' ? pluto.value : []), ...(samsung.status === 'fulfilled' ? samsung.value : [])],
    partial: [iptv, freetv, pluto, samsung].some((result) => result.status === 'rejected'),
  };
  if ([iptv, freetv, pluto, samsung].every((result) => result.status === 'rejected')) throw new Error('tv_unavailable');
  return buildCatalog(input);
}

export function epgIdsOf(catalog: TvCatalog): Set<string> {
  const ids = new Set<string>();
  for (const channel of catalog.channels) {
    const id = tvgEpgId(channel.epgId);
    if (id !== '') ids.add(id);
    if (channel.epgId !== '') ids.add(channel.epgId);
  }
  return ids;
}

async function ingestEpgSource(fetcher: typeof fetch, url: string, ingest: XmltvIngest): Promise<void> {
  let stream: ReadableStream<Uint8Array> = await openStream(fetcher, url, 120000, MAX_EPG_COMPRESSED_BYTES);
  if (/\.gz$/i.test(url)) stream = stream.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let chars = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      chars += text.length;
      if (chars > MAX_EPG_CHARS) throw new Error('epg_too_large');
      ingest.push(text);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function buildEpgStreaming(wanted: ReadonlySet<string>, options: TvBuildOptions = {}): Promise<EpgSnapshot> {
  const fetcher = guardedFetch(options.fetch ?? fetch, 'tv-build');
  const nowMs = (options.now ?? Date.now)();
  const now = Math.floor(nowMs / 1000);
  const from = now - EPG_BEHIND_SECONDS;
  const to = now + EPG_AHEAD_SECONDS;
  const store = new Map<string, Programme[]>();
  for (const [id, list] of Object.entries(options.epgSeed?.programmes ?? {})) {
    const kept = list.filter((programme) => programme.stop >= from && programme.start <= to);
    if (kept.length > 0) store.set(id, kept);
  }
  const stats = new Map<string, EpgSnapshot['epgStats'][number]>();
  for (const stat of options.epgSeed?.epgStats ?? []) stats.set(stat.url, stat);
  let okCount = 0;
  for (const url of options.epgOnly ?? TV_EPG_URLS) {
    const label = url.replace(/^https:\/\//, '');
    const ingest = new XmltvIngest(store, from, to, wanted);
    try {
      await timedSource(options.trace, epgSourceId(url), () => ingestEpgSource(fetcher, url, ingest));
      okCount += 1;
      stats.set(label, { url: label, programmes: ingest.count, ok: true });
    } catch {
      stats.set(label, { url: label, programmes: ingest.count, ok: false });
    }
  }
  if (okCount === 0) throw new Error('tv_unavailable');
  const labels = new Set(TV_EPG_URLS.map((url) => url.replace(/^https:\/\//, '')));
  const epgStats = [...stats.values()].filter((stat) => labels.has(stat.url));
  const programmes: Record<string, Programme[]> = {};
  for (const [id, list] of store) programmes[id] = list.sort((a, b) => a.start - b.start);
  return { v: 1, builtAt: nowMs, epgStats, programmes };
}

const JUMP_HOSTS: ReadonlySet<string> = new Set(['jmp2.uk']);

const isJumpUrl = (url: string): boolean => {
  try {
    return JUMP_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
};

const SESSION_PARAMS = /^(jwt|token|exp|expires|hdnts|hdnea|policy|signature|key-pair-id)$/i;

function stableUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false;
  for (const name of url.searchParams.keys()) if (SESSION_PARAMS.test(name)) return false;
  return true;
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const MAX_PROBE_REDIRECTS = 5;

interface DirectProbe {
  direct: boolean;
  resolved?: string;
}

async function probeDirect(fetcher: typeof fetch, url: string, origin: string): Promise<DirectProbe | undefined> {
  if (!url.startsWith('https://')) return { direct: false };
  let current = url;
  let hopsAllowed = true;
  try {
    for (let hop = 0; hop <= MAX_PROBE_REDIRECTS; hop += 1) {
      const res = await fetcher(current, { headers: { ...HEADERS, origin }, redirect: 'manual', signal: AbortSignal.timeout(6000) });
      await res.body?.cancel().catch(() => undefined);
      const allow = res.headers.get('access-control-allow-origin');
      const cors = allow === '*' || allow === origin;
      const location = REDIRECT_STATUSES.has(res.status) ? res.headers.get('location') : null;
      if (location !== null) {
        const next = new URL(location, current).toString();
        if (!next.startsWith('https://')) return { direct: false };
        hopsAllowed &&= cors;
        current = next;
        continue;
      }
      if (res.status >= 400) return undefined;
      if (!cors) return { direct: false };
      if (hopsAllowed) return { direct: true };
      return stableUrl(current) ? { direct: true, resolved: current } : { direct: false };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export interface DirectRun {
  snapshot: ProbeSnapshot;
  probed: number;
  pending: number;
}

export async function applyDirect(catalog: TvCatalog, previous: ProbeSnapshot | undefined, options: TvBuildOptions): Promise<ProbeSnapshot> {
  return (await probeDirectStreams(catalog, previous, options)).snapshot;
}

export async function probeDirectStreams(catalog: TvCatalog, previous: ProbeSnapshot | undefined, options: TvBuildOptions): Promise<DirectRun> {
  const fetcher = guardedFetch(options.fetch ?? fetch, 'tv-build');
  const nowSec = Math.floor((options.now ?? Date.now)() / 1000);
  const ttl = options.probeTtlSec ?? 24 * 3600;
  const results: ProbeSnapshot['results'] = {};
  for (const [url, entry] of Object.entries(previous?.results ?? {})) {
    if (entry[0] === 1 && entry[2] === undefined && isJumpUrl(url)) continue;
    if (nowSec - entry[1] < ttl) results[url] = entry;
  }

  const urls = new Set<string>();
  for (const channel of catalog.channels) {
    urls.add(channel.url);
    for (const alt of channel.alternatives.slice(0, 2)) urls.add(alt.url);
  }
  const attempts = new Map<string, number>();
  for (const [url, at] of Object.entries(previous?.failed ?? {})) if (urls.has(url) && results[url] === undefined) attempts.set(url, at);
  let probed = 0;
  let pending = 0;
  if (options.probe === true) {
    const all = [...urls].filter((url) => url.startsWith('https://') && results[url] === undefined);
    const untried = all.filter((url) => !attempts.has(url));
    const retry = all.filter((url) => attempts.has(url)).sort((a, b) => (attempts.get(a) ?? 0) - (attempts.get(b) ?? 0));
    const todo = [...untried, ...retry].slice(0, options.maxProbes ?? 800);
    const origin = options.probeOrigin ?? 'https://app.laststream.app';
    const deadline = Date.now() + (options.probeBudgetMs ?? 5 * 60_000);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < todo.length && Date.now() < deadline) {
        const url = todo[next++];
        if (url === undefined) break;
        const direct = await probeDirect(fetcher, url, origin);
        if (direct === undefined) {
          attempts.set(url, nowSec);
        } else {
          results[url] = direct.resolved === undefined ? [direct.direct ? 1 : 0, nowSec] : [1, nowSec, direct.resolved];
          attempts.delete(url);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, () => worker()));
    probed = Math.min(next, todo.length);
    pending = Math.max(0, untried.length - probed);
  }
  const known = (url: string): Known => {
    if (!url.startsWith('https://')) return { direct: false };
    const entry = results[url];
    if (entry === undefined) return isJumpUrl(url) ? { direct: false } : {};
    if (entry[0] === 1 && entry[2] !== undefined) return { direct: true, url: entry[2] };
    return { direct: entry[0] === 1 && !isJumpUrl(url) };
  };
  for (const channel of catalog.channels) tagDirect(channel, known);
  const failed = Object.fromEntries(attempts);
  return { snapshot: attempts.size > 0 ? { v: 1, results, failed } : { v: 1, results }, probed, pending };
}

interface Known {
  direct?: boolean;
  url?: string;
}

function tagDirect(channel: TvChannel, known: (url: string) => Known): void {
  const main = known(channel.url);
  if (main.url !== undefined) channel.url = main.url;
  if (main.direct !== undefined) channel.direct = main.direct;
  for (const alt of channel.alternatives) {
    const value = known(alt.url);
    if (value.url !== undefined) alt.url = value.url;
    if (value.direct !== undefined) alt.direct = value.direct;
  }
}

const parse = <T extends { v: number }>(text: string | undefined): T | undefined => {
  if (text === undefined) return undefined;
  try {
    const value = JSON.parse(text) as T;
    return value.v === 1 ? value : undefined;
  } catch {
    return undefined;
  }
};

const HEALTH_LOG_NAMES = 40;

export function healthLog(report: HealthReport, dead: number): string {
  const names = (changes: HealthChange[]): string => {
    const shown = changes
      .slice(0, HEALTH_LOG_NAMES)
      .map((change) => change.name)
      .join(', ');
    return changes.length > HEALTH_LOG_NAMES ? `${shown}, … (+${changes.length - HEALTH_LOG_NAMES})` : shown;
  };
  const tripped = report.tripped ? ' (disjoncteur : pannes de ce passage ignorées)' : '';
  const lines = [`[tv] santé des flux : ${report.checked} contrôlés, ${dead} flux écartés, ${report.removed.length} chaînes retirées, ${report.restored.length} remises${tripped}`];
  if (report.removed.length > 0) lines.push(`  retirées : ${names(report.removed)}`);
  if (report.restored.length > 0) lines.push(`  remises : ${names(report.restored)}`);
  return lines.join('\n');
}

export interface RefreshResult {
  channels: number;
  programmes: number;
  epgOk: boolean;
  removed?: number;
}

export async function refreshTv(store: TvBlobStore, options: TvBuildOptions = {}): Promise<RefreshResult> {
  const plan = options.plan ?? fullPlan(options.probe === true);
  const cached = parse<CatalogSnapshot>(await store.get(TV_KEYS.catalog));
  const reused = cached !== undefined && !plan.catalog;
  const catalog = cached !== undefined && reused ? cached.catalog : await buildCatalogStreaming(options);
  const previous = parse<ProbeSnapshot>(await store.get(TV_KEYS.probe));
  const direct = await probeDirectStreams(catalog, previous, { ...options, probe: plan.probes });
  const probes = direct.snapshot;
  const health = await applyHealth(catalog, previous?.health, { ...options.health, fetch: options.fetch, now: options.now, check: plan.health });
  if (options.trace !== undefined && plan.probes) {
    options.trace.probes = direct.probed;
    options.trace.probesPending = direct.pending > 0;
  }
  probes.health = health.health;
  if (plan.health) probes.report = health.report;
  else if (previous?.report !== undefined) probes.report = previous.report;
  console.log(healthLog(health.report, health.dead));
  const builtAt = (options.now ?? Date.now)();
  const snapshot: CatalogSnapshot = cached !== undefined && reused ? { ...cached, catalog } : { v: 1, builtAt, catalog };
  await store.put(TV_KEYS.catalog, JSON.stringify(snapshot));
  await store.put(TV_KEYS.probe, JSON.stringify(probes));
  const previousEpg = plan.kind === 'resume' || plan.epg.length === 0 ? parse<EpgSnapshot>(await store.get(TV_KEYS.epg)) : undefined;
  let programmes = 0;
  let epgOk = false;
  if (plan.epg.length === 0) {
    epgOk = previousEpg !== undefined;
    programmes = previousEpg === undefined ? 0 : Object.values(previousEpg.programmes).reduce((sum, list) => sum + list.length, 0);
  } else {
    try {
      const epg = await buildEpgStreaming(epgIdsOf(catalog), { ...options, epgOnly: plan.epg, epgSeed: plan.kind === 'resume' ? previousEpg : undefined });
      programmes = Object.values(epg.programmes).reduce((sum, list) => sum + list.length, 0);
      await store.put(TV_KEYS.epg, JSON.stringify(epg));
      epgOk = true;
    } catch {
    }
  }
  return { channels: catalog.channels.length, programmes, epgOk, removed: health.removed };
}

export { parse as parseSnapshot };
