import { isFullyWatched, type SeenStore } from './seen';
import { userStore } from './userStore';
import { isAnime } from './anime';
import { t as tr } from '../i18n';

export interface HiddenEntry {
  key: string;
  title: string;
  poster: string;
  addedAt: number;
}

export const DERIVED_KEYS = ['anime', 'kdrama', 'bollywood', 'chinese', 'telenovela', 'classics'] as const;
export type DerivedKey = (typeof DERIVED_KEYS)[number];
export type GenreKey = number | DerivedKey;

export interface HomeFilters {
  hidden: HiddenEntry[];
  genres: GenreKey[];
  completed: string[];
}

export interface ItemFacts {
  genreIds?: number[];
  originalLanguage?: string;
  originCountry?: string[];
  date?: string;
}

export interface HomeItemLike extends ItemFacts {
  key?: string;
  type: 'movie' | 'tv';
  id: number;
}

export const GENRE_OPTIONS: ReadonlyArray<{ label: string; ids: GenreKey[] }> = [
  { label: tr('Action'), ids: [28, 10759] },
  { label: tr('Aventure'), ids: [12] },
  { label: tr('Animation'), ids: [16] },
  { label: tr('Anime'), ids: ['anime'] },
  { label: tr('Comédie'), ids: [35] },
  { label: tr('Crime'), ids: [80] },
  { label: tr('Documentaire'), ids: [99] },
  { label: tr('Drame'), ids: [18] },
  { label: tr('Familial'), ids: [10751] },
  { label: tr('Enfants'), ids: [10762] },
  { label: tr('Fantastique'), ids: [14] },
  { label: tr('Histoire'), ids: [36] },
  { label: tr('Horreur'), ids: [27] },
  { label: tr('Musique'), ids: [10402] },
  { label: tr('Mystère'), ids: [9648] },
  { label: tr('Romance'), ids: [10749] },
  { label: tr('Science-fiction'), ids: [878, 10765] },
  { label: tr('Guerre et politique'), ids: [10752, 10768] },
  { label: tr('Thriller'), ids: [53] },
  { label: tr('Western'), ids: [37] },
  { label: tr('Téléfilm'), ids: [10770] },
  { label: tr('Feuilleton'), ids: [10766] },
  { label: tr('Télénovelas'), ids: ['telenovela'] },
  { label: tr('Talk-show'), ids: [10767] },
  { label: tr('Téléréalité'), ids: [10764] },
  { label: tr('Actualités'), ids: [10763] },
  { label: 'K-drama', ids: ['kdrama'] },
  { label: tr('Bollywood (cinéma indien)'), ids: ['bollywood'] },
  { label: tr('Cinéma chinois'), ids: ['chinese'] },
  { label: tr('Classiques (avant 1980)'), ids: ['classics'] },
];

const isDerivedKey = (g: unknown): g is DerivedKey => typeof g === 'string' && (DERIVED_KEYS as readonly string[]).includes(g);
export const isGenreKey = (g: unknown): g is GenreKey => (typeof g === 'number' && Number.isInteger(g)) || isDerivedKey(g);

const INDIAN_LANGUAGES: readonly string[] = ['hi', 'ta', 'te', 'ml', 'kn'];
const CHINESE_LANGUAGES: readonly string[] = ['zh', 'cn'];
const TELENOVELA_LANGUAGES: readonly string[] = ['es', 'pt'];

const yearOf = (date: string | undefined): number | null => {
  const m = /^(\d{4})-/.exec(date ?? '');
  return m ? Number(m[1]) : null;
};

const DERIVED: Record<DerivedKey, (it: ItemFacts) => boolean> = {
  anime: isAnime,
  kdrama: (it) => it.originalLanguage === 'ko',
  bollywood: (it) => INDIAN_LANGUAGES.includes(it.originalLanguage ?? ''),
  chinese: (it) => CHINESE_LANGUAGES.includes(it.originalLanguage ?? ''),
  telenovela: (it) => (it.genreIds ?? []).includes(10766) && TELENOVELA_LANGUAGES.includes(it.originalLanguage ?? ''),
  classics: (it) => {
    const year = yearOf(it.date);
    return year !== null && year < 1980;
  },
};

const sortGenres = (list: GenreKey[]): GenreKey[] => [...list].sort((a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'number') return -1;
  if (typeof b === 'number') return 1;
  return a.localeCompare(b);
});

