import { isRecord } from '../sources/http.js';
import type { StremioStream } from '../types.js';
import type { RowBlobStore } from './rows.js';
import { etagOf } from './meta.js';
import { platform } from '../platform/index.js';

export const LIBRES_KEY = 'libres/index.json';
const LIBRES_MAX_AGE_MS = 7 * 24 * 3600e3;
const MEMORY_TTL_MS = 3600e3;
const SPARQL_URL = 'https://query.wikidata.org/sparql';
const ARCHIVE_METADATA = 'https://archive.org/metadata/';
const ARCHIVE_DOWNLOAD = 'https://archive.org/download/';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const COMMONS_BATCH = 50;
const USER_AGENT = 'Laststream/1.0 (https://laststream.app; classiques libres)';
const IMDB_ID = /^tt\d{5,10}$/;
const ARCHIVE_ID = /^[A-Za-z0-9._-]{1,100}$/;
const VIDEO_EXT = /\.(webm|ogv|mp4)$/i;
const ARCHIVE_CONCURRENCY = 6;
const ARCHIVE_MAX_LOOKUPS = 2000;
const ARCHIVE_MIN_BYTES = 5e6;
const ORIGINAL_VIDEO = /\.(mp4|m4v|mpe?g|avi|mkv|mov|ogv|webm|wmv|flv|divx)$/i;
const ARCHIVE_MAX_BYTES = 8e9;
const PAGE_SIZE = 20;

export interface LibreFilm {
  imdb: string;
  tmdb?: number;
  year: number;
  links: number;
  commons?: string;
  archive?: string;
  archiveFile?: string;
  archiveSize?: number;
  archiveHeight?: number;
  archiveWidth?: number;
  archiveDuration?: number;
  commonsHeight?: number;
  commonsWidth?: number;
  commonsSize?: number;
  commonsDuration?: number;
  commonsPlay?: string;
}

export interface ArchiveFile {
  name: string;
  size: number;
  height: number;
  width: number;
  duration: number;
}

export interface LibresIndex {
  version: 1;
  schema?: 2;
  generatedAt: number;
  publishedUpTo: number;
  deathUpTo: number;
  films: LibreFilm[];
}

export function libreBounds(now: number): { publishedUpTo: number; deathUpTo: number } {
  const year = new Date(now).getUTCFullYear();
  return { publishedUpTo: year - 96, deathUpTo: year - 71 };
}

function libresQuery(publishedUpTo: number): string {
  return `SELECT ?film ?imdb ?tmdb ?video ?ia ?date ?links ?author ?death WHERE {
  hint:Query hint:optimizer "None" .
  { ?film p:P10 ?st . ?st ps:P10 ?video . FILTER NOT EXISTS { ?st pq:P3831 wd:Q622550 } }
  UNION { ?film wdt:P724 ?ia }
  ?film wdt:P31 ?kind .
  VALUES ?kind { wd:Q11424 wd:Q24862 wd:Q202866 wd:Q226730 wd:Q93204 }
  ?film wdt:P577 ?date .
  FILTER(YEAR(?date) <= ${publishedUpTo})
  ?film wdt:P345 ?imdb ; wikibase:sitelinks ?links .
  OPTIONAL { ?film wdt:P4947 ?tmdb }
  OPTIONAL { ?film wdt:P57|wdt:P58|wdt:P86 ?author . OPTIONAL { ?author wdt:P570 ?death } }
}`;
}

const yearOf = (value: unknown): number | undefined => {
  if (typeof value !== 'string') return undefined;
  const match = /^(-?\d{1,4})-\d{2}-\d{2}/.exec(value);
  return match === null ? undefined : Number(match[1]);
};

const cell = (row: Record<string, unknown>, name: string): string | undefined => {
  const value = row[name];
  return isRecord(value) && typeof value.value === 'string' ? value.value : undefined;
};

interface Draft {
  imdb: string;
  tmdb?: number;
  years: number[];
  links: number;
  videos: Set<string>;
  archives: Set<string>;
  authors: Map<string, Set<number>>;
}

function commonsUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.hostname !== 'commons.wikimedia.org' || !url.pathname.startsWith('/wiki/Special:FilePath/')) return undefined;
    if (!VIDEO_EXT.test(decodeURIComponent(url.pathname))) return undefined;
    url.protocol = 'https:';
    return url.toString();
  } catch {
    return undefined;
  }
}

const commonsRank = (url: string): number => (/\.webm$/i.test(url) ? 0 : /\.mp4$/i.test(url) ? 1 : 2);

export function parseLibres(json: unknown, now: number): LibreFilm[] {
  const { publishedUpTo, deathUpTo } = libreBounds(now);
  const rows = isRecord(json) && isRecord(json.results) && Array.isArray(json.results.bindings) ? json.results.bindings.filter(isRecord) : [];
  const drafts = new Map<string, Draft>();
  for (const row of rows) {
    const film = cell(row, 'film');
    const imdb = cell(row, 'imdb');
    if (film === undefined || imdb === undefined || !IMDB_ID.test(imdb)) continue;
    let draft = drafts.get(film);
    if (draft === undefined) {
      draft = { imdb, years: [], links: 0, videos: new Set(), archives: new Set(), authors: new Map() };
      drafts.set(film, draft);
    }
    const tmdb = Number(cell(row, 'tmdb'));
    if (Number.isSafeInteger(tmdb) && tmdb > 0) draft.tmdb ??= tmdb;
    const year = yearOf(cell(row, 'date'));
    if (year !== undefined) draft.years.push(year);
    const links = Number(cell(row, 'links'));
    if (Number.isFinite(links)) draft.links = Math.max(draft.links, links);
    const video = cell(row, 'video');
    const commons = video === undefined ? undefined : commonsUrl(video);
    if (commons !== undefined) draft.videos.add(commons);
    const ia = cell(row, 'ia');
    if (ia !== undefined && ARCHIVE_ID.test(ia)) draft.archives.add(ia);
    const author = cell(row, 'author');
    if (author !== undefined) {
      const deaths = draft.authors.get(author) ?? new Set<number>();
      const death = yearOf(cell(row, 'death'));
      if (death !== undefined) deaths.add(death);
      draft.authors.set(author, deaths);
    }
  }
  const seen = new Set<string>();
  const films: LibreFilm[] = [];
  for (const draft of drafts.values()) {
    if (seen.has(draft.imdb) || draft.years.length === 0) continue;
    const year = Math.min(...draft.years);
    if (year > publishedUpTo) continue;
    if (draft.authors.size === 0) continue;
    const allDead = [...draft.authors.values()].every((deaths) => deaths.size > 0 && Math.max(...deaths) <= deathUpTo);
    if (!allDead) continue;
    if (draft.videos.size === 0 && draft.archives.size === 0) continue;
    const film: LibreFilm = { imdb: draft.imdb, year, links: draft.links };
    if (draft.tmdb !== undefined) film.tmdb = draft.tmdb;
    const commons = [...draft.videos].sort((a, b) => commonsRank(a) - commonsRank(b) || a.localeCompare(b))[0];
    if (commons !== undefined) film.commons = commons;
    const archive = [...draft.archives].sort()[0];
    if (archive !== undefined) film.archive = archive;
    seen.add(draft.imdb);
    films.push(film);
  }
  return films.sort((a, b) => b.links - a.links || a.year - b.year || a.imdb.localeCompare(b.imdb));
}

