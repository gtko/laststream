import { isRecord } from '../sources/http.js';
import type { StremioStream } from '../types.js';
import type { RowBlobStore } from './rows.js';
import { etagOf } from './meta.js';
import { platform } from '../platform/index.js';

/**
 * Classiques libres (LAST-1656) : films libres de droits partout, proposés sans extension ni compte tiers.
 *
 * Registre : Wikidata (données CC0). Un film entre dans l'index s'il a un identifiant IMDb, une vidéo du film entier sur
 * Wikimedia Commons (P10, hors bande-annonce) ou un identifiant Internet Archive (P724), et s'il passe la règle stricte
 * « libre partout » :
 * - libre aux États-Unis : publié il y a plus de 95 ans (année ≤ année courante − 96) ;
 * - libre en France et en Suisse : chaque auteur connu (réalisation P57, scénario P58, musique P86) est mort il y a plus
 *   de 70 ans (année de décès ≤ année courante − 71). Un film sans auteur connu, ou dont un auteur n'a pas de date de
 *   décès lisible, est écarté.
 *
 * L'index est construit hors requête (Cron dédié sous Workers, à la demande sous Node), gardé dans le stockage des
 * rangées (`libres/index.json`) et relu en mémoire. Les vidéos restent chez Commons et Archive : l'appareil les lit en
 * direct, le serveur ne relaie aucun octet.
 */

export const LIBRES_KEY = 'libres/index.json';
/** Index reconstruit au plus une fois par semaine. */
const LIBRES_MAX_AGE_MS = 7 * 24 * 3600e3;
/** Index relu dans le stockage au plus une fois par heure et par instance. */
const MEMORY_TTL_MS = 3600e3;
const SPARQL_URL = 'https://query.wikidata.org/sparql';
const ARCHIVE_METADATA = 'https://archive.org/metadata/';
const ARCHIVE_DOWNLOAD = 'https://archive.org/download/';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
/** Titres Commons demandés par appel à l'API (limite de l'API pour un client sans droits). */
const COMMONS_BATCH = 50;
/** Identification exigée par Wikimedia pour les clients automatiques. */
const USER_AGENT = 'Laststream/1.0 (https://laststream.app; classiques libres)';
const IMDB_ID = /^tt\d{5,10}$/;
const ARCHIVE_ID = /^[A-Za-z0-9._-]{1,100}$/;
const VIDEO_EXT = /\.(webm|ogv|mp4)$/i;
/** Fiches Archive lues en parallèle, et au plus par reconstruction (les fichiers déjà connus sont repris de l'index précédent). */
const ARCHIVE_CONCURRENCY = 6;
const ARCHIVE_MAX_LOOKUPS = 2000;
/** En dessous, un MP4 est un extrait ; au-dessus, un fichier anormal. */
const ARCHIVE_MIN_BYTES = 5e6;
/** Fichiers vidéo d'origine d'un élément Archive (plusieurs : film découpé en parties). */
const ORIGINAL_VIDEO = /\.(mp4|m4v|mpe?g|avi|mkv|mov|ogv|webm|wmv|flv|divx)$/i;
const ARCHIVE_MAX_BYTES = 8e9;
const PAGE_SIZE = 20;

export interface LibreFilm {
  imdb: string;
  tmdb?: number;
  year: number;
  /** Nombre de wikis qui parlent du film : sert d'ordre de popularité. */
  links: number;
  /** Vidéo Commons (URL Special:FilePath, en https). */
  commons?: string;
  /** Identifiant de l'élément Internet Archive. */
  archive?: string;
  /** Fichier MP4 retenu dans cet élément, et sa taille. */
  archiveFile?: string;
  archiveSize?: number;
  /** Image et durée du MP4 Archive (0 : inconnues). Absentes : fiche lue avant LAST-1678, à relire. */
  archiveHeight?: number;
  archiveWidth?: number;
  archiveDuration?: number;
  /** Image, taille et durée de la vidéo Commons (0 : inconnues), lues dans l'API Commons. */
  commonsHeight?: number;
  commonsWidth?: number;
  commonsSize?: number;
  commonsDuration?: number;
  /**
   * Version lisible d'une vidéo Commons en Ogg Theora (plus lue par Chrome, Edge ni Safari) : meilleure conversion WebM
   * que Commons fabrique lui-même (upload.wikimedia.org). Absente : l'original est lu tel quel.
   */
  commonsPlay?: string;
}

/** Fichier vidéo retenu dans une fiche Archive : taille, image et durée (0 quand la fiche ne les donne pas). */
export interface ArchiveFile {
  name: string;
  size: number;
  height: number;
  width: number;
  duration: number;
}

export interface LibresIndex {
  version: 1;
  /** 2 : index avec image, durée et conversions WebM (LAST-1678). Absent : index plus ancien, reconstruit au prochain Cron. */
  schema?: 2;
  generatedAt: number;
  /** Dernière année de publication admise (règle américaine). */
  publishedUpTo: number;
  /** Dernière année de décès admise pour un auteur (règle européenne). */
  deathUpTo: number;
  films: LibreFilm[];
}