export const HOME_FILTERS_KEY_PREFIX = 'laststream.homeFilters.';
export const MAX_CHUNKS = 12;
export const CHUNK_MAX_BYTES = 3500;
export const SYNC_DELAY_MS = 600;
const TITLE_MAX = 60;
const POSTER_MAX = 40;
const KEY_RE = /^(movie|tv):\d+$/;

export const EMPTY_FILTERS: HomeFilters = { hidden: [], genres: [], completed: [] };

const listeners = new Set<() => void>();
export function onHomeChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function notifyHomeChange(): void {
  listeners.forEach((fn) => fn());
}

export type Pusher = (profileId: string, settings: Record<string, unknown>) => Promise<boolean> | boolean | void;
let pusher: Pusher | null = null;
export function setFiltersPusher(fn: Pusher | null): void {
  pusher = fn;
}

export interface HiddenBackend {
  load(profileId: string): Promise<HiddenEntry[]>;
  put(profileId: string, entries: HiddenEntry[]): Promise<boolean>;
  remove(profileId: string, keys: string[]): Promise<boolean>;
}
export const SERVER_HIDDEN_MAX = 20_000;
export const SERVER_BATCH = 500;
let hiddenBackend: HiddenBackend | null = null;
let serverReady: string | null = null;
export function setHiddenBackend(b: HiddenBackend | null): void {
  hiddenBackend = b;
  serverReady = null;
  cache = null;
}
export const hiddenOnServer = (): boolean => hiddenBackend !== null && serverReady !== null && serverReady === profileId();

const encoder = new TextEncoder();
export const byteSize = (value: unknown): number => encoder.encode(JSON.stringify(value) ?? 'null').length;

export function chunkItems(items: readonly unknown[]): unknown[][] {
  const out: unknown[][] = [];
  let cur: unknown[] = [];
  for (const it of items) {
    if (cur.length && byteSize([...cur, it]) > CHUNK_MAX_BYTES) {
      out.push(cur);
      cur = [];
    }
    cur.push(it);
  }
  if (cur.length) out.push(cur);
  return out;
}

export const fitsChunks = (items: readonly unknown[]): boolean => chunkItems(items).length <= MAX_CHUNKS;

function splitChunks(items: readonly unknown[], name: string): unknown[][] {
  const parts = chunkItems(items);
  if (parts.length > MAX_CHUNKS) {
    console.warn(`[laststream] réglages de l’accueil : « ${name} » tient en ${parts.length} morceaux (${MAX_CHUNKS} au plus) ; le surplus n’est pas envoyé au compte.`);
  }
  return parts.slice(0, MAX_CHUNKS);
}

const profileId = (): string => userStore.currentProfile().id;

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const isHiddenEntry = (x: unknown): x is HiddenEntry => {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  return typeof r.key === 'string' && KEY_RE.test(r.key) && typeof r.title === 'string' && typeof r.poster === 'string' && typeof r.addedAt === 'number';
};

export function normalizeFilters(raw: unknown): HomeFilters {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const hidden = Array.isArray(r.hidden) ? r.hidden.filter(isHiddenEntry) : [];
  const genres = Array.isArray(r.genres) ? [...new Set(r.genres.filter(isGenreKey))] : [];
  const completed = Array.isArray(r.completed) ? [...new Set(r.completed.filter((k): k is string => typeof k === 'string' && /^tv:\d+$/.test(k)))] : [];
  return { hidden, genres, completed };
}

function readLocal(id: string): HomeFilters {
  try {
    const raw = storage()?.getItem(HOME_FILTERS_KEY_PREFIX + id);
    return raw ? normalizeFilters(JSON.parse(raw)) : EMPTY_FILTERS;
  } catch {
    return EMPTY_FILTERS;
  }
}

function writeLocal(id: string, f: HomeFilters): void {
  try {
    storage()?.setItem(HOME_FILTERS_KEY_PREFIX + id, JSON.stringify(serverReady === id ? { ...f, hidden: [] } : f));
  } catch {
  }
}

let cache: { id: string; f: HomeFilters } | null = null;

export function currentFilters(): HomeFilters {
  const id = profileId();
  if (!cache || cache.id !== id) cache = { id, f: readLocal(id) };
  return cache.f;
}

