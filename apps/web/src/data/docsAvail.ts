import { fetchDeviceStreams } from '../sources/deviceFetch';
import { resolveImdbId } from './imdbResolve';
import { ltUrl } from './config';
import { postLt } from './lt';
import { requestJson } from './transport';
import { fetchStreamsResult, fetchStreamStatus, type DeviceTarget, type StreamsResult, type StreamsStatus } from './sources';

export type Verdict = 'yes' | 'no' | 'unknown';

export type Ep = readonly [number, number];

interface Item { type: 'movie' | 'tv'; id: string | number; key: string; date?: string; ns?: string; episodes?: () => Promise<readonly Ep[]> }

export interface VerdictOpts { ns?: string; episodes?: () => Promise<readonly Ep[]>; date?: string }

export interface DocsAvailDeps {
  imdbOf: (type: 'movie' | 'tv', id: string | number) => Promise<string | null | undefined>;
  streams: (type: 'movie' | 'tv', imdb: string, ep?: Ep) => Promise<StreamsResult>;
  status: (type: 'movie' | 'tv', imdb: string, ep?: Ep) => Promise<StreamsStatus | null>;
  device: (targets: DeviceTarget[]) => Promise<number>;
  sharedRead: (keys: string[]) => Promise<SharedTable>;
  sharedWrite: (verdicts: Array<{ key: string; ok: boolean }>) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  store: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const DAY_MS = 24 * 3_600_000;
export const CACHE_NO_MS = DAY_MS;
const CACHE_YES_MS = 3 * DAY_MS;
export const CACHE_OLD_NO_MS = 30 * DAY_MS;
const CACHE_OLD_YES_MS = 90 * DAY_MS;
const OLD_AFTER_MS = 183 * DAY_MS;

export function isOldRelease(date: string | undefined, now: number): boolean {
  const t = date ? Date.parse(date) : NaN;
  return Number.isFinite(t) && now - t > OLD_AFTER_MS;
}

const ttlOf = (ok: boolean, old: boolean): number => (old ? (ok ? CACHE_OLD_YES_MS : CACHE_OLD_NO_MS) : (ok ? CACHE_YES_MS : CACHE_NO_MS));
export const MAX_PARALLEL = 6;
const DEVICE_TIMEOUT_MS = 8_000;
const STATUS_RETRY_MS = [4_000];
const STORE_PREFIX = 'laststream.docAvail:';

const DEBRID_OPTIONS = new Set(['realdebrid', 'alldebrid', 'premiumize', 'debridlink', 'offcloud', 'torbox', 'putio', 'easydebrid', 'debrider', 'debridoptions']);
const OPAQUE = /^[A-Za-z0-9+/_=.~-]{24,}$/;

const secretLike = (v: string): boolean => OPAQUE.test(v) && !/^[a-z0-9,.]+$/.test(v);

export function keylessStreamUrl(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.search || url.username || url.password) return null;
  const parts = url.pathname.split('/');
  const at = parts.lastIndexOf('stream');
  if (at < 0 || parts.length - at !== 3) return null;
  const config: string[] = [];
  for (const seg of parts.slice(1, at)) {
    let text: string;
    try { text = decodeURIComponent(seg); } catch { return null; }
    if (text === '') continue;
    if (!text.includes('=')) {
      if (OPAQUE.test(text)) return null;
      config.push(seg);
      continue;
    }
    const kept = text.split('|').filter((opt) => !DEBRID_OPTIONS.has(opt.split('=')[0]!.trim().toLowerCase()));
    if (kept.some((opt) => secretLike(opt.slice(opt.indexOf('=') + 1)))) return null;
    if (kept.length) config.push(encodeURIComponent(kept.join('|')).replace(/%3D/gi, '=').replace(/%2C/gi, ','));
  }
  return url.origin + '/' + [...config, ...parts.slice(at)].join('/');
}

const memory = new Map<string, { ok: boolean; at: number }>();