export function pickArchiveFile(json: unknown): ArchiveFile | undefined {
  if (!isRecord(json) || json.is_dark === true || !Array.isArray(json.files)) return undefined;
  const parts = json.files.filter(
    (file) => isRecord(file) && file.source === 'original' && typeof file.name === 'string' && ORIGINAL_VIDEO.test(file.name) && !/trailer|bande[-_ ]?annonce/i.test(file.name),
  );
  if (parts.length > 1) return undefined;
  let best: ArchiveFile | undefined;
  for (const file of json.files) {
    if (!isRecord(file) || typeof file.name !== 'string') continue;
    const name = file.name;
    if (!/\.mp4$/i.test(name) || /trailer|bande[-_ ]?annonce/i.test(name) || name.includes('/')) continue;
    const size = Number(file.size);
    if (!Number.isFinite(size) || size < ARCHIVE_MIN_BYTES || size > ARCHIVE_MAX_BYTES) continue;
    if (best === undefined || size > best.size) best = { name, size, height: positive(file.height), width: positive(file.width), duration: durationOf(file.length) };
  }
  return best;
}

const positive = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function durationOf(value: unknown): number {
  if (typeof value === 'number') return positive(value);
  if (typeof value !== 'string') return 0;
  if (/^\d+(\.\d+)?$/.test(value)) return positive(value);
  const parts = value.split(':');
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return 0;
  return Math.round(parts.reduce((total, part) => total * 60 + Number(part), 0));
}

const commonsTitle = (url: string): string => 'File:' + decodeURIComponent(url.split('/Special:FilePath/')[1] ?? '').replace(/_/g, ' ');

interface CommonsInfo {
  height: number;
  width: number;
  size: number;
  duration: number;
  play?: string;
}

function bestWebmDerivative(derivatives: unknown): { src: string; height: number } | undefined {
  if (!Array.isArray(derivatives)) return undefined;
  let best: { src: string; height: number } | undefined;
  for (const d of derivatives) {
    if (!isRecord(d) || typeof d.src !== 'string' || typeof d.type !== 'string' || !d.type.startsWith('video/webm')) continue;
    let src: URL;
    try {
      src = new URL(d.src);
    } catch {
      continue;
    }
    if (src.hostname !== 'upload.wikimedia.org') continue;
    src.protocol = 'https:';
    const height = positive(d.height);
    if (best === undefined || height > best.height) best = { src: src.toString(), height };
  }
  return best;
}

