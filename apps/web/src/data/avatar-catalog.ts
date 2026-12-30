import { getBase } from './config';
import { appFetch } from './crossFetch';
import { isValidAvatar, parseColAvatar } from './avatars';
import { userStore } from './userStore';

import './avatars';

interface AvatarFamily { id: string; label: string }

export interface AvatarCollection {
  id: string;
  family: string;
  name: string;
  source: string;
  license: string;
  free: boolean;
  kid: boolean;
  total: number;
  aliases: string[];
  group?: string;
  style?: string;
  previews: string[];
}

export interface Catalog {
  version: string;
  families: AvatarFamily[];
  collections: AvatarCollection[];
  featured: string[];
}

interface CatalogCharacter { id: string; name: string }

export interface CollectionCharacters { id: string; characters: CatalogCharacter[] }

export interface CollectionGroup { id: string; name: string; family: string; styles: AvatarCollection[] }

export interface CharacterHit { colId: string; charId: string; name: string; colName: string }

export interface SearchOptions { kidOnly?: boolean; limit?: number }

export class AvatarCatalogError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'AvatarCatalogError';
    this.code = code;
  }
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const CATALOG_TTL_MS = 60 * 60 * 1000;
const CATALOG_KEY = 'laststream.avatars.catalog';
const RECENT_MAX = 12;
const SUGGEST_MAX = 12;
const CONCURRENCY = 6;
const MIN_QUERY = 2;
const MIN_TITLE_KEY = 3;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);
const idList = (v: unknown): string[] => strList(v).filter((x) => ID_RE.test(x));

export function normalizeText(raw: string): string {
  return raw.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function normalizeCollection(raw: unknown): AvatarCollection | null {
  const o = obj(raw);
  if (!o) return null;
  const id = str(o.id);
  if (!ID_RE.test(id) || !str(o.name)) return null;
  const group = str(o.group);
  const style = str(o.style);
  return {
    id,
    family: str(o.family),
    name: str(o.name),
    source: str(o.source),
    license: str(o.license),
    free: o.free === true,
    kid: o.kid === true,
    total: typeof o.total === 'number' && Number.isFinite(o.total) ? o.total : 0,
    aliases: strList(o.aliases),
    ...(group ? { group } : {}),
    ...(style ? { style } : {}),
    previews: idList(o.previews).slice(0, 8),
  };
}

function normalizeCatalog(raw: unknown): Catalog | null {
  const o = obj(raw);
  if (!o || !Array.isArray(o.families) || !Array.isArray(o.collections)) return null;
  const families = o.families.flatMap((f): AvatarFamily[] => {
    const x = obj(f);
    return x && str(x.id) && str(x.label) ? [{ id: str(x.id), label: str(x.label) }] : [];
  });
  const collections = o.collections.flatMap((c): AvatarCollection[] => {
    const n = normalizeCollection(c);
    return n ? [n] : [];
  });
  return {
    version: str(o.version),
    families,
    collections,
    featured: strList(o.featured).filter((v) => parseColAvatar(v) !== null),
  };
}

async function getJson(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await appFetch(url);
  } catch {
    throw new AvatarCatalogError('offline');
  }
  if (!res.ok) throw new AvatarCatalogError('http_' + res.status);
  try {
    return await res.json();
  } catch {
    throw new AvatarCatalogError('bad_json');
  }
}

