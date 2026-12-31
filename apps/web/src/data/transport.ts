import { appFetch } from './crossFetch';
import { LastAddonError } from './errors';
import { t } from '../i18n';

export const DEFAULT_TTL_MS = 10 * 60 * 1000;
export const MIN_TTL_MS = 5 * 60 * 1000;
export const MAX_IN_FLIGHT = 6;
export const REQUEST_TIMEOUT_MS = 20_000;
const SESSION_PREFIX = 'laststream.cache:';
const SESSION_MAX_CHARS = 150_000;

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

const MEMORY_MAX = 250;
const memory = new Map<string, CacheEntry>();

function keep(key: string, entry: CacheEntry): void {
  memory.delete(key);
  memory.set(key, entry);
  for (const oldest of memory.keys()) {
    if (memory.size <= MEMORY_MAX) break;
    memory.delete(oldest);
  }
}

const inflight = new Map<string, Promise<unknown>>();

function readSession(key: string): CacheEntry | undefined {
  try {
    const raw = globalThis.sessionStorage?.getItem(SESSION_PREFIX + key);
    if (!raw) return undefined;
    const entry = JSON.parse(raw) as CacheEntry | null;
    return typeof entry?.expiresAt === 'number' ? entry : undefined;
  } catch {
    return undefined;
  }
}

function writeSession(key: string, entry: CacheEntry): void {
  try {
    const text = JSON.stringify(entry);
    if (text.length <= SESSION_MAX_CHARS) globalThis.sessionStorage?.setItem(SESSION_PREFIX + key, text);
  } catch {
  }
}

export const isUncacheable = (key: string): boolean => /\/lt\/tv\/hls(\?|$)/.test(key);

export function cachedRequest<T>(key: string, load: () => Promise<T>, ttlMs: number = DEFAULT_TTL_MS): Promise<T> {
  if (isUncacheable(key)) return new Promise<T>((resolve) => resolve(load()));
  const entry = memory.get(key) ?? readSession(key);
  if (entry && entry.expiresAt > Date.now()) {
    keep(key, entry);
    return Promise.resolve(entry.value as T);
  }
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;

  const lifetime = Math.max(ttlMs, MIN_TTL_MS);
  const request = new Promise<T>((resolve) => resolve(load()))
    .then((value) => {
      const fresh: CacheEntry = { value, expiresAt: Date.now() + lifetime };
      keep(key, fresh);
      writeSession(key, fresh);
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, request);
  return request;
}

export function clearCache(): void {
  memory.clear();
  inflight.clear();
  void clearFicheStore();
  try {
    const storage = globalThis.sessionStorage;
    if (!storage) return;
    for (let i = storage.length - 1; i >= 0; i -= 1) {
      const k = storage.key(i);
      if (k?.startsWith(SESSION_PREFIX)) storage.removeItem(k);
    }
  } catch {
  }
}

let active = 0;
const waiting: Array<() => void> = [];

export const inFlightCount = (): number => active;

function acquire(): Promise<void> {
  if (active < MAX_IN_FLIGHT) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else active -= 1;
}

export async function limited<T>(task: () => Promise<T>): Promise<T> {
  await acquire();
  try {
    return await task();
  } finally {
    release();
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function readErrorBody(response: Response): Promise<{ code?: string; issues?: string[] }> {
  try {
    const body = (await response.json()) as { error?: unknown; issues?: unknown } | null;
    return {
      code: typeof body?.error === 'string' ? body.error : undefined,
      issues: Array.isArray(body?.issues) ? body.issues.filter((i): i is string => typeof i === 'string') : undefined,
    };
  } catch {
    return {};
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

async function send(url: string, options: RequestOptions = {}): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const attempt = async (): Promise<Response> => {
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    const gone = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(Object.assign(new Error(t('Requête annulée')), { name: 'AbortError' })), { once: true });
    });
    const timer = setTimeout(abort, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    try {
      return await Promise.race([appFetch(url, { method, headers, body, signal: controller.signal }), gone]);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
    }
  };

  const once = async (): Promise<Response> => {
    try {
      return await limited(attempt);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new LastAddonError('network', t('lastAddon est injoignable.'));
    }
  };

  let response = await once();
  for (let attempt = 0; response.status === 429 && attempt < 3; attempt += 1) {
    const retry = Number(response.headers.get('retry-after'));
    await sleep(Number.isFinite(retry) && retry > 0 ? Math.min(retry, 10) * 1000 : 1500 * 2 ** attempt);
    response = await once();
  }
  return response;
}

async function httpError(response: Response): Promise<LastAddonError> {
  const { code, issues } = await readErrorBody(response);
  return new LastAddonError('http', `${t('lastAddon a répondu HTTP {status}.', { status: response.status })}`, { status: response.status, code, issues });
}

async function parseJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new LastAddonError('invalid_response', t('Réponse lastAddon illisible.'));
  }
}

export async function requestJson<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(url, options);
  if (!response.ok) throw await httpError(response);
  return parseJson<T>(response);
}

export const isFicheUrl = (url: string): boolean => /\/lt\/(tmdb|mdblist|tvdb)\//.test(url);

const FICHE_DB = 'laststream.fiches';
const FICHE_STORE = 'entries';
const FICHE_MEMORY_MAX = 200;

interface FicheEntry {
  etag: string;
  body: unknown;
}

const ficheMemory = new Map<string, FicheEntry>();
let ficheDb: Promise<IDBDatabase | null> | null = null;

function openFicheDb(): Promise<IDBDatabase | null> {
  if (!ficheDb) {
    ficheDb = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const factory = globalThis.indexedDB;
        if (!factory) {
          resolve(null);
          return;
        }
        const req = factory.open(FICHE_DB, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(FICHE_STORE)) req.result.createObjectStore(FICHE_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return ficheDb;
}

async function ficheStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openFicheDb();
  if (!db) throw new Error('indexeddb-indisponible');
  return new Promise<T>((resolve, reject) => {
    const req = run(db.transaction(FICHE_STORE, mode).objectStore(FICHE_STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readFiche(url: string): Promise<FicheEntry | undefined> {
  try {
    const stored = await ficheStore<FicheEntry | undefined>('readonly', (s) => s.get(url));
    if (stored) return stored;
  } catch {
  }
  return ficheMemory.get(url);
}

async function writeFiche(url: string, entry: FicheEntry): Promise<void> {
  try {
    await ficheStore('readwrite', (s) => s.put(entry, url));
  } catch {
    ficheMemory.delete(url);
    ficheMemory.set(url, entry);
    const oldest = ficheMemory.keys().next().value;
    if (ficheMemory.size > FICHE_MEMORY_MAX && oldest !== undefined) ficheMemory.delete(oldest);
  }
}

async function clearFicheStore(): Promise<void> {
  ficheMemory.clear();
  try {
    await ficheStore('readwrite', (s) => s.clear());
  } catch {
  }
}

export async function requestFiche<T>(url: string): Promise<T> {
  const stored = await readFiche(url);
  const response = await send(url, stored ? { headers: { 'if-none-match': stored.etag } } : {});
  if (response.status === 304 && stored) return stored.body as T;
  if (!response.ok) throw await httpError(response);
  const body = await parseJson<T>(response);
  const etag = response.headers.get('etag');
  if (etag) void writeFiche(url, { etag, body });
  return body;
}