export function parseCommonsInfo(json: unknown): Map<string, CommonsInfo> {
  const out = new Map<string, CommonsInfo>();
  const query = isRecord(json) && isRecord(json.query) ? json.query : undefined;
  const pages = query !== undefined && isRecord(query.pages) ? Object.values(query.pages) : [];
  for (const page of pages) {
    if (!isRecord(page) || typeof page.title !== 'string' || !Array.isArray(page.videoinfo)) continue;
    const info = page.videoinfo[0];
    if (!isRecord(info)) continue;
    const entry: CommonsInfo = { height: positive(info.height), width: positive(info.width), size: positive(info.size), duration: Math.round(positive(info.duration)) };
    if (/\.og[gv]$/i.test(page.title)) {
      const webm = bestWebmDerivative(info.derivatives);
      if (webm === undefined) continue;
      entry.play = webm.src;
      entry.height = webm.height > 0 ? webm.height : Math.min(entry.height, 480);
      entry.width = 0;
      entry.size = 0;
    }
    out.set(page.title, entry);
  }
  const normalized = query !== undefined && Array.isArray(query.normalized) ? query.normalized : [];
  for (const entry of normalized) {
    if (!isRecord(entry) || typeof entry.from !== 'string' || typeof entry.to !== 'string') continue;
    const found = out.get(entry.to);
    if (found !== undefined) out.set(entry.from, found);
  }
  return out;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

async function getJson(fetchFn: FetchFn, url: string, timeoutMs: number): Promise<unknown> {
  const response = await fetchFn(url, {
    headers: { Accept: 'application/sparql-results+json, application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  return await response.json();
}

async function resolveArchiveFiles(films: LibreFilm[], fetchFn: FetchFn, previous?: LibresIndex): Promise<LibreFilm[]> {
  const known = new Map<string, ArchiveFile>();
  for (const film of previous?.films ?? []) {
    if (film.archive !== undefined && film.archiveFile !== undefined && film.archiveHeight !== undefined) {
      known.set(film.archive, { name: film.archiveFile, size: film.archiveSize ?? 0, height: film.archiveHeight, width: film.archiveWidth ?? 0, duration: film.archiveDuration ?? 0 });
    }
  }
  const todo = films.filter((film) => film.archive !== undefined && !known.has(film.archive)).slice(0, ARCHIVE_MAX_LOOKUPS);
  for (let i = 0; i < todo.length; i += ARCHIVE_CONCURRENCY) {
    await Promise.all(
      todo.slice(i, i + ARCHIVE_CONCURRENCY).map(async (film) => {
        const id = film.archive as string;
        try {
          const file = pickArchiveFile(await getJson(fetchFn, ARCHIVE_METADATA + encodeURIComponent(id), 20_000));
          if (file !== undefined) known.set(id, file);
        } catch {
        }
      }),
    );
  }
  const out: LibreFilm[] = [];
  for (const film of films) {
    const next: LibreFilm = { ...film };
    const file = film.archive === undefined ? undefined : known.get(film.archive);
    if (file !== undefined) {
      next.archiveFile = file.name;
      if (file.size > 0) next.archiveSize = file.size;
      next.archiveHeight = file.height;
      next.archiveWidth = file.width;
      next.archiveDuration = file.duration;
    } else {
      delete next.archive;
    }
    if (next.commons === undefined && next.archive === undefined) continue;
    out.push(next);
  }
  return out;
}

async function resolveCommonsInfo(films: LibreFilm[], fetchFn: FetchFn, previous?: LibresIndex): Promise<LibreFilm[]> {
  const known = new Map<string, CommonsInfo>();
  for (const film of previous?.films ?? []) {
    if (film.commons !== undefined && film.commonsHeight !== undefined) {
      const info: CommonsInfo = { height: film.commonsHeight, width: film.commonsWidth ?? 0, size: film.commonsSize ?? 0, duration: film.commonsDuration ?? 0 };
      if (film.commonsPlay !== undefined) info.play = film.commonsPlay;
      known.set(film.commons, info);
    }
  }
  const todo = [...new Set(films.flatMap((film) => (film.commons !== undefined && !known.has(film.commons) ? [film.commons] : [])))];
  for (let i = 0; i < todo.length; i += COMMONS_BATCH) {
    const batch = todo.slice(i, i + COMMONS_BATCH);
    const titles = batch.map(commonsTitle).join('|');
    const url = `${COMMONS_API}?action=query&format=json&prop=videoinfo&viprop=size|derivatives&titles=${encodeURIComponent(titles)}`;
    try {
      const infos = parseCommonsInfo(await getJson(fetchFn, url, 20_000));
      for (const video of batch) {
        const info = infos.get(commonsTitle(video));
        if (info !== undefined) known.set(video, info);
      }
    } catch {
    }
  }
  const out: LibreFilm[] = [];
  for (const film of films) {
    const info = film.commons === undefined ? undefined : known.get(film.commons);
    if (info !== undefined) {
      const next: LibreFilm = { ...film, commonsHeight: info.height, commonsWidth: info.width, commonsSize: info.size, commonsDuration: info.duration };
      if (info.play !== undefined) next.commonsPlay = info.play;
      out.push(next);
      continue;
    }
    if (film.commons !== undefined && /\.og[gv]$/i.test(film.commons)) {
      const next: LibreFilm = { ...film };
      delete next.commons;
      if (next.archive === undefined) continue;
      out.push(next);
      continue;
    }
    out.push(film);
  }
  return out;
}

export async function buildLibresIndex(fetchFn: FetchFn, now: number, previous?: LibresIndex): Promise<LibresIndex> {
  const bounds = libreBounds(now);
  const url = `${SPARQL_URL}?format=json&query=${encodeURIComponent(libresQuery(bounds.publishedUpTo))}`;
  const films = parseLibres(await getJson(fetchFn, url, 90_000), now);
  const withArchive = await resolveArchiveFiles(films, fetchFn, previous);
  return { version: 1, schema: 2, generatedAt: now, ...bounds, films: await resolveCommonsInfo(withArchive, fetchFn, previous) };
}

function parseLibresIndex(body: string): LibresIndex | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.films)) return undefined;
    return parsed as unknown as LibresIndex;
  } catch {
    return undefined;
  }
}

