import { createHash } from 'node:crypto';
import { platform, sharedKvCache } from '../platform/index.js';
import type { KvCache } from '../platform/types.js';

export const CACHE_MAX_ENTRIES = 10_000;
export const CACHE_MAX_BYTES = 100 * 1024 * 1024;
const NEGATIVE_TTL_MS = 60e3;
const NEGATIVE_BYTES = 256;
export const REFRESH_RETRY_MS = 60e3;

export type CacheProvider = 'tmdb' | 'tvdb' | 'openrouter' | 'cinemeta' | 'jikan' | 'itunes';

export type CacheEvent = 'l1hit' | 'l2hit' | 'miss' | 'stale' | 'coalesced';
export type CacheListener = (event: CacheEvent, provider: CacheProvider | undefined) => void;

export interface CacheGetOptions {
  provider?: CacheProvider;
  l2?: boolean;
  swr?: boolean;
}

export interface TtlCacheOptions {
  negative?: (err: unknown) => boolean;
  kv?: (provider: CacheProvider) => KvCache | undefined;
  background?: (work: Promise<unknown>) => void;
  onEvent?: CacheListener;
}

interface Entry {
  exp: number;
  stale: number;
  bytes: number;
  value?: unknown;
  failure?: unknown;
}

interface StoredRecord {
  e: number;
  s: number;
  h: string;
  v: unknown;
}

interface ReadRecord extends StoredRecord {
  bytes: number;
}

const MAP_TAG = '__map';

function replacer(_key: string, value: unknown): unknown {
  return value instanceof Map ? { [MAP_TAG]: [...value.entries()] } : value;
}

function reviver(_key: string, value: unknown): unknown {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value);
    const tagged = (value as Record<string, unknown>)[MAP_TAG];
    if (keys.length === 1 && Array.isArray(tagged)) return new Map(tagged as [unknown, unknown][]);
  }
  return value;
}

