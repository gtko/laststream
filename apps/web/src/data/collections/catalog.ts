import { ACTING, type Folder, type Source } from './engine';
import focaleUrl from './focale.json?url';
import { t as tr } from '../../i18n';
import { swap } from '../arrays';

export interface Category {
  id: string;
  title: string;
  folders: Folder[];
}

export interface Catalog {
  categories: Category[];
  byId: Map<string, Folder>;
  catOf: Map<string, Category>;
  art: Map<string, Folder>;
}

export const CREDIT = tr('Collections inspirées de Focale (MIT) et Kaptain');
export const SERVICES_CATEGORY = 'collection-ERFS5GWK';
const SPOTLIGHT_CATEGORY = 'collection-SPOTLIGHTS';
const DISCOVER_CATEGORY = 'collection-UGED6TEZ';
export const DIRECTORS_CATEGORY = 'collection-13LJW3A6';
export const ACTORS_CATEGORY = 'collection-1IPJJWUO';
const ROTATING_EXCLUDED = new Set([SERVICES_CATEGORY, SPOTLIGHT_CATEGORY, DISCOVER_CATEGORY]);

const BRAND_CATEGORIES = new Set([SERVICES_CATEGORY, 'collection-XB14SDA2', '27bda92a-f626-4093-a2ba-0a32dc09437a']);

const KICKERS: Record<string, string> = {
  [SPOTLIGHT_CATEGORY]: tr('En vedette'),
  [DISCOVER_CATEGORY]: tr('Sélection'),
  'collection-HFTCV0TA': tr('Genre'),
  'collection-3UOL2OFV': tr('Ambiance'),
  'collection-BASEDON1': tr('Adapté de'),
  'collection-8EYK6R4X': tr('Saga'),
  [ACTORS_CATEGORY]: tr('Filmographie'),
  [DIRECTORS_CATEGORY]: tr('Cinéaste'),
  'collection-Y2HQBZ5I': tr('Décennie'),
  'collection-b530d60c': tr('Anime'),
  'collection-R69FJM5K': tr('Cinéma du monde'),
  'collection-4XMJ04BX': tr('Documentaire'),
  'collection-NKKHPRKV': tr('En famille'),
  'collection-KBP5HRRD': tr('Télé-réalité'),
};

const KINDS = new Set(['DISCOVER', 'LIST', 'COLLECTION', 'COMPANY']);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const httpUrl = (v: unknown): string | undefined => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : undefined);

function cleanSource(raw: unknown): Source | null {
  if (!isObj(raw) || !KINDS.has(String(raw.kind))) return null;
  if (raw.provider !== undefined && raw.provider !== 'tmdb') return null;
  const media = raw.media === 'tv' ? 'tv' : 'movie';
  const src: Source = { kind: raw.kind as Source['kind'], media };
  if (str(raw.name)) src.name = raw.name as string;
  if (str(raw.sort)) src.sort = raw.sort as string;
  if (typeof raw.id === 'number') src.id = raw.id;
  if (isObj(raw.filters)) src.filters = raw.filters as Source['filters'];
  return src;
}

const FRESH_MOVIE_DAYS = 120;
const FRESH_TV_DAYS = 45;

export function freshServiceSources(sources: Source[]): Source[] {
  const base = sources.find((s) => s.kind === 'DISCOVER' && !!s.filters?.withWatchProviders);
  const providers = base?.filters?.withWatchProviders;
  if (!base || !providers) return [];
  const watchRegion = base.filters?.watchRegion;
  const has = (m: Source['media']) => sources.some((s) => s.media === m && !!s.filters?.withWatchProviders);
  const out: Source[] = [];
  if (has('movie')) {
    out.push({ kind: 'DISCOVER', media: 'movie', name: tr('Derniers films sortis'), sort: 'popularity.desc',
      filters: { watchRegion, withWatchProviders: providers, releasedWithinDays: FRESH_MOVIE_DAYS, withoutGenres: '99' } });
  }
  if (has('tv')) {
    out.push({ kind: 'DISCOVER', media: 'tv', name: tr('Séries en cours de diffusion'), sort: 'popularity.desc',
      filters: { watchRegion, withWatchProviders: providers, airedWithinDays: FRESH_TV_DAYS, withoutGenres: '10764,10767,10763' } });
  }
  return out;
}

const PERSON_QUERY: Record<string, string> = {
  'Les Wachowski': 'Lana Wachowski',
};

export function personSources(title: string, sources: Source[], job: string = 'Director'): Source[] {
  const person: Source = { kind: 'PERSON', media: 'movie', name: tr('Filmographie'), query: PERSON_QUERY[title] ?? title, job };
  return [person, ...sources.map((s) => ({ ...s, fallback: true }))];
}

