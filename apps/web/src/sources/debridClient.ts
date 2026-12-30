import { createAllDebrid } from './debrid/alldebrid';
import { createHttp, nativeKind, webBlocked, type NativeKind } from './debrid/http';
import { createRealDebrid } from './debrid/realdebrid';
import { createTorbox } from './debrid/torbox';
import {
  DebridError, PROVIDER_IDS, PROVIDER_LABEL, normalizeHash,
  type ClientCopy, type DebridProvider, type FileHint, type ProviderId, type ProviderStatus, type ResolvedLink,
} from './debrid/types';
import { fileMatchesEpisode } from './debrid/files';
import { forgetSharedLink, getSharedLink, publishSharedLink, sourceKeyFor } from './sharedLinks';

export { PROVIDER_LABEL, DebridError };
export type { ClientCopy, ProviderId, ProviderStatus };

const SETTINGS_KEY = 'laststream.debrid.v1';
const STATE_KEY = 'laststream.debrid.state.v1';
export const CHECK_TOP_N = 8;
const POSITIVE_TTL_MS = 6 * 3600_000;
const NEGATIVE_TTL_MS = 30 * 60_000;
const RESOLVE_TTL_MS = 3600_000;
const MAX_COPIES_TRIED = 3;
const NEEDS_NATIVE: Record<ProviderId, boolean> = { alldebrid: false, torbox: true, realdebrid: true };

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const safeLocal = (): KeyValueStore => {
  try {
    const s = globalThis.localStorage;
    s.getItem('x');
    return s;
  } catch {
    const mem = new Map<string, string>();
    return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, v); }, removeItem: (k) => { mem.delete(k); } };
  }
};

export interface DebridSettings {
  keys: Partial<Record<ProviderId, string>>;
  order: ProviderId[];
}

const normalizeOrder = (order: unknown): ProviderId[] => {
  const list = Array.isArray(order) ? order.filter((x): x is ProviderId => PROVIDER_IDS.includes(x as ProviderId)) : [];
  const seen = new Set<ProviderId>();
  const out = list.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
  return [...out, ...PROVIDER_IDS.filter((id) => !seen.has(id))];
};

function readSettings(store: KeyValueStore): DebridSettings {
  try {
    const raw = JSON.parse(store.getItem(SETTINGS_KEY) ?? 'null') as { keys?: Record<string, unknown>; order?: unknown } | null;
    const keys: DebridSettings['keys'] = {};
    for (const id of PROVIDER_IDS) {
      const k = raw?.keys?.[id];
      if (typeof k === 'string' && k.trim() !== '') keys[id] = k.trim();
    }
    return { keys, order: normalizeOrder(raw?.order) };
  } catch {
    return { keys: {}, order: [...PROVIDER_IDS] };
  }
}