function readCache(store: DocsAvailDeps['store'], key: string, now: number, old: boolean): Verdict | null {
  let e = memory.get(key);
  if (!e && store) {
    try {
      const raw = store.getItem(STORE_PREFIX + key);
      const parsed = raw ? (JSON.parse(raw) as { ok?: unknown; at?: unknown }) : null;
      if (parsed && typeof parsed.ok === 'boolean' && typeof parsed.at === 'number') e = { ok: parsed.ok, at: parsed.at };
    } catch {}
  }
  if (!e || now - e.at > ttlOf(e.ok, old) || e.at > now) return null;
  memory.set(key, e);
  return e.ok ? 'yes' : 'no';
}

function writeCache(store: DocsAvailDeps['store'], key: string, ok: boolean, now: number): void {
  const e = { ok, at: now };
  memory.set(key, e);
  try { store?.setItem(STORE_PREFIX + key, JSON.stringify(e)); } catch {}
}

export function clearDocsAvailMemory(): void {
  memory.clear();
  inflight.clear();
  outbox.clear();
  if (flushTimer !== undefined) clearTimeout(flushTimer);
  flushTimer = undefined;
}

let running = 0;
const waiting: Array<() => void> = [];

async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

const inflight = new Map<string, Promise<Verdict>>();

async function probeOne(type: 'movie' | 'tv', imdb: string, ep: Ep | undefined, deps: DocsAvailDeps): Promise<'yes' | 'no' | 'pending'> {
  const res = await deps.streams(type, imdb, ep);
  if (res.streams.length > 0) return 'yes';
  if (res.notYetDigital) return 'no';
  const targets = (res.deviceFetch ?? []).flatMap((t) => {
    const url = keylessStreamUrl(t.url);
    return url ? [{ addonId: t.addonId, url }] : [];
  });
  if (targets.length && (await deps.device(targets)) > 0) return 'yes';
  return res.pending.length ? 'pending' : 'no';
}

async function probe(type: 'movie' | 'tv', id: string | number, deps: DocsAvailDeps, opts: VerdictOpts): Promise<Verdict> {
  const imdb = await deps.imdbOf(type, id);
  if (!imdb) return imdb === null ? 'no' : 'unknown';
  const eps: ReadonlyArray<Ep | undefined> = type === 'movie' ? [undefined] : opts.episodes ? await opts.episodes() : [[1, 1]];
  const pending: Array<Ep | undefined> = [];
  for (const ep of eps) {
    const r = await probeOne(type, imdb, ep, deps);
    if (r === 'yes') return 'yes';
    if (r === 'pending') pending.push(ep);
  }
  if (!pending.length) return 'no';
  for (const ms of STATUS_RETRY_MS) {
    await deps.wait(ms);
    let still = false;
    for (const ep of pending) {
      const st = await deps.status(type, imdb, ep);
      if (!st) return 'unknown';
      if (st.count > 0) return 'yes';
      if (st.pending.length) still = true;
    }
    if (!still) return 'no';
  }
  return 'unknown';
}

export function docVerdict(type: 'movie' | 'tv', id: string | number, deps: DocsAvailDeps, opts: VerdictOpts = {}): Promise<Verdict> {
  const key = `${opts.ns ?? type}:${id}`;
  const now = deps.now();
  const known = readCache(deps.store, key, now, isOldRelease(opts.date, now));
  if (known) return Promise.resolve(known);
  const pending = inflight.get(key);
  if (pending) return pending;
  const run = limited(() => probe(type, id, deps, opts))
    .catch((): Verdict => 'unknown')
    .then((v) => {
      if (v !== 'unknown') {
        writeCache(deps.store, key, v === 'yes', deps.now());
        queueShared(key, v === 'yes', deps);
      }
      return v;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}

type SharedTable = Record<string, [number, number]>;

const outbox = new Map<string, boolean>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
const FLUSH_MS = 4_000;
const SHARED_BATCH = 60;

function queueShared(key: string, ok: boolean, deps: DocsAvailDeps): void {
  outbox.set(key, ok);
  if (flushTimer !== undefined) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    const all = [...outbox].map(([k, v]) => ({ key: k, ok: v }));
    outbox.clear();
    for (let i = 0; i < all.length; i += SHARED_BATCH) deps.sharedWrite(all.slice(i, i + SHARED_BATCH)).catch(() => {});
  }, FLUSH_MS);
}