export function buildCatalog(raw: unknown): Catalog {
  const cats: Category[] = [];
  const byId = new Map<string, Folder>();
  const catOf = new Map<string, Category>();
  const art = new Map<string, Folder>();
  const list = isObj(raw) && Array.isArray(raw.categories) ? raw.categories : [];
  for (const c of list) {
    if (!isObj(c) || !str(c.id) || !str(c.title) || !Array.isArray(c.folders)) continue;
    const cat: Category = { id: c.id as string, title: c.title as string, folders: [] };
    for (const f of c.folders) {
      if (!isObj(f) || !str(f.id) || !str(f.title)) continue;
      let sources = (Array.isArray(f.sources) ? f.sources : []).map(cleanSource).filter((s): s is Source => !!s);
      if (cat.id === SERVICES_CATEGORY) sources = [...freshServiceSources(sources), ...sources];
      if (cat.id === DIRECTORS_CATEGORY && sources.length) sources = personSources(f.title as string, sources);
      if (cat.id === ACTORS_CATEGORY && sources.length) sources = personSources(f.title as string, sources, ACTING);
      const folder: Folder = { id: f.id as string, title: f.title as string, sources };
      for (const k of ['cover', 'gif', 'logo', 'hero'] as const) { const u = httpUrl(f[k]); if (u) folder[k] = u; }
      if (BRAND_CATEGORIES.has(cat.id)) folder.brand = true;
      else folder.kicker = KICKERS[cat.id] ?? cat.title;
      if (f.hidden === true || !sources.length) {
        if (f.hidden === true) art.set(folder.id, folder);
        continue;
      }
      if (byId.has(folder.id)) continue;
      cat.folders.push(folder);
      byId.set(folder.id, folder);
      catOf.set(folder.id, cat);
    }
    if (cat.folders.length) cats.push(cat);
  }
  return { categories: cats, byId, catOf, art };
}

let memo: Promise<Catalog> | null = null;
export function loadCatalog(): Promise<Catalog> {
  if (!memo) {
    memo = fetch(focaleUrl)
      .then((r) => {
        if (!r.ok) throw new Error(`${tr('catalogue de collections : HTTP')} ${r.status}`);
        return r.json() as Promise<unknown>;
      })
      .then((json) => buildCatalog(json));
    memo.catch(() => { memo = null; });
  }
  return memo;
}

export const normalizeText = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export interface HubGroup {
  category: Category;
  folders: Folder[];
  total: number;
}

export function searchCatalog(cat: Catalog, o: { category?: string; query?: string } = {}): HubGroup[] {
  const q = normalizeText(o.query ?? '');
  const out: HubGroup[] = [];
  for (const c of cat.categories) {
    if (o.category && o.category !== 'all' && c.id !== o.category) continue;
    const catHit = !!q && normalizeText(c.title).includes(q);
    const folders = !q || catHit ? c.folders : c.folders.filter((f) =>
      normalizeText(f.title).includes(q) || f.sources.some((s) => !!s.name && normalizeText(s.name).includes(q)));
    if (folders.length) out.push({ category: c, folders, total: c.folders.length });
  }
  return out;
}

export function matchingFolders(cat: Catalog, query: string, max = 12): Folder[] {
  const q = normalizeText(query);
  if (q.length < 3) return [];
  const seen = new Set<string>();
  const hits: Array<{ f: Folder; rank: number }> = [];
  for (const c of cat.categories) {
    for (const f of c.folders) {
      if (seen.has(f.id)) continue;
      const name = normalizeText(f.title);
      const rank = name.startsWith(q) ? 0 : name.includes(q) ? 1 : f.sources.some((s) => !!s.name && normalizeText(s.name).includes(q)) ? 2 : -1;
      if (rank < 0) continue;
      seen.add(f.id);
      hits.push({ f, rank });
    }
  }
  return hits.sort((a, b) => a.rank - b.rank).slice(0, max).map((h) => h.f);
}

const CYCLE_MS = 14 * 24 * 60 * 60 * 1000;
const CYCLE_ANCHOR_MS = Date.UTC(2026, 9, 2);

export function spotlightArtVersion(now: Date = new Date()): string {
  return String(Math.max(0, Math.floor((now.getTime() - CYCLE_ANCHOR_MS) / CYCLE_MS)));
}

export function versionArt(folder: Folder, version: string): Folder {
  const v = (u?: string) => (u && u.includes('/art/spotlights/') ? `${u.split('?')[0]}?v=${version}` : u);
  return { ...folder, cover: v(folder.cover), gif: v(folder.gif), logo: v(folder.logo), hero: v(folder.hero) };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function featuredDayIndex(now: Date = new Date()): number {
  const localDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((localDay - CYCLE_ANCHOR_MS) / DAY_MS));
}