export function resetFiltersCache(): void {
  cache = null;
  serverReady = null;
  hiddenBackend = null;
  pendingTimers.forEach((t) => clearTimeout(t));
  pendingTimers.clear();
  pendingState.clear();
  accountKeys.clear();
}

const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingState = new Map<string, HomeFilters>();
const accountKeys = new Map<string, Record<string, string>>();

const jsonOf = (v: unknown): string => JSON.stringify(v) ?? 'null';

export function changedSettings(id: string, f: HomeFilters): Record<string, unknown> {
  const packed = packFilters(f, serverReady !== id);
  const known = accountKeys.get(id);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(packed)) {
    if (!known || known[k] !== jsonOf(v)) out[k] = v;
  }
  accountKeys.set(id, Object.fromEntries(Object.entries(packed).map(([k, v]) => [k, jsonOf(v)])));
  return out;
}

function send(id: string, settings: Record<string, unknown>): void {
  if (!pusher || !Object.keys(settings).length) return;
  Promise.resolve(pusher(id, settings)).then(
    (ok) => { if (ok === false) accountKeys.delete(id); },
    () => { accountKeys.delete(id); },
  );
}

function schedule(id: string, f: HomeFilters): void {
  pendingState.set(id, f);
  const t = pendingTimers.get(id);
  if (t) clearTimeout(t);
  pendingTimers.set(id, setTimeout(() => flushSync(id), SYNC_DELAY_MS));
}

export function flushSync(id?: string): void {
  for (const pid of id ? [id] : [...pendingState.keys()]) {
    const t = pendingTimers.get(pid);
    if (t) clearTimeout(t);
    pendingTimers.delete(pid);
    const f = pendingState.get(pid);
    pendingState.delete(pid);
    if (f && pusher) send(pid, changedSettings(pid, f));
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => flushSync());
}

function save(id: string, f: HomeFilters): void {
  cache = { id, f };
  writeLocal(id, f);
  schedule(id, f);
  notifyHomeChange();
}

const batches = <T>(items: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += SERVER_BATCH) out.push(items.slice(i, i + SERVER_BATCH));
  return out;
};

let serverRetryMs = 4000;
export function setServerRetryDelay(ms: number): void {
  serverRetryMs = ms;
}

let serverQueue: Promise<unknown> = Promise.resolve();
function enqueue(task: () => Promise<boolean>): void {
  const run = async (): Promise<void> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (await task()) return;
      } catch {}
      if (attempt === 0) await new Promise((r) => setTimeout(r, serverRetryMs));
    }
    console.warn('[laststream] titres masqués : l’envoi au compte a échoué.');
  };
  serverQueue = serverQueue.then(run, run);
}
export const hiddenIdle = (): Promise<unknown> => serverQueue;

function serverPut(id: string, entries: readonly HiddenEntry[]): void {
  const backend = hiddenBackend;
  if (!backend) return;
  for (const part of batches(entries)) enqueue(() => backend.put(id, part));
}

function serverRemove(id: string, keys: readonly string[]): void {
  const backend = hiddenBackend;
  if (!backend) return;
  for (const part of batches(keys)) enqueue(() => backend.remove(id, part));
}

export async function loadServerHidden(id: string): Promise<boolean> {
  const backend = hiddenBackend;
  if (!backend) return false;
  let remote: HiddenEntry[];
  try {
    remote = await backend.load(id);
  } catch {
    return false;
  }
  const local = readLocal(id);
  const have = new Set(remote.map((h) => h.key));
  const extra = local.hidden.filter((h) => !have.has(h.key));
  const all = [...remote, ...extra].sort((a, b) => a.addedAt - b.addedAt);
  serverReady = id;
  cache = { id, f: { ...local, hidden: all } };
  writeLocal(id, cache.f);
  if (extra.length) serverPut(id, extra);
  notifyHomeChange();
  return true;
}

export function hideTitle(entry: { key: string; title: string; poster?: string }): boolean {
  const id = profileId();
  const f = currentFilters();
  if (f.hidden.some((h) => h.key === entry.key)) return true;
  if (!KEY_RE.test(entry.key)) return false;
  const hiddenEntry: HiddenEntry = { key: entry.key, title: entry.title.slice(0, TITLE_MAX), poster: (entry.poster ?? '').slice(0, POSTER_MAX), addedAt: Date.now() };
  const next = { ...f, hidden: [...f.hidden, hiddenEntry] };
  if (hiddenOnServer()) {
    if (next.hidden.length > SERVER_HIDDEN_MAX) return false;
    save(id, next);
    serverPut(id, [hiddenEntry]);
    return true;
  }
  if (!fitsCapacity(next)) return false;
  save(id, next);
  return true;
}