/** Bornes de la règle « libre partout » pour l'année en cours. */
export function libreBounds(now: number): { publishedUpTo: number; deathUpTo: number } {
  const year = new Date(now).getUTCFullYear();
  return { publishedUpTo: year - 96, deathUpTo: year - 71 };
}

/**
 * Requête SPARQL : une ligne par (film, vidéo ou élément Archive, date, auteur). Le filtre des auteurs se fait ici, en code.
 * L'ordre est imposé (optimiseur coupé) : partir des vidéos et des éléments Archive, puis garder les films. Laissé à
 * l'optimiseur, Wikidata parcourt d'abord tous les films ayant un IMDb et dépasse sa limite de 60 s (LAST-1678).
 */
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
  /** Auteur → années de décès lues (vide : date absente ou illisible). */
  authors: Map<string, Set<number>>;
}

/** URL Commons utilisable, en https, ou undefined (autre hôte, format non vidéo). */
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

/** Préférence : WebM (lu partout sauf vieux Safari), puis MP4, puis Ogg. */
const commonsRank = (url: string): number => (/\.webm$/i.test(url) ? 0 : /\.mp4$/i.test(url) ? 1 : 2);

/**
 * Réponse SPARQL → films qui passent la règle « libre partout », du plus connu au moins connu. Les fichiers Archive ne
 * sont pas encore choisis (voir `resolveArchiveFiles`).
 */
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
  // Un même IMDb peut porter deux éléments Wikidata (doublon) : le premier qui passe la règle est gardé.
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

/**
 * Fichier MP4 à lire dans une fiche Archive (`/metadata/<id>`) : le plus lourd des MP4 entre 5 Mo et 8 Go, hors
 * bande-annonce. Élément retiré (`is_dark`), découpé en plusieurs fichiers d'origine ou sans MP4 utilisable : undefined.
 */
export function pickArchiveFile(json: unknown): ArchiveFile | undefined {
  if (!isRecord(json) || json.is_dark === true || !Array.isArray(json.files)) return undefined;
  // Film découpé en plusieurs fichiers (Nosferatu en 5 parties) : un seul MP4 n'en serait qu'un morceau, l'élément est écarté.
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

/** Nombre strictement positif lu dans une chaîne ou un nombre, sinon 0. */
const positive = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Durée Archive : secondes (« 5162.33 ») ou « h:mm:ss » / « mm:ss ». 0 si illisible. */
function durationOf(value: unknown): number {
  if (typeof value === 'number') return positive(value);
  if (typeof value !== 'string') return 0;
  if (/^\d+(\.\d+)?$/.test(value)) return positive(value);
  const parts = value.split(':');
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return 0;
  return Math.round(parts.reduce((total, part) => total * 60 + Number(part), 0));
}

/** Titre Commons (« File:Nom.webm ») d'une URL Special:FilePath. */
const commonsTitle = (url: string): string => 'File:' + decodeURIComponent(url.split('/Special:FilePath/')[1] ?? '').replace(/_/g, ' ');

interface CommonsInfo {
  height: number;
  width: number;
  size: number;
  duration: number;
  /** Conversion WebM à lire à la place d'un original Ogg (voir `LibreFilm.commonsPlay`). */
  play?: string;
}

/** Meilleure conversion WebM d'un original Ogg (hauteur la plus grande), servie par upload.wikimedia.org. */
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

/** Réponse `prop=videoinfo` de l'API Commons → titre normalisé → image, taille, durée (et conversion WebM d'un Ogg). */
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
      // Ogg Theora : plus lu par les navigateurs. Sans conversion WebM, l'entrée n'est pas gardée (vidéo écartée).
      const webm = bestWebmDerivative(info.derivatives);
      if (webm === undefined) continue;
      entry.play = webm.src;
      // La taille de la conversion n'est pas donnée : seule l'image change, la durée reste.
      entry.height = webm.height > 0 ? webm.height : Math.min(entry.height, 480);
      entry.width = 0;
      entry.size = 0;
    }
    out.set(page.title, entry);
  }
  // Titres demandés avec « _ » ou une casse différente : l'API les renvoie sous leur forme normalisée.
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

/**
 * Choisit le fichier MP4 de chaque élément Archive. Un fichier connu de l'index précédent est repris tel quel ; les autres
 * sont lus (6 en parallèle, 2000 au plus). Un film sans vidéo lisible (ni Commons, ni MP4 Archive) est retiré.
 */