export function featuredFolders(cat: Catalog, now: Date = new Date()): Folder[] {
  const spot = cat.categories.find((c) => c.id === SPOTLIGHT_CATEGORY);
  if (!spot) return [];
  const version = spotlightArtVersion(now);
  const shift = spot.folders.length ? featuredDayIndex(now) % spot.folders.length : 0;
  const rotated = spot.folders.slice(shift).concat(spot.folders.slice(0, shift));
  return rotated.map((f) => versionArt(f, version));
}

const daySeed = (d: Date = new Date()): number => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const a = items.slice();
  const r = rng(seed);
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(r() * (i + 1));
    swap(a, i, j);
  }
  return a;
}

export function rotatingRows(cat: Catalog, now: Date = new Date(), rows = 3, perRow = 12): Array<{ category: Category; folders: Folder[] }> {
  const seed = daySeed(now);
  const pool = cat.categories.filter((c) => !ROTATING_EXCLUDED.has(c.id) && c.folders.length >= 4);
  return seededShuffle(pool, seed).slice(0, rows).map((category, i) => ({
    category,
    folders: seededShuffle(category.folders, seed + i + 1).slice(0, perRow),
  }));
}

const SERVICE_SLUGS: Record<string, string> = {
  netflix: 'netflix', 'prime video': 'prime-video', 'disney+': 'disney-plus', 'hbo max': 'max', 'apple tv+': 'apple-tv-plus',
  'paramount+': 'paramount-plus', crunchyroll: 'crunchyroll', mubi: 'mubi', 'pluto tv': 'pluto-tv',
};
const serviceSlug = (folder: Folder): string | null => SERVICE_SLUGS[folder.title.toLowerCase()] ?? null;

export function serviceFolderBySlug(cat: Catalog, slug: string): Folder | null {
  return serviceFolders(cat).find((f) => serviceSlug(f) === slug) ?? null;
}

export const SERVICE_GENRES: ReadonlyArray<readonly [string, string, string | null, string | null]> = [
  ['action', tr('Action'), '28', '10759'], ['comedie', tr('Comédie'), '35', '35'], ['drame', tr('Drame'), '18', '18'],
  ['sf', tr('Science-fiction'), '878', '10765'], ['thriller', tr('Thriller'), '53', '80|9648'], ['animation', tr('Animation'), '16', '16'],
  ['documentaire', tr('Documentaire'), '99', '99'], ['famille', tr('Famille'), '10751', '10751'], ['horreur', tr('Horreur'), '27', null],
  ['romance', tr('Romance'), '10749', null],
];

export function serviceGenreFolder(folder: Folder, genre: string): Folder | null {
  const g = SERVICE_GENRES.find((x) => x[0] === genre);
  const base = folder.sources.find((s) => s.kind === 'DISCOVER' && !!s.filters?.withWatchProviders);
  if (!g || !base?.filters) return null;
  const { watchRegion, withWatchProviders } = base.filters;
  const has = (m: Source['media']) => folder.sources.some((s) => s.media === m && !!s.filters?.withWatchProviders);
  const sources: Source[] = [];
  if (g[2] && has('movie')) sources.push({ kind: 'DISCOVER', media: 'movie', name: g[1], sort: 'popularity.desc', filters: { watchRegion, withWatchProviders, withGenres: g[2], voteCountGte: 10 } });
  if (g[3] && has('tv')) sources.push({ kind: 'DISCOVER', media: 'tv', name: g[1], sort: 'popularity.desc', filters: { watchRegion, withWatchProviders, withGenres: g[3], voteCountGte: 10 } });
  return sources.length ? { ...folder, sources } : null;
}

export function serviceFolders(cat: Catalog): Folder[] {
  return cat.categories.find((c) => c.id === SERVICES_CATEGORY)?.folders ?? [];
}

const DISCOVER_ORDER = ['folder-25429024', 'folder-9D1C5A0D', 'folder-c2fa6b78', 'folder-F5BC0453', 'folder-4a9b21f7', 'folder-IHPHVHSB', 'folder-XUX2DKEX'];
export const FOR_YOU_ID = 'folder-25429024';
const BEST_SERIES_ID = 'folder-XUX2DKEX';

const BEST_SERIES_SOURCE: Source = { kind: 'DISCOVER', media: 'tv', name: tr('Meilleures séries'), sort: 'vote_average.desc', filters: { voteCountGte: 500, withoutGenres: '16,10764,10767,10763' } };

export function folderById(cat: Catalog, id: string): Folder | null {
  if (id === FOR_YOU_ID) return null;
  return cat.byId.get(id) ?? discoverFolders(cat).find((f) => f.id === id) ?? null;
}

export function discoverFolders(cat: Catalog): Folder[] {
  const out: Folder[] = [];
  for (const id of DISCOVER_ORDER) {
    const f = cat.byId.get(id) ?? cat.art.get(id);
    if (!f) continue;
    out.push(id === BEST_SERIES_ID ? { ...f, hidden: false, sources: [BEST_SERIES_SOURCE] } : f);
  }
  return out;
}