export const fitsCapacity = (f: HomeFilters): boolean => fitsChunks(f.hidden) && fitsChunks(f.completed);

export const hiddenTitles = (): readonly HiddenEntry[] => currentFilters().hidden;

export function unhideTitles(keys: Iterable<string>): HiddenEntry[] {
  const f = currentFilters();
  const want = new Set(keys);
  const removed = f.hidden.filter((h) => want.has(h.key));
  if (removed.length) {
    save(profileId(), { ...f, hidden: f.hidden.filter((h) => !want.has(h.key)) });
    if (hiddenOnServer()) serverRemove(profileId(), removed.map((h) => h.key));
  }
  return removed;
}

export function restoreHidden(entries: readonly HiddenEntry[]): boolean {
  const f = currentFilters();
  const have = new Set(f.hidden.map((h) => h.key));
  const back = entries.filter((h) => KEY_RE.test(h.key) && !have.has(h.key));
  if (!back.length) return true;
  const next = { ...f, hidden: [...f.hidden, ...back].sort((a, b) => a.addedAt - b.addedAt) };
  if (hiddenOnServer()) {
    if (next.hidden.length > SERVER_HIDDEN_MAX) return false;
    save(profileId(), next);
    serverPut(profileId(), back);
    return true;
  }
  if (!fitsCapacity(next)) return false;
  save(profileId(), next);
  return true;
}

export function unhideTitle(key: string): HiddenEntry | null {
  return unhideTitles([key])[0] ?? null;
}

export const isHiddenKey = (key: string): boolean => currentFilters().hidden.some((h) => h.key === key);

export function setGenreBanned(ids: GenreKey[], banned: boolean): void {
  const f = currentFilters();
  const keys = ids.filter(isGenreKey);
  const genres = banned ? [...new Set([...f.genres, ...keys])] : f.genres.filter((g) => !keys.includes(g));
  save(profileId(), { ...f, genres });
}

export const bannedGenreIds = (): Set<GenreKey> => new Set(currentFilters().genres);

export function isBannedGenre(item: ItemFacts, banned: ReadonlySet<GenreKey> = bannedGenreIds()): boolean {
  const ids = item.genreIds ?? [];
  for (const g of banned) {
    if (typeof g === 'number' ? ids.includes(g) : DERIVED[g](item)) return true;
  }
  return false;
}

export function homeFacts(raw: Record<string, unknown>): ItemFacts & { genreIds: number[] } {
  return {
    genreIds: Array.isArray(raw.genre_ids) ? raw.genre_ids.filter((g): g is number => typeof g === 'number') : [],
    originalLanguage: typeof raw.original_language === 'string' ? raw.original_language : undefined,
    originCountry: Array.isArray(raw.origin_country) ? raw.origin_country.filter((c): c is string => typeof c === 'string') : undefined,
    date: String(raw.release_date || raw.first_air_date || ''),
  };
}

export function setSeriesCompleted(key: string, on: boolean): void {
  if (!/^tv:\d+$/.test(key)) return;
  const f = currentFilters();
  if (f.completed.includes(key) === on) return;
  save(profileId(), { ...f, completed: on ? [...f.completed, key] : f.completed.filter((k) => k !== key) });
}

export function homeVisibility(store: SeenStore, f: HomeFilters): (item: HomeItemLike) => boolean {
  const hidden = new Set(f.hidden.map((h) => h.key));
  const banned = new Set(f.genres);
  const completed = new Set(f.completed);
  return (item) => {
    const key = item.key ?? `${item.type}:${item.id}`;
    if (hidden.has(key) || isBannedGenre(item, banned)) return false;
    return !isFullyWatched({ type: item.type, id: item.id, key }, store, completed);
  };
}

export function keepVisible<T extends HomeItemLike>(items: readonly T[] | null | undefined): T[] {
  if (!items || !items.length) return [];
  const visible = homeVisibility(userStore, currentFilters());
  const owns = ownedFilter?.() ?? null;
  return items.filter((it) => visible(it) && (!owns || owns(it.key ?? `${it.type}:${it.id}`)));
}

