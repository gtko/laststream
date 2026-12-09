/* Liste des serveurs de médias (localStorage, sur cet appareil seulement) et index de leurs titres (IndexedDB, mémoire à défaut).
 * Rien n'est synchronisé avec le compte : un jeton Plex ou Jellyfin donne accès à toute la médiathèque. */
import type { IndexedTitle, MediaServer, ServerIndex } from './types';

const SERVERS_KEY = 'ls.mediaServers.v1';
export const MEDIA_SERVERS_CHANGED = 'ls:media-servers-changed';
const DB_NAME = 'ls-media-servers';
const STORE = 'index';

type KV = Pick<Storage, 'getItem' | 'setItem'>;
let storage: KV | null | undefined;
const kv = (): KV | null => {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

/** Tests : stockage des serveurs (null : aucun) et index en mémoire seulement. */
export function setMediaStorage(s: KV | null | undefined): void {
  storage = s;
  memIndex.clear();
  lookups.clear();
  dbPromise = s === undefined ? null : Promise.resolve(null);
}

const isServer = (v: unknown): v is MediaServer => {
  const o = v as Partial<MediaServer> | null;
  return !!o && typeof o.id === 'string' && typeof o.kind === 'string' && ['plex', 'jellyfin', 'emby', 'folder', 'webdav', 'debrid', 'kodi', 'ftp'].includes(o.kind) && typeof o.name === 'string';
};

export function getServers(): MediaServer[] {
  try {
    const raw = JSON.parse(kv()?.getItem(SERVERS_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(isServer).map((x) => ({ ...x, url: x.url || '', token: x.token || '', enabled: x.enabled !== false })) : [];
  } catch {
    return [];
  }
}

function emit(): void {
  try { globalThis.dispatchEvent?.(new Event(MEDIA_SERVERS_CHANGED)); } catch { /* hors navigateur */ }
}

function saveServers(list: MediaServer[]): void {
  try { kv()?.setItem(SERVERS_KEY, JSON.stringify(list)); } catch { /* quota : la liste reste en mémoire jusqu'au rechargement */ }
  emit();
}

export const newServerId = (): string => 'ms-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2));

export function addServer(server: MediaServer): void {
  saveServers([...getServers().filter((x) => x.id !== server.id), server]);
}

export function updateServer(id: string, patch: Partial<MediaServer>): void {
  saveServers(getServers().map((x) => (x.id === id ? { ...x, ...patch, id: x.id, kind: x.kind } : x)));
}

export function removeServer(id: string): void {
  saveServers(getServers().filter((x) => x.id !== id));
  memIndex.delete(id);
  lookups.delete(id);
  void dbOp('readwrite', (st) => st.delete(id));
}

/**
 * Applique l'ordre de la liste unique des Sources : `ids` dans l'ordre voulu (les serveurs absents gardent leur place
 * relative, en fin de liste) et `after` les serveurs rangés sous une extension. N'écrit que si quelque chose change.
 */
export function setServerOrder(ids: readonly string[], after: readonly string[]): void {
  const list = getServers();
  const rank = (s: MediaServer): number => { const i = ids.indexOf(s.id); return i < 0 ? ids.length : i; };
  const next = [...list].sort((a, b) => rank(a) - rank(b)).map((s): MediaServer => {
    const { afterAddons, ...rest } = s;
    return after.includes(s.id) ? { ...rest, afterAddons: true } : afterAddons === undefined ? s : rest;
  });
  const same = next.every((s: MediaServer, i) => s.id === list[i]?.id && !!s.afterAddons === !!list[i]?.afterAddons);
  if (!same) saveServers(next);
}

// ---------- Index ----------

const memIndex = new Map<string, ServerIndex>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function dbOp<T>(mode: IDBTransactionMode, fn: (st: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export async function getIndex(serverId: string): Promise<ServerIndex | null> {
  const hit = memIndex.get(serverId);
  if (hit) return hit;
  const stored = await dbOp<ServerIndex>('readonly', (st) => st.get(serverId) as IDBRequest<ServerIndex>);
  if (stored && Array.isArray(stored.titles)) { memIndex.set(serverId, stored); return stored; }
  return null;
}

export async function saveIndex(index: ServerIndex): Promise<void> {
  memIndex.set(index.serverId, index);
  lookups.delete(index.serverId);
  await dbOp('readwrite', (st) => st.put(index, index.serverId));
  emit();
}

/** Index déjà en mémoire (sans lecture d'IndexedDB) : pour l'affichage des réglages. */
export const cachedIndex = (serverId: string): ServerIndex | null => memIndex.get(serverId) ?? null;

// ---------- Recherche dans l'index ----------

const lookups = new Map<string, Map<string, IndexedTitle>>();

const lookupKeys = (t: Pick<IndexedTitle, 'type' | 'tmdb' | 'imdb' | 'tvdb'>): string[] =>
  [t.tmdb && t.type + ':tmdb:' + t.tmdb, t.imdb && t.type + ':imdb:' + t.imdb, t.tvdb && t.type + ':tvdb:' + t.tvdb].filter((k): k is string => !!k);

/** Fiche du serveur pour un titre (par TMDB, puis IMDb, puis TVDB) ; null si le serveur ne l'a pas. */
export async function findTitle(serverId: string, q: { type: 'movie' | 'tv'; tmdb?: number; imdb?: string; tvdb?: number }): Promise<IndexedTitle | null> {
  let map = lookups.get(serverId);
  if (!map) {
    const index = await getIndex(serverId);
    if (!index) return null;
    map = new Map();
    for (const t of index.titles) for (const k of lookupKeys(t)) if (!map.has(k)) map.set(k, t);
    lookups.set(serverId, map);
  }
  for (const k of lookupKeys(q)) {
    const hit = map.get(k);
    if (hit) return hit;
  }
  return null;
}
