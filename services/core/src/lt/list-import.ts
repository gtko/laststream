/**
 * Import d'une liste publique d'un autre service pour une rangée de l'accueil (`GET /lt/list-import?url=`) :
 * MDBList (clé du serveur), Trakt (identifiant d'application du serveur) et TMDB. Renvoie les identifiants TMDB, dans
 * l'ordre de la liste, gardés 12 h en cache : la rangée suit la liste d'origine sans appel à chaque ouverture.
 * IMDb et Letterboxd n'ont pas d'API ouverte : l'app importe leur export CSV (résolu côté client).
 */
import { getJson, LtError, type LtContext } from './context.js';
import { tmdbGet } from './providers.js';

export type ListSource =
  | { kind: 'mdblist'; user: string; slug: string }
  | { kind: 'trakt'; user: string; slug: string }
  | { kind: 'tmdb'; id: string };

export interface ImportedItem {
  type: 'movie' | 'tv';
  id: number;
}

export interface ImportedList {
  source: ListSource['kind'];
  title: string;
  items: ImportedItem[];
}

export interface ImportKeys {
  tmdbToken?: string;
  mdblistApiKey?: string;
  traktClientId?: string;
}

/** Titres gardés au plus par liste. */
export const IMPORT_MAX_ITEMS = 500;
const IMPORT_TTL_MS = 12 * 3600e3;
const SEGMENT = /^[A-Za-z0-9._~-]{1,120}$/;

/** Reconnaît l'adresse d'une liste publique ; null pour un service non pris en charge ou une adresse invalide. */
export function parseListUrl(raw: string): ListSource | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  if (!parts.every((p) => SEGMENT.test(p))) return null;
  if (host === 'mdblist.com' && parts[0] === 'lists' && parts.length >= 3) return { kind: 'mdblist', user: parts[1] as string, slug: parts[2] as string };
  if (host === 'trakt.tv' && parts[0] === 'users' && parts[2] === 'lists' && parts.length >= 4) return { kind: 'trakt', user: parts[1] as string, slug: parts[3] as string };
  const tmdb = host === 'themoviedb.org' && parts[0] === 'list' ? /^(\d{1,10})/.exec(parts[1] ?? '') : null;
  return tmdb ? { kind: 'tmdb', id: tmdb[1] as string } : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positiveId = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/** Ajoute un titre s'il est valide et pas déjà là. */
function push(out: ImportedItem[], seen: Set<string>, type: ImportedItem['type'] | null, id: number | null): void {
  if (type === null || id === null || out.length >= IMPORT_MAX_ITEMS) return;
  const key = `${type}:${id}`;
  if (seen.has(key)) return;
  seen.add(key);
  out.push({ type, id });
}

const mediaOf = (v: unknown): ImportedItem['type'] | null => (v === 'movie' ? 'movie' : v === 'show' || v === 'tv' ? 'tv' : null);

/** Réponse MDBList (`{ movies, shows }` ou tableau) : `id` est l'identifiant TMDB, `mediatype` movie ou show. */
export function mdblistItems(body: unknown): ImportedItem[] {
  const list = Array.isArray(body) ? body : isRecord(body) ? [...(Array.isArray(body.movies) ? body.movies : []), ...(Array.isArray(body.shows) ? body.shows : [])] : [];
  const out: ImportedItem[] = [];
  const seen = new Set<string>();
  for (const it of list) {
    if (!isRecord(it)) continue;
    const ids = isRecord(it.ids) ? it.ids : {};
    push(out, seen, mediaOf(it.mediatype), positiveId(it.tmdb_id) ?? positiveId(ids.tmdb) ?? positiveId(it.id));
  }
  return out;
}

/** Réponse Trakt : `[{ type: 'movie' | 'show', movie | show: { ids: { tmdb } } }]` (épisodes et personnes ignorés). */
export function traktItems(body: unknown): ImportedItem[] {
  const out: ImportedItem[] = [];
  const seen = new Set<string>();
  for (const it of Array.isArray(body) ? body : []) {
    if (!isRecord(it)) continue;
    const type = mediaOf(it.type);
    const media = it.type === 'movie' ? it.movie : it.show;
    const ids = isRecord(media) && isRecord(media.ids) ? media.ids : {};
    push(out, seen, type, positiveId(ids.tmdb));
  }
  return out;
}

/** Réponse TMDB `list/{id}` : `items` avec `media_type`. */
export function tmdbListItems(body: unknown): { title: string; items: ImportedItem[] } {
  const out: ImportedItem[] = [];
  const seen = new Set<string>();
  const rec = isRecord(body) ? body : {};
  for (const it of Array.isArray(rec.items) ? rec.items : []) {
    if (isRecord(it)) push(out, seen, mediaOf(it.media_type), positiveId(it.id));
  }
  return { title: typeof rec.name === 'string' ? rec.name.slice(0, 80) : '', items: out };
}

const need = (value: string | undefined, service: string): string => {
  if (value === undefined || value === '') throw new LtError(404, 'service_not_configured', service);
  return value;
};

async function fetchList(ctx: LtContext, src: ListSource, keys: ImportKeys): Promise<ImportedList> {
  if (src.kind === 'mdblist') {
    const key = need(keys.mdblistApiKey, 'mdblist');
    const url = `https://api.mdblist.com/lists/${encodeURIComponent(src.user)}/${encodeURIComponent(src.slug)}/items?limit=${IMPORT_MAX_ITEMS}&apikey=${encodeURIComponent(key)}`;
    return { source: 'mdblist', title: '', items: mdblistItems(await getJson(ctx, url)) };
  }
  if (src.kind === 'trakt') {
    const clientId = need(keys.traktClientId, 'trakt');
    const url = `https://api.trakt.tv/users/${encodeURIComponent(src.user)}/lists/${encodeURIComponent(src.slug)}/items/movie,show`;
    const headers = { 'content-type': 'application/json', 'trakt-api-version': '2', 'trakt-api-key': clientId };
    return { source: 'trakt', title: '', items: traktItems(await getJson(ctx, url, { headers })) };
  }
  const body = await tmdbGet(ctx, need(keys.tmdbToken, 'tmdb'), `list/${src.id}`);
  return { source: 'tmdb', ...tmdbListItems(body) };
}

/** Titres d'une liste publique, en cache 12 h (partagé : la liste est publique). */
export function importList(ctx: LtContext, rawUrl: string, keys: ImportKeys): Promise<ImportedList> {
  const src = parseListUrl(rawUrl);
  if (src === null) throw new LtError(400, 'unsupported_list');
  const id = src.kind === 'tmdb' ? src.id : `${src.user}/${src.slug}`;
  return ctx.state.cache.get(`listimport:${src.kind}:${id.toLowerCase()}`, IMPORT_TTL_MS, () => fetchList(ctx, src, keys), { swr: true });
}