function readSession(key: string): unknown {
  try {
    return JSON.parse(globalThis.sessionStorage?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function writeSession(key: string, value: unknown): void {
  try {
    globalThis.sessionStorage?.setItem(key, JSON.stringify(value));
  } catch {
  }
}

let catalogMem: { base: string; at: number; data: Catalog } | null = null;
let catalogPending: { base: string; promise: Promise<Catalog> } | null = null;
const collectionMem = new Map<string, Promise<CollectionCharacters>>();

function freshCatalog(base: string): Catalog | null {
  const now = Date.now();
  if (catalogMem && catalogMem.base === base && now - catalogMem.at >= 0 && now - catalogMem.at < CATALOG_TTL_MS) return catalogMem.data;
  const s = obj(readSession(CATALOG_KEY));
  if (s && s.base === base && typeof s.at === 'number' && now - s.at >= 0 && now - s.at < CATALOG_TTL_MS) {
    const data = normalizeCatalog(s.data);
    if (data) {
      catalogMem = { base, at: s.at, data };
      return data;
    }
  }
  return null;
}

export function loadCatalog(): Promise<Catalog> {
  const base = getBase();
  if (!base) return Promise.reject(new AvatarCatalogError('not_configured'));
  const fresh = freshCatalog(base);
  if (fresh) return Promise.resolve(fresh);
  if (catalogPending && catalogPending.base === base) return catalogPending.promise;
  const promise: Promise<Catalog> = getJson(base + '/avatars/catalog.json')
    .then((raw) => {
      const data = normalizeCatalog(raw);
      if (!data) throw new AvatarCatalogError('bad_catalog');
      const at = Date.now();
      catalogMem = { base, at, data };
      writeSession(CATALOG_KEY, { base, at, data });
      return data;
    })
    .finally(() => {
      if (catalogPending?.promise === promise) catalogPending = null;
    });
  catalogPending = { base, promise };
  return promise;
}

export function loadCollection(colId: string): Promise<CollectionCharacters> {
  const base = getBase();
  if (!base) return Promise.reject(new AvatarCatalogError('not_configured'));
  if (!ID_RE.test(colId)) return Promise.reject(new AvatarCatalogError('invalid_id'));
  const key = base + '|' + colId;
  const hit = collectionMem.get(key);
  if (hit) return hit;
  const promise = getJson(base + '/avatars/c/' + colId + '.json').then((raw): CollectionCharacters => {
    const o = obj(raw);
    if (!o || !Array.isArray(o.characters)) throw new AvatarCatalogError('bad_collection');
    const characters = o.characters.flatMap((c): CatalogCharacter[] => {
      const x = obj(c);
      return x && ID_RE.test(str(x.id)) && str(x.name) ? [{ id: str(x.id), name: str(x.name) }] : [];
    });
    return { id: colId, characters };
  });
  collectionMem.set(key, promise);
  promise.catch(() => collectionMem.delete(key));
  return promise;
}

export function resetAvatarCatalog(): void {
  catalogMem = null;
  catalogPending = null;
  collectionMem.clear();
  try {
    globalThis.sessionStorage?.removeItem(CATALOG_KEY);
  } catch {
  }
}

export function avatarImageUrl(colId: string, charId: string): string {
  const base = getBase();
  if (!base || !ID_RE.test(colId) || !ID_RE.test(charId)) return '';
  return base + '/avatars/i/' + colId + '/' + charId + '.webp';
}

export function groupCollections(cat: Catalog): CollectionGroup[] {
  const groups = new Map<string, CollectionGroup>();
  for (const c of cat.collections) {
    const key = c.group ? 'group:' + c.group : 'col:' + c.id;
    let g = groups.get(key);
    if (!g) {
      g = { id: c.group || c.id, name: c.name, family: c.family, styles: [] };
      groups.set(key, g);
    }
    g.styles.push(c);
  }
  return [...groups.values()];
}

export function kidCollections(cat: Catalog): AvatarCollection[] {
  return cat.collections.filter((c) => c.kid);
}

export function isKidAllowed(cat: Catalog, value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true;
  const col = parseColAvatar(value);
  if (!col) return isValidAvatar(value);
  return cat.collections.some((c) => c.id === col.colId && c.kid);
}

const recentKey = (profileId: string): string => 'laststream.avatars.recent.' + profileId;

export function recentAvatars(profileId: string): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(recentKey(profileId));
    if (!raw) return [];
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((v): v is string => typeof v === 'string' && isValidAvatar(v)).slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

export function pushRecentAvatar(profileId: string, value: string): void {
  if (!isValidAvatar(value)) return;
  try {
    const next = [value, ...recentAvatars(profileId).filter((v) => v !== value)].slice(0, RECENT_MAX);
    globalThis.localStorage?.setItem(recentKey(profileId), JSON.stringify(next));
  } catch {
  }
}

function nameScore(keys: string[], q: string, substring: boolean): number {
  if (keys.some((k) => k.startsWith(q))) return 0;
  if (keys.some((k) => (' ' + k).includes(' ' + q))) return 1;
  if (substring && keys.some((k) => k.includes(q))) return 2;
  return -1;
}

const collectionKeys = (c: AvatarCollection): string[] => [c.name, ...c.aliases].map(normalizeText).filter((k) => k !== '');

export function searchCatalog(cat: Catalog, query: string, opts: SearchOptions = {}): AvatarCollection[] {
  const q = normalizeText(query);
  if (q.length < MIN_QUERY) return [];
  const scored: { c: AvatarCollection; score: number }[] = [];
  for (const c of cat.collections) {
    if (opts.kidOnly && !c.kid) continue;
    const score = nameScore(collectionKeys(c), q, true);
    if (score >= 0) scored.push({ c, score });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, opts.limit ?? 30).map((x) => x.c);
}

export async function searchCharacters(cat: Catalog, query: string, limit = 60): Promise<CharacterHit[]> {
  const q = normalizeText(query);
  if (q.length < MIN_QUERY || limit <= 0) return [];
  const byName = cat.collections.map((c) => ({ c, named: nameScore(collectionKeys(c), q, false) >= 0 }));
  const ordered = [...byName.filter((x) => x.named), ...byName.filter((x) => !x.named)];
  const hits: CharacterHit[] = [];
  for (let i = 0; i < ordered.length && hits.length < limit; i += CONCURRENCY) {
    const batch = ordered.slice(i, i + CONCURRENCY);
    const loaded = await Promise.all(batch.map(({ c }) => loadCollection(c.id).catch(() => null)));
    loaded.forEach((data, k) => {
      const entry = batch[k];
      if (!data || !entry) return;
      const { c, named } = entry;
      for (const ch of data.characters) {
        if (hits.length >= limit) break;
        if (named || normalizeText(ch.name).includes(q)) hits.push({ colId: c.id, charId: ch.id, name: ch.name, colName: c.name });
      }
    });
  }
  return hits;
}

export function suggestFromWatching(cat: Catalog, titles: string[]): { colId: string; charId: string }[] {
  const keysOf = cat.collections.map((c) => ({ c, keys: collectionKeys(c).filter((k) => k.length >= MIN_TITLE_KEY) }));
  const matched: AvatarCollection[] = [];
  const seen = new Set<string>();
  for (const raw of titles) {
    const t = ' ' + normalizeText(raw) + ' ';
    if (t.trim() === '') continue;
    for (const { c, keys } of keysOf) {
      if (seen.has(c.id)) continue;
      if (keys.some((k) => t.includes(' ' + k + ' '))) {
        seen.add(c.id);
        matched.push(c);
      }
    }
  }
  const out: { colId: string; charId: string }[] = [];
  const used = new Set<string>();
  const rounds = Math.max(0, ...matched.map((c) => c.previews.length));
  for (let i = 0; i < rounds && out.length < SUGGEST_MAX; i += 1) {
    for (const c of matched) {
      const charId = c.previews[i];
      if (!charId || used.has(c.id + ':' + charId)) continue;
      used.add(c.id + ':' + charId);
      out.push({ colId: c.id, charId });
      if (out.length >= SUGGEST_MAX) break;
    }
  }
  return out;
}

export async function watchingTitles(): Promise<string[]> {
  try {
    const cont = userStore.continueWatching(20).map((e) => e.title);
    const lib = [...userStore.getLibrary()].sort((a, b) => b.addedAt - a.addedAt).slice(0, 30).map((e) => e.title);
    return [...new Set([...cont, ...lib].map((t) => (t ?? '').trim()).filter((t) => t !== ''))];
  } catch {
    return [];
  }
}