function writeSettings(store: KeyValueStore, s: DebridSettings): void {
  try { store.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch {}
}

export interface StatusEntry { cached: boolean; at: number }

export interface StatusStore {
  get(key: string): Promise<StatusEntry | undefined>;
  set(key: string, entry: StatusEntry): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryStatusStore implements StatusStore {
  private readonly map = new Map<string, StatusEntry>();
  get(key: string): Promise<StatusEntry | undefined> { return Promise.resolve(this.map.get(key)); }
  set(key: string, entry: StatusEntry): Promise<void> { this.map.set(key, entry); return Promise.resolve(); }
  clear(): Promise<void> { this.map.clear(); return Promise.resolve(); }
}

const DB_NAME = 'laststream-debrid';
const DB_STORE = 'status';

class IdbStatusStore implements StatusStore {
  private db: Promise<IDBDatabase | null> | null = null;
  private readonly fallback = new MemoryStatusStore();

  private open(): Promise<IDBDatabase | null> {
    if (this.db) return this.db;
    this.db = new Promise((resolve) => {
      try {
        const req = globalThis.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { req.result.createObjectStore(DB_STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch { resolve(null); }
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const req = fn(db.transaction(DB_STORE, mode).objectStore(DB_STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      } catch { resolve(undefined); }
    });
  }

  async get(key: string): Promise<StatusEntry | undefined> {
    const v = await this.run('readonly', (s) => s.get(key));
    return (v as StatusEntry | undefined) ?? this.fallback.get(key);
  }

  async set(key: string, entry: StatusEntry): Promise<void> {
    await this.fallback.set(key, entry);
    await this.run('readwrite', (s) => s.put(entry, key));
  }

  async clear(): Promise<void> {
    await this.fallback.clear();
    await this.run('readwrite', (s) => s.clear());
  }
}

export interface ProviderHealth {
  state: ProviderStatus['state'];
  until?: number;
  detail?: string;
  at: number;
}

export interface CacheVerdict {
  cached: boolean | undefined;
  by: ProviderId[];
}

export interface DebridManagerOptions {
  store?: KeyValueStore;
  statuses?: StatusStore;
  makeProvider?: (id: ProviderId, apiKey: string) => DebridProvider;
  now?: () => number;
  onSwitch?: (from: ProviderId, to: ProviderId) => void;
  onHealth?: (id: ProviderId, health: ProviderHealth) => void;
  native?: () => NativeKind;
}

export interface ClientResolved extends ResolvedLink {
  provider?: ProviderId;
  switchedFrom?: ProviderId;
}

export class DebridManager {
  private readonly store: KeyValueStore;
  private readonly statuses: StatusStore;
  private readonly now: () => number;
  private readonly providers = new Map<string, DebridProvider>();
  private health: Partial<Record<ProviderId, ProviderHealth>> = {};
  private readonly resolved = new Map<string, { at: number; value: ClientResolved }>();
  private readonly checks = new Map<string, Promise<void>>();
  private handlers: Pick<DebridManagerOptions, 'onSwitch' | 'onHealth'> = {};

  constructor(private readonly o: DebridManagerOptions = {}) {
    this.store = o.store ?? safeLocal();
    this.statuses = o.statuses ?? new IdbStatusStore();
    this.now = o.now ?? (() => Date.now());
    try { this.health = JSON.parse(this.store.getItem(STATE_KEY) ?? '{}') as typeof this.health; } catch { this.health = {}; }
  }

  setHandlers(h: Pick<DebridManagerOptions, 'onSwitch' | 'onHealth'>): void { this.handlers = h; }

  settings(): DebridSettings { return readSettings(this.store); }

  setKey(id: ProviderId, key: string): void {
    const s = this.settings();
    const trimmed = key.trim();
    if (trimmed) s.keys[id] = trimmed; else delete s.keys[id];
    writeSettings(this.store, s);
    this.providers.delete(id);
    delete this.health[id];
    this.saveHealth();
  }

  setOrder(order: readonly ProviderId[]): void {
    const s = this.settings();
    s.order = normalizeOrder(order);
    writeSettings(this.store, s);
  }

  hasKey(id: ProviderId): boolean { return !!this.settings().keys[id]; }

  hasAny(): boolean { return this.configured().length > 0; }

  private native(): NativeKind { return (this.o.native ?? nativeKind)(); }

  configured(): ProviderId[] {
    const s = this.settings();
    return s.order.filter((id) => !!s.keys[id] && !webBlocked(NEEDS_NATIVE[id], this.native()));
  }

  available(): ProviderId[] {
    const at = this.now();
    return this.configured().filter((id) => {
      const h = this.health[id];
      return !(h && h.state !== 'ok' && h.until !== undefined && h.until > at);
    });
  }

  healthOf(id: ProviderId): ProviderHealth | undefined { return this.health[id]; }

  blockedReason(id: ProviderId): 'no_key' | 'web_unsupported' | null {
    if (!this.hasKey(id)) return 'no_key';
    return webBlocked(NEEDS_NATIVE[id], this.native()) ? 'web_unsupported' : null;
  }

  private saveHealth(): void {
    try { this.store.setItem(STATE_KEY, JSON.stringify(this.health)); } catch {}
  }

  private mark(id: ProviderId, h: Omit<ProviderHealth, 'at'>): void {
    const entry = { ...h, at: this.now() };
    this.health[id] = entry;
    this.saveHealth();
    (this.handlers.onHealth ?? this.o.onHealth)?.(id, entry);
  }

  private provider(id: ProviderId): DebridProvider {
    const key = this.settings().keys[id];
    if (!key) throw new DebridError('no_key', 'account', { state: 'invalid_key' });
    const cacheKey = id;
    let p = this.providers.get(cacheKey);
    if (!p) {
      p = this.o.makeProvider ? this.o.makeProvider(id, key) : defaultProvider(id, key);
      this.providers.set(cacheKey, p);
    }
    return p;
  }

  async refreshStatus(id: ProviderId, signal?: AbortSignal): Promise<ProviderStatus> {
    if (webBlocked(NEEDS_NATIVE[id], this.native())) {
      const st: ProviderStatus = { state: 'unsupported', detail: 'web_unsupported' };
      this.mark(id, st);
      return st;
    }
    const st = await this.provider(id).status(signal);
    if (st.state === 'ok') this.mark(id, { state: 'ok' });
    else this.mark(id, { state: st.state, detail: st.detail, until: st.until ?? (st.state === 'unreachable' ? this.now() + 60_000 : this.now() + 6 * 3600_000) });
    return st;
  }

  private onAccountError(id: ProviderId, err: DebridError): void {
    this.mark(id, { state: err.state ?? 'unreachable', detail: err.code, until: err.until ?? this.now() + 3600_000 });
    this.providers.delete(id);
  }

  private key = (id: ProviderId, hash: string): string => `${id}:${hash}`;

  private async known(id: ProviderId, hash: string): Promise<boolean | undefined> {
    const e = await this.statuses.get(this.key(id, hash));
    if (!e) return undefined;
    const ttl = e.cached ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
    return this.now() - e.at < ttl ? e.cached : undefined;
  }

  async cachedVerdicts(hashes: readonly string[]): Promise<Map<string, CacheVerdict>> {
    const out = new Map<string, CacheVerdict>();
    const ids = this.available();
    for (const raw of hashes) {
      const hash = normalizeHash(raw);
      if (hash === null) continue;
      const by: ProviderId[] = [];
      let anyFalse = false;
      for (const id of ids) {
        const v = await this.known(id, hash);
        if (v === true) by.push(id); else if (v === false) anyFalse = true;
      }
      out.set(hash, { cached: by.length ? true : anyFalse ? false : undefined, by });
    }
    return out;
  }

  async checkCache(hashes: readonly string[], signal?: AbortSignal): Promise<Map<string, CacheVerdict>> {
    const wanted = [...new Set(hashes.map(normalizeHash).filter((h): h is string => h !== null))].slice(0, CHECK_TOP_N);
    await Promise.all(this.available().map(async (id) => {
      const missing: string[] = [];
      for (const h of wanted) if ((await this.known(id, h)) === undefined) missing.push(h);
      if (missing.length === 0) return;
      const flightKey = `${id}:${missing.join(',')}`;
      const running = this.checks.get(flightKey);
      if (running) { await running; return; }
      const work = (async () => {
        try {
          const found = await this.provider(id).checkCache(missing, signal);
          const at = this.now();
          for (const [h, cached] of found) await this.statuses.set(this.key(id, h), { cached, at });
        } catch (err) {
          if (err instanceof DebridError && err.kind === 'account') this.onAccountError(id, err);
        }
      })();
      this.checks.set(flightKey, work);
      try { await work; } finally { this.checks.delete(flightKey); }
    }));
    return this.cachedVerdicts(wanted);
  }

  async recoverShared(copies: readonly ClientCopy[], episode: { season?: number; episode?: number } = {}, signal?: AbortSignal): Promise<ClientResolved> {
    await Promise.all(copies.slice(0, MAX_COPIES_TRIED).map((c) => {
      const key = sourceKeyFor(c, episode);
      return key ? forgetSharedLink(key) : undefined;
    }));
    return this.resolve(copies, episode, signal, { skipShared: true });
  }

  async resolve(
    copies: readonly ClientCopy[],
    episode: { season?: number; episode?: number } = {},
    signal?: AbortSignal,
    options: { skipShared?: boolean; skipPublish?: boolean } = {},
  ): Promise<ClientResolved> {
    const list = copies.filter((c) => normalizeHash(c.infoHash) !== null).slice(0, MAX_COPIES_TRIED + 2);
    if (list.length === 0) throw new DebridError('invalid_hash', 'content');
    const ids = this.available();
    if (ids.length === 0) throw new DebridError(this.configured().length ? 'all_unavailable' : 'no_provider', 'account');
    const memoKey = JSON.stringify([list.map((c) => [c.infoHash, c.fileIdx, c.filename, c.size]), episode]);
    const memo = this.resolved.get(memoKey);
    if (!options.skipShared && memo && this.now() - memo.at < RESOLVE_TTL_MS && memo.value.provider !== undefined && this.available().includes(memo.value.provider)) return memo.value;

    const shared = options.skipShared ? null : await sharedFor(list, episode);
    if (shared) return shared;

    const verdicts = await this.cachedVerdicts(list.map((c) => c.infoHash));
    const cachedIn = (id: ProviderId, c: ClientCopy): boolean => verdicts.get(c.infoHash.toLowerCase())?.by.includes(id) === true;
    const withCache = ids.filter((id) => list.some((c) => cachedIn(id, c)));
    const order = [...withCache, ...ids.filter((id) => !withCache.includes(id))];

    let skipped: ProviderId | undefined;
    let lastErr: unknown = new DebridError('all_failed', 'content');
    for (const id of order) {
      const own = [...list.filter((c) => cachedIn(id, c)), ...list.filter((c) => !cachedIn(id, c))].slice(0, MAX_COPIES_TRIED);
      for (const copy of own) {
        try {
          const hint: FileHint = { fileIdx: copy.fileIdx, filename: copy.filename, size: copy.size, season: episode.season, episode: episode.episode };
          const link = await this.provider(id).resolve(copy.infoHash, hint, signal);
          const sharedKey = sourceKeyFor(copy, episode);
          if (sharedKey && !options.skipPublish && fileMatchesEpisode(link.filename, episode)) void publishSharedLink(sharedKey, link.url);
          if (this.health[id]) { delete this.health[id]; this.saveHealth(); }
          const value: ClientResolved = { ...link, provider: id, ...(skipped ? { switchedFrom: skipped } : {}) };
          if (skipped) (this.handlers.onSwitch ?? this.o.onSwitch)?.(skipped, id);
          this.resolved.set(memoKey, { at: this.now(), value });
          return value;
        } catch (err) {
          lastErr = err;
          if (!(err instanceof DebridError)) continue;
          if (err.code === 'aborted') throw err;
          if (err.kind === 'account') {
            this.onAccountError(id, err);
            skipped ??= id;
            break;
          }
          if (err.kind === 'transient' && err.retryAfterMs && err.retryAfterMs > 0) {
            this.mark(id, { state: 'quota', detail: err.code, until: this.now() + err.retryAfterMs });
            skipped ??= id;
            break;
          }
          if (err.kind === 'unsupported') { skipped ??= id; break; }
        }
      }
    }
    throw lastErr;
  }

  resetCache(): Promise<void> { this.resolved.clear(); return this.statuses.clear(); }
}

async function sharedFor(list: readonly ClientCopy[], episode: { season?: number; episode?: number }): Promise<ClientResolved | null> {
  const keyed = list.slice(0, MAX_COPIES_TRIED).flatMap((copy) => {
    const key = sourceKeyFor(copy, episode);
    return key ? [{ copy, key }] : [];
  });
  if (keyed.length === 0) return null;
  const found = await Promise.all(keyed.map(({ key }) => getSharedLink(key)));
  const i = found.findIndex((link) => link !== null);
  const link = found[i];
  const copy = keyed[i]?.copy;
  if (!link || !copy) return null;
  return { url: link.url, filename: copy.filename ?? '', size: copy.size ?? 0 };
}

function defaultProvider(id: ProviderId, apiKey: string): DebridProvider {
  switch (id) {
    case 'alldebrid': return createAllDebrid({ apiKey, http: createHttp('fetch-first') });
    case 'torbox': return createTorbox({ apiKey, http: createHttp('native-first') });
    default: return createRealDebrid({ apiKey, http: createHttp('native-first') });
  }
}

let shared: DebridManager | null = null;

export function debrid(): DebridManager {
  shared ??= new DebridManager();
  return shared;
}