let ownedFilter: (() => ((key: string) => boolean) | null) | null = null;
export function setOwnedFilter(fn: typeof ownedFilter): void { ownedFilter = fn; }

function putChunks(out: Record<string, unknown>, name: string, items: readonly unknown[]): void {
  const parts = splitChunks(items, name);
  out[name] = parts.length;
  for (let k = 0; k < MAX_CHUNKS; k++) out[name + k] = parts[k] ?? null;
}

function readChunks(settings: Record<string, unknown>, name: string): unknown[] {
  const n = settings[name];
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return [];
  const out: unknown[] = [];
  for (let k = 0; k < Math.min(n, MAX_CHUNKS); k++) {
    const c = settings[name + k];
    if (Array.isArray(c)) out.push(...c);
  }
  return out;
}

export function packFilters(f: HomeFilters, withHidden = true): Record<string, unknown> {
  const out: Record<string, unknown> = { homeGenres: f.genres };
  if (withHidden) putChunks(out, 'homeHidden', f.hidden);
  putChunks(out, 'homeCompleted', f.completed);
  return out;
}

export function unpackFilters(settings: Record<string, unknown> | null | undefined): HomeFilters | null {
  if (!settings) return null;
  if (!['homeGenres', 'homeHidden', 'homeCompleted'].some((k) => settings[k] !== undefined && settings[k] !== null)) return null;
  return normalizeFilters({
    genres: settings.homeGenres,
    hidden: readChunks(settings, 'homeHidden'),
    completed: readChunks(settings, 'homeCompleted'),
  });
}

const hasAny = (f: HomeFilters): boolean => f.hidden.length > 0 || f.genres.length > 0 || f.completed.length > 0;

const canonical = (f: HomeFilters): string => jsonOf({
  h: [...f.hidden].sort((a, b) => a.key.localeCompare(b.key)),
  g: sortGenres(f.genres),
  c: [...f.completed].sort(),
});

export const sameFilters = (a: HomeFilters, b: HomeFilters): boolean => canonical(a) === canonical(b);

export function mergeFilters(a: HomeFilters, b: HomeFilters): HomeFilters {
  const byKey = new Map<string, HiddenEntry>();
  for (const h of [...a.hidden, ...b.hidden]) {
    const cur = byKey.get(h.key);
    if (!cur || h.addedAt > cur.addedAt) byKey.set(h.key, h);
  }
  let hidden = [...byKey.values()].sort((x, y) => x.addedAt - y.addedAt || x.key.localeCompare(y.key));
  const before = hidden.length;
  while (hidden.length && !fitsChunks(hidden)) hidden = hidden.slice(1);
  if (hidden.length < before) console.warn(`[laststream] ${before - hidden.length} titre(s) masqué(s) les plus anciens écartés à la fusion : capacité du compte atteinte.`);
  return {
    hidden,
    genres: sortGenres([...new Set([...a.genres, ...b.genres])]),
    completed: [...new Set([...a.completed, ...b.completed])].sort(),
  };
}

export function applyAccountFilters(id: string, settings: Record<string, unknown>): boolean {
  const onServer = serverReady === id;
  const keepHidden = onServer && cache?.id === id ? cache.f.hidden : [];
  const local = onServer ? { ...readLocal(id), hidden: keepHidden } : readLocal(id);
  const remoteRaw = unpackFilters(settings);
  const remote = onServer && remoteRaw ? { ...remoteRaw, hidden: keepHidden } : remoteRaw;
  const merged = remote && onServer ? { ...mergeFilters({ ...local, hidden: [] }, { ...remote, hidden: [] }), hidden: keepHidden } : remote ? mergeFilters(local, remote) : local;
  const changed = !sameFilters(merged, local);
  cache = { id, f: merged };
  writeLocal(id, merged);
  if (remote) accountKeys.set(id, Object.fromEntries(Object.entries(packFilters(remote, !onServer)).map(([k, v]) => [k, jsonOf(v)])));
  else accountKeys.delete(id);
  if (pusher && hasAny(merged) && (!remote || !sameFilters(merged, remote))) send(id, changedSettings(id, merged));
  if (changed) notifyHomeChange();
  return changed;
}