function isStoredRecord(value: unknown): value is StoredRecord {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.e === 'number' && typeof rec.s === 'number' && typeof rec.h === 'string' && 'v' in rec;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

async function readRecord(kv: KvCache, key: string): Promise<ReadRecord | undefined> {
  try {
    const raw = await kv.get(key);
    if (raw === undefined) return undefined;
    const parsed: unknown = JSON.parse(raw, reviver);
    return isStoredRecord(parsed) ? { ...parsed, bytes: Buffer.byteLength(raw, 'utf8') } : undefined;
  } catch {
    return undefined;
  }
}

async function persist(kv: KvCache, key: string, json: string, exp: number, stale: number): Promise<void> {
  try {
    const ttlSeconds = Math.max(1, Math.ceil((stale - Date.now()) / 1000));
    await kv.set(key, `{"e":${exp},"s":${stale},"h":"${sha256(json)}","v":${json}}`, ttlSeconds);
  } catch {
  }
}

function defaultNegative(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'upstream_404';
}

function defaultKv(provider: CacheProvider): KvCache | undefined {
  try {
    return sharedKvCache(provider);
  } catch {
    return undefined;
  }
}

function defaultBackground(work: Promise<unknown>): void {
  try {
    platform().scheduler.background(work);
  } catch {
  }
}

let globalListener: CacheListener | undefined;

export function setCacheListener(listener: CacheListener | undefined): void {
  globalListener = listener;
}

export class TtlCache {
  private readonly values = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly refreshing = new Set<string>();
  private readonly refreshFailures = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly options: TtlCacheOptions;
  private totalBytes = 0;

  constructor(maxEntries = CACHE_MAX_ENTRIES, maxBytes = CACHE_MAX_BYTES, options: TtlCacheOptions = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.options = options;
  }

  get size(): number {
    return this.values.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  clearMemory(): void {
    this.values.clear();
    this.totalBytes = 0;
  }

  get<T>(key: string, ttlMs: number | ((value: T) => number), load: () => Promise<T>, options: CacheGetOptions = {}): Promise<T> {
    const hit = this.values.get(key);
    if (hit !== undefined) {
      const now = Date.now();
      const fresh = hit.exp > now;
      const servable = !fresh && options.swr === true && hit.failure === undefined && hit.stale > now;
      if (fresh || servable) {
        this.touch(key, hit);
        if (fresh) {
          this.emit('l1hit', options.provider);
          return hit.failure !== undefined ? Promise.reject(hit.failure) : Promise.resolve(hit.value as T);
        }
        this.emit('stale', options.provider);
        this.refreshInBackground(key, ttlMs, load, options);
        return Promise.resolve(hit.value as T);
      }
      this.remove(key);
    }
    const inflight = this.pending.get(key);
    if (inflight !== undefined) {
      this.emit('coalesced', options.provider);
      return inflight as Promise<T>;
    }
    const promise = this.resolve(key, ttlMs, load, options, 'read').finally(() => this.pending.delete(key));
    this.pending.set(key, promise);
    return promise;
  }

  private async resolve<T>(
    key: string,
    ttlMs: number | ((value: T) => number),
    load: () => Promise<T>,
    options: CacheGetOptions,
    mode: 'read' | 'refresh',
  ): Promise<T> {
    const kv = options.l2 === false ? undefined : this.kvFor(options.provider);
    const stored = kv === undefined ? undefined : await readRecord(kv, key);
    if (stored !== undefined) {
      const now = Date.now();
      if (stored.e > now) {
        this.storeMemory(key, { value: stored.v }, stored.bytes, stored.e, stored.s);
        this.emit('l2hit', options.provider);
        return stored.v as T;
      }
      if (mode === 'read' && options.swr === true && stored.s > now) {
        this.storeMemory(key, { value: stored.v }, stored.bytes, stored.e, stored.s);
        this.emit('stale', options.provider);
        this.refreshInBackground(key, ttlMs, load, options);
        return stored.v as T;
      }
    }

    this.emit('miss', options.provider);
    let value: T;
    try {
      value = await load();
    } catch (err) {
      if (this.isNegative(err)) {
        const until = Date.now() + NEGATIVE_TTL_MS;
        this.storeMemory(key, { failure: err }, NEGATIVE_BYTES, until, until);
      }
      throw err;
    }
    const ms = typeof ttlMs === 'number' ? ttlMs : ttlMs(value);
    if (ms <= 0) return value;
    const json = JSON.stringify(value, replacer) as string | undefined;
    const bytes = json === undefined ? 0 : Buffer.byteLength(json, 'utf8');
    const exp = Date.now() + ms;
    const stale = options.swr === true ? exp + ms : exp;
    this.storeMemory(key, { value }, bytes, exp, stale);
    if (kv !== undefined && json !== undefined) await persist(kv, key, json, exp, stale);
    return value;
  }

  private refreshInBackground<T>(key: string, ttlMs: number | ((value: T) => number), load: () => Promise<T>, options: CacheGetOptions): void {
    if (this.refreshing.has(key)) return;
    const failedAt = this.refreshFailures.get(key);
    if (failedAt !== undefined && Date.now() - failedAt < REFRESH_RETRY_MS) return;
    this.refreshing.add(key);
    const work = this.resolve(key, ttlMs, load, options, 'refresh')
      .then(
        () => {
          this.refreshFailures.delete(key);
        },
        () => {
          this.noteRefreshFailure(key);
        },
      )
      .finally(() => this.refreshing.delete(key));
    (this.options.background ?? defaultBackground)(work);
  }

  private noteRefreshFailure(key: string): void {
    const now = Date.now();
    if (this.refreshFailures.size >= this.maxEntries) {
      for (const [existing, at] of this.refreshFailures) {
        if (now - at >= REFRESH_RETRY_MS) this.refreshFailures.delete(existing);
      }
    }
    this.refreshFailures.set(key, now);
  }

  private kvFor(provider: CacheProvider | undefined): KvCache | undefined {
    if (provider === undefined) return undefined;
    return this.options.kv !== undefined ? this.options.kv(provider) : defaultKv(provider);
  }

  private isNegative(err: unknown): boolean {
    return (this.options.negative ?? defaultNegative)(err);
  }

  private emit(event: CacheEvent, provider: CacheProvider | undefined): void {
    try {
      (this.options.onEvent ?? globalListener)?.(event, provider);
    } catch {
    }
  }

  private touch(key: string, entry: Entry): void {
    this.values.delete(key);
    this.values.set(key, entry);
  }

  private storeMemory(key: string, payload: { value?: unknown; failure?: unknown }, bytes: number, exp: number, stale: number): void {
    this.remove(key);
    if (bytes > this.maxBytes) return;
    this.values.set(key, { ...payload, exp, stale, bytes });
    this.totalBytes += bytes;
    this.evict();
  }

  private evict(): void {
    if (this.values.size <= this.maxEntries && this.totalBytes <= this.maxBytes) return;
    const now = Date.now();
    for (const [key, entry] of this.values) {
      if (entry.stale <= now) this.remove(key);
    }
    while (this.values.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldest = this.values.keys().next();
      if (oldest.done) break;
      this.remove(oldest.value);
    }
  }

  private remove(key: string): void {
    const entry = this.values.get(key);
    if (entry === undefined) return;
    this.values.delete(key);
    this.totalBytes -= entry.bytes;
  }
}

let shared: TtlCache | undefined;

export function sharedCache(): TtlCache {
  shared ??= new TtlCache();
  return shared;
}