export function resolutionOf(height: number): string {
  if (height <= 0) return 'unknown';
  if (height >= 2000) return '2160p';
  if (height >= 1300) return '1440p';
  if (height >= 1000) return '1080p';
  if (height >= 700) return '720p';
  if (height >= 470) return '480p';
  return 'SD';
}

interface VideoFacts {
  origin: 'archive' | 'commons';
  label: string;
  codec: string;
  height?: number;
  sizeBytes?: number;
  duration?: number;
}

function libreInfo(facts: VideoFacts): Record<string, unknown> {
  const height = facts.height ?? 0;
  const size = facts.sizeBytes ?? 0;
  const duration = facts.duration ?? 0;
  const kbps = size > 0 && duration > 0 ? Math.round((size * 8) / 1000 / duration) : null;
  return {
    resolution: resolutionOf(height),
    height,
    source: 'web',
    codec: facts.codec,
    hdr: [],
    languages: ['original'],
    cached: false,
    score: 0,
    estBitrateKbps: kbps,
    ...(kbps === null ? {} : { bitrateMbps: Math.round(kbps / 100) / 10 }),
    copies: 1,
    origins: [{ kind: 'addon', name: facts.label }],
    ...(size > 0 ? { sizeBytes: size } : {}),
    libre: { source: facts.origin, ...(duration > 0 ? { durationSec: duration } : {}) },
  };
}

function libreDescription(label: string, format: string, height: number, duration: number): string {
  const parts = [label, format];
  if (height > 0) parts.push(`${height}p`);
  if (duration > 0) parts.push(`${Math.round(duration / 60)} min`);
  return `${parts.join(' · ')}\nDomaine public, offert par Laststream`;
}

export function libreStreams(film: LibreFilm): StremioStream[] {
  const streams: StremioStream[] = [];
  if (film.archive !== undefined && film.archiveFile !== undefined) {
    const url = `${ARCHIVE_DOWNLOAD}${encodeURIComponent(film.archive)}/${film.archiveFile.split('/').map(encodeURIComponent).join('/')}`;
    streams.push({
      name: 'Classique libre',
      description: libreDescription('Internet Archive', 'MP4', film.archiveHeight ?? 0, film.archiveDuration ?? 0),
      url,
      behaviorHints: { filename: film.archiveFile, bingeGroup: 'libres-archive', ...(film.archiveSize === undefined ? {} : { videoSize: film.archiveSize }) },
      laststream: libreInfo({ origin: 'archive', label: 'Internet Archive', codec: 'h264', height: film.archiveHeight, sizeBytes: film.archiveSize, duration: film.archiveDuration }),
    });
  }
  if (film.commons !== undefined) {
    const original = decodeURIComponent(film.commons.split('/Special:FilePath/')[1] ?? '');
    const ogg = /\.og[gv]$/i.test(original);
    if (ogg && film.commonsPlay === undefined) return streams;
    const url = ogg ? (film.commonsPlay as string) : film.commons;
    const filename = ogg ? original.replace(/\.og[gv]$/i, '.webm') : original;
    const format = /\.webm$/i.test(filename) ? 'WebM' : 'MP4';
    const size = film.commonsSize !== undefined && film.commonsSize > 0 ? film.commonsSize : undefined;
    streams.push({
      name: 'Classique libre',
      description: libreDescription('Wikimedia Commons', format, film.commonsHeight ?? 0, film.commonsDuration ?? 0),
      url,
      behaviorHints: { filename, bingeGroup: 'libres-commons', ...(size === undefined ? {} : { videoSize: size }) },
      laststream: libreInfo({
        origin: 'commons',
        label: 'Wikimedia Commons',
        codec: format === 'MP4' ? 'h264' : '',
        height: film.commonsHeight,
        sizeBytes: size,
        duration: film.commonsDuration,
      }),
    });
  }
  return streams;
}