async function preloadShared(items: readonly Item[], deps: DocsAvailDeps): Promise<void> {
  const now = deps.now();
  const keyOf = (it: Item): string => `${it.ns ?? it.type}:${it.id}`;
  const unknown = items.filter((it) => !readCache(deps.store, keyOf(it), now, isOldRelease(it.date, now)));
  for (let i = 0; i < unknown.length; i += SHARED_BATCH) {
    const part = unknown.slice(i, i + SHARED_BATCH);
    let table: SharedTable;
    try { table = await deps.sharedRead(part.map(keyOf)); } catch { return; }
    for (const it of part) {
      const key = keyOf(it);
      const e = table[key];
      if (!Array.isArray(e) || (e[0] !== 0 && e[0] !== 1) || typeof e[1] !== 'number') continue;
      const at = Math.min(e[1] * 1000, now);
      if (now - at <= ttlOf(e[0] === 1, isOldRelease(it.date, now))) writeCache(deps.store, key, e[0] === 1, at);
    }
  }
}

export const DEADLINE_MS = 2_500;

export interface DocsFilterOpts {
  deadlineMs?: number;
  onAbsent?: (key: string) => void;
}

export async function filterDocsAvailable<T extends Item>(items: readonly T[], need: number, deps: DocsAvailDeps = defaultDeps(), opts: DocsFilterOpts = {}): Promise<T[]> {
  const deadline = opts.deadlineMs ?? DEADLINE_MS;
  let timedOut = false;
  const expired = deps.wait(deadline).then(() => { timedOut = true; });
  await Promise.race([preloadShared(items, deps), expired]);
  const verdicts = new Map<string, Verdict | Promise<Verdict>>();
  const verdictOf = (it: T): Verdict | Promise<Verdict> => {
    const known = verdicts.get(it.key);
    if (known) return known;
    const p = docVerdict(it.type, it.id, deps, { ns: it.ns, episodes: it.episodes, date: it.date }).then((v) => { verdicts.set(it.key, v); return v; });
    verdicts.set(it.key, p);
    return p;
  };
  for (;;) {
    const picked: T[] = [];
    const waiting: Array<Promise<Verdict>> = [];
    for (const it of items) {
      if (picked.length >= need) break;
      const v = verdictOf(it);
      if (v === 'no') continue;
      picked.push(it);
      if (typeof v !== 'string') waiting.push(v);
    }
    if (!waiting.length || timedOut) {
      for (const it of picked) {
        const v = verdicts.get(it.key);
        if (typeof v !== 'string' && v) v.then((r) => { if (r === 'no') opts.onAbsent?.(it.key); });
      }
      return picked;
    }
    await Promise.race([...waiting, expired]);
  }
}

function defaultDeps(): DocsAvailDeps {
  return {
    imdbOf: async (type, id) => {
      const r = await resolveImdbId(type, id);
      return r.imdb ?? (r.failed ? undefined : null);
    },
    streams: (type, imdb, ep) => fetchStreamsResult(type, imdb, type === 'tv' ? ep?.[0] ?? 1 : null, type === 'tv' ? ep?.[1] ?? 1 : null),
    status: (type, imdb, ep) => fetchStreamStatus(type, imdb, type === 'tv' ? ep?.[0] ?? 1 : null, type === 'tv' ? ep?.[1] ?? 1 : null),
    device: async (targets) => {
      let n = 0;
      await fetchDeviceStreams(targets, { timeoutMs: DEVICE_TIMEOUT_MS, onAddon: (_t, streams) => { n += streams.length; } });
      return n;
    },
    sharedRead: async (keys) => (await requestJson<{ verdicts?: SharedTable }>(ltUrl('docs-avail', { keys: keys.join(',') }), { timeoutMs: 4_000 }))?.verdicts ?? {},
    sharedWrite: async (verdicts) => { await postLt('docs-avail', { verdicts }, { timeoutMs: 8_000 }); },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    store: globalThis.localStorage ?? null,
  };
}