async function resolveArchiveFiles(films: LibreFilm[], fetchFn: FetchFn, previous?: LibresIndex): Promise<LibreFilm[]> {
  const known = new Map<string, ArchiveFile>();
  for (const film of previous?.films ?? []) {
    // Une fiche lue avant que l'index garde l'image et la durée est relue une fois.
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
          // Fiche illisible : l'élément est ignoré à cette reconstruction.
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

/**
 * Image, taille et durée des vidéos Commons (API Commons, 50 titres par appel). Une vidéo déjà décrite dans l'index
 * précédent est reprise. Un appel en échec laisse les films sans ces informations : la vidéo reste proposée.
 */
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
      // API Commons indisponible : ces vidéos restent sans image ni durée jusqu'à la prochaine reconstruction.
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
    // Ogg sans conversion lisible (ou non décrit par l'API) : la vidéo Commons n'est pas proposée.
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

/** Construit l'index complet : requête Wikidata, règle « libre partout », fichiers Archive, informations Commons. */
export async function buildLibresIndex(fetchFn: FetchFn, now: number, previous?: LibresIndex): Promise<LibresIndex> {
  const bounds = libreBounds(now);
  const url = `${SPARQL_URL}?format=json&query=${encodeURIComponent(libresQuery(bounds.publishedUpTo))}`;
  const films = parseLibres(await getJson(fetchFn, url, 90_000), now);
  const withArchive = await resolveArchiveFiles(films, fetchFn, previous);
  return { version: 1, schema: 2, generatedAt: now, ...bounds, films: await resolveCommonsInfo(withArchive, fetchFn, previous) };
}

/** Index lu dans un corps stocké, ou undefined s'il est illisible. */
function parseLibresIndex(body: string): LibresIndex | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.films)) return undefined;
    return parsed as unknown as LibresIndex;
  } catch {
    return undefined;
  }
}

// ---------- Streams ----------

/** Catégorie de qualité de l'app (data/stream.ts) d'après la hauteur d'image ; 0 : inconnue. */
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
  /** Nom affiché comme provenance (pastille du panneau Sources). */
  label: string;
  codec: string;
  height?: number;
  sizeBytes?: number;
  duration?: number;
}

/**
 * Champs `laststream` attendus par l'app (data/stream.ts) : langue d'origine (film muet ou ancien), qualité d'après la
 * hauteur d'image, débit moyen d'après la taille et la durée (l'app en déduit la durée et l'adéquation à la connexion).
 */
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

/** Description courte : provenance, format, qualité et durée quand elles sont connues. */
function libreDescription(label: string, format: string, height: number, duration: number): string {
  const parts = [label, format];
  if (height > 0) parts.push(`${height}p`);
  if (duration > 0) parts.push(`${Math.round(duration / 60)} min`);
  return `${parts.join(' · ')}\nDomaine public, offert par Laststream`;
}

/** Liens directs d'un film libre : Archive (MP4, lu partout) d'abord, puis Commons. */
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
    // Un Ogg n'est lu que par sa conversion WebM ; sans elle (index d'avant LAST-1678), il n'est pas proposé.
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

// ---------- Service ----------

export interface LibresService {
  /** Index en mémoire (relu dans le stockage au plus une fois par heure), sans jamais le construire. */
  current(): Promise<LibresIndex | undefined>;
  /** Film libre de cet IMDb, ou undefined. */
  film(imdb: string): Promise<LibreFilm | undefined>;
  /** Page (1…) des films ayant une fiche TMDB. Sans stockage, lance la construction en arrière-plan à la première demande. */
  page(page: number): Promise<{ results: { tmdb: number; imdb: string; year: number }[]; total: number }>;
  /** Reconstruit l'index s'il manque ou date de plus d'une semaine (Cron, ou arrière-plan sous Node). */
  refresh(force?: boolean): Promise<'written' | 'fresh' | 'failed'>;
}

export interface LibresRuntime {
  store: RowBlobStore | undefined;
  fetch: FetchFn;
  now: () => number;
  background: (work: Promise<unknown>) => void;
}

/** Service des classiques libres. Sous Node sans stockage, l'index vit seulement en mémoire. */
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
        // Une reconstruction vide (Wikidata en panne partielle) ne remplace jamais un index existant.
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
      // Sous Node (sans stockage), la première demande lance la construction, puis une reconstruction par semaine.
      if (rt.store === undefined) rt.background(refresh());
      // Seuls les films qui ont au moins une vidéo lisible sont montrés : un clic doit lancer le film.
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

/**
 * Service partagé d'une application (clé : ses dépendances), créé au premier besoin, quand la plateforme est installée.
 * `store` : stockage des rangées (R2 sous Workers, absent sous Node).
 */
function libresFor(key: object, make: () => LibresRuntime): LibresService {
  let service = services.get(key);
  if (service === undefined) {
    service = createLibres(make());
    services.set(key, service);
  }
  return service;
}

/** Service de l'application : stockage des rangées (R2 sous Workers, absent sous Node), fetch injecté ou celui de la plateforme. */
export function libresOfDeps(deps: { rowBlobs?: RowBlobStore; fetch?: typeof fetch }): LibresService {
  return libresFor(deps, () => ({
    store: deps.rowBlobs ?? platform().rowBlobs,
    fetch: deps.fetch ?? platform().http.fetch,
    now: () => Date.now(),
    background: (work) => platform().scheduler.background(work),
  }));
}