export interface LibresService {
  current(): Promise<LibresIndex | undefined>;
  film(imdb: string): Promise<LibreFilm | undefined>;
  page(page: number): Promise<{ results: { tmdb: number; imdb: string; year: number }[]; total: number }>;
  refresh(force?: boolean): Promise<'written' | 'fresh' | 'failed'>;
}

export interface LibresRuntime {
  store: RowBlobStore | undefined;
  fetch: FetchFn;
  now: () => number;
  background: (work: Promise<unknown>) => void;
}

export function createLibres(rt: LibresRuntime): LibresService {
  let memory: { index: LibresIndex | undefined; at: number } | undefined;
  let building: Promise<'written' | 'fresh' | 'failed'> | undefined;

  const load = async (): Promise<LibresIndex | undefined> => {
    if (memory !== undefined && (rt.store === undefined || rt.now() - memory.at < MEMORY_TTL_MS)) return memory.index;
    if (rt.store === undefined) return undefined;
    try {
      const blob = await rt.store.get(LIBRES_KEY);
      const index = blob === undefined ? undefined : parseLibresIndex(blob.body);
      memory = { index, at: rt.now() };
      return index;
    } catch {
      return memory?.index;
    }
  };

  const refresh = (force = false): Promise<'written' | 'fresh' | 'failed'> => {
    building ??= (async () => {
      const previous = await load();
      const current = previous?.schema === 2;
      if (!force && previous !== undefined && current && rt.now() - previous.generatedAt < LIBRES_MAX_AGE_MS) return 'fresh' as const;
      try {
        const index = await buildLibresIndex(rt.fetch, rt.now(), previous);
        if (index.films.length === 0 && previous !== undefined) return 'failed' as const;
        const body = JSON.stringify(index);
        if (rt.store !== undefined) await rt.store.put(LIBRES_KEY, { body, etag: etagOf(body), generatedAt: index.generatedAt });
        memory = { index, at: rt.now() };
        return 'written' as const;
      } catch (err) {
        console.warn(`[lt][libres] reconstruction échouée (${err instanceof Error ? err.message.slice(0, 40) : 'inconnue'})`);
        return 'failed' as const;
      }
    })().finally(() => {
      building = undefined;
    });
    return building;
  };

  let byImdb: { index: LibresIndex; map: Map<string, LibreFilm> } | undefined;
  return {
    current: load,
    async film(imdb) {
      const index = await load();
      if (index === undefined) return undefined;
      if (byImdb?.index !== index) byImdb = { index, map: new Map(index.films.map((film) => [film.imdb, film])) };
      return byImdb.map.get(imdb);
    },
    async page(page) {
      const index = await load();
      if (rt.store === undefined) rt.background(refresh());
      const withTmdb = (index?.films ?? []).filter((film): film is LibreFilm & { tmdb: number } => film.tmdb !== undefined && libreStreams(film).length > 0);
      const start = (page - 1) * PAGE_SIZE;
      return {
        results: withTmdb.slice(start, start + PAGE_SIZE).map((film) => ({ tmdb: film.tmdb, imdb: film.imdb, year: film.year })),
        total: withTmdb.length,
      };
    },
    refresh,
  };
}

const services = new WeakMap<object, LibresService>();

function libresFor(key: object, make: () => LibresRuntime): LibresService {
  let service = services.get(key);
  if (service === undefined) {
    service = createLibres(make());
    services.set(key, service);
  }
  return service;
}

export function libresOfDeps(deps: { rowBlobs?: RowBlobStore; fetch?: typeof fetch }): LibresService {
  return libresFor(deps, () => ({
    store: deps.rowBlobs ?? platform().rowBlobs,
    fetch: deps.fetch ?? platform().http.fetch,
    now: () => Date.now(),
    background: (work) => platform().scheduler.background(work),
  }));
}
