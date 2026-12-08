/*
 * Titres des rangées ajoutées à l'accueil (data/homeLayout.ts) : discover TMDB (genre, studio, règle), dossier du
 * catalogue de collections, phrase pour l'IA (/lt/describe, en cache sur le serveur), liste faite à la main ou importée.
 * Les titres sont rendus bruts (forme TMDB, `media_type` posé) : l'interface les filtre et les enregistre.
 * Aussi : lecture des exports CSV d'IMDb et de Letterboxd, résolus en titres TMDB.
 */
import { api, postLt, tmdb, type Json } from './lt';
import { folderById, loadCatalog } from './collections/catalog';
import { newCtx, resolveUntil } from './collections/engine';
import type { RowSource } from './homeLayout';
import { GENRE_OPTIONS } from './homeFilters';
import { getLocale } from '../i18n';

/** Titres demandés au plus pour une rangée (une rangée en montre une vingtaine). */
export const ROW_WANT = 24;
const DESCRIBE_TIMEOUT_MS = 25_000;
const PARALLEL = 6;

export type RawTitle = Record<string, Json> & { id: number; media_type: 'movie' | 'tv' };

const withType = (list: unknown, type: 'movie' | 'tv' | null): RawTitle[] =>
  (Array.isArray(list) ? list : [])
    .filter((r): r is Record<string, Json> => typeof r === 'object' && r !== null && typeof r.id === 'number')
    .map((r) => ({ ...r, id: r.id as number, media_type: (type ?? (r.media_type === 'tv' ? 'tv' : 'movie')) as 'movie' | 'tv' }))
    .filter((r) => r.media_type === 'movie' || r.media_type === 'tv');

/** Exécute `fn` sur chaque élément, `PARALLEL` à la fois, dans l'ordre. */
async function mapLimit<T, R>(list: T[], fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(list.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, worker));
  return out;
}

/** Fiches TMDB des clés `movie:603`, dans l'ordre ; une fiche introuvable est sautée. */
export async function titlesOfKeys(keys: string[], want = ROW_WANT): Promise<RawTitle[]> {
  const picked = keys.slice(0, want);
  const got = await mapLimit(picked, async (k) => {
    const [type, id] = k.split(':');
    if ((type !== 'movie' && type !== 'tv') || !/^\d+$/.test(id ?? '')) return null;
    const j = await tmdb(type + '/' + id).catch(() => null);
    return j && typeof j.id === 'number' ? withType([j], type)[0] ?? null : null;
  });
  return got.filter((x): x is RawTitle => x !== null);
}

const languageOf = (): string => (/^[a-z]{2,3}(-[A-Z]{2})?$/.test(getLocale()) ? getLocale() : 'en');

async function folderTitles(id: string): Promise<RawTitle[]> {
  const folder = folderById(await loadCatalog(), id);
  if (!folder) return [];
  const res = await resolveUntil(folder, 1, newCtx(), {}, ROW_WANT);
  return withType(res.items, null);
}

/** Clés `type:id` d'une liste publique importée (MDBList, Trakt, TMDB), servie et mise en cache par le serveur. */
export async function importedKeys(url: string): Promise<{ keys: string[]; title: string; source: string }> {
  const j = await api('list-import', { url });
  const items: Array<{ type: string; id: number }> = Array.isArray(j?.items) ? j.items : [];
  return { keys: items.map((it) => it.type + ':' + it.id), title: typeof j?.title === 'string' ? j.title : '', source: String(j?.source ?? '') };
}

/** Titres d'une rangée ajoutée. Une source en panne rend une liste vide (la rangée ne s'affiche pas). */
export async function fetchRowTitles(src: RowSource): Promise<RawTitle[]> {
  try {
    if (src.k === 'disc') return withType((await tmdb('discover/' + src.t, { include_adult: 'false', ...src.p }))?.results, src.t);
    if (src.k === 'folder') return await folderTitles(src.id);
    if (src.k === 'ai') {
      const j = await postLt('describe', { query: src.q, language: languageOf() }, { timeoutMs: DESCRIBE_TIMEOUT_MS });
      return withType(j?.items, null);
    }
    if (src.k === 'list') return await titlesOfKeys(src.keys);
    return await titlesOfKeys((await importedKeys(src.url)).keys);
  } catch {
    return [];
  }
}

// ---------- Exports CSV (IMDb, Letterboxd) ----------

export type CsvEntry = { imdb: string } | { title: string; year: number | null };

/** Découpe une ligne CSV (guillemets doublés, virgules dans les champs). */
export function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted && c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/**
 * Lit un export CSV : IMDb (colonne `Const`, identifiants tt) ou Letterboxd (colonnes `Name` et `Year`). Les lignes
 * d'en-tête qui précèdent le tableau (export de liste Letterboxd) sont sautées. Null si le format est inconnu.
 */
export function parseCsvList(text: string, max = 100): CsvEntry[] | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = lines.findIndex((l) => { const c = csvCells(l).map((x) => x.toLowerCase()); return c.includes('const') || (c.includes('name') && c.includes('year')); });
  if (head === -1) return null;
  const cols = csvCells(lines[head] as string).map((x) => x.toLowerCase());
  const at = (name: string): number => cols.indexOf(name);
  const out: CsvEntry[] = [];
  for (const line of lines.slice(head + 1)) {
    const c = csvCells(line);
    const imdb = at('const') >= 0 ? c[at('const')] ?? '' : '';
    if (/^tt\d{5,10}$/.test(imdb)) out.push({ imdb });
    else if (at('name') >= 0 && c[at('name')]) out.push({ title: c[at('name')] as string, year: Number(c[at('year')]) || null });
    if (out.length >= max) break;
  }
  return out;
}

async function resolveEntry(e: CsvEntry): Promise<string | null> {
  if ('imdb' in e) {
    const j = await tmdb('find/' + e.imdb, { external_source: 'imdb_id' }).catch(() => null);
    const m = j?.movie_results?.[0];
    const t = j?.tv_results?.[0];
    return m ? 'movie:' + m.id : t ? 'tv:' + t.id : null;
  }
  const j = await tmdb('search/movie', { query: e.title, ...(e.year ? { primary_release_year: String(e.year) } : {}) }).catch(() => null);
  const hit = j?.results?.[0];
  return hit && typeof hit.id === 'number' ? 'movie:' + hit.id : null;
}

/** Clés TMDB des lignes d'un export CSV, dans l'ordre, sans doublon. */
export async function resolveCsv(entries: CsvEntry[]): Promise<string[]> {
  const keys = await mapLimit(entries, resolveEntry);
  return [...new Set(keys.filter((k): k is string => k !== null))];
}

// ---------- Genres et règles ----------


const MOVIE_GENRES = new Set([28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 10770, 53, 10752, 37]);
const TV_GENRES = new Set([10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766, 10767, 10768, 37]);

/** Genres TMDB proposés pour un type (libellé, identifiant), sans les catégories dérivées. */
export function genreChoices(type: 'movie' | 'tv'): Array<{ label: string; id: number }> {
  const set = type === 'movie' ? MOVIE_GENRES : TV_GENRES;
  const out: Array<{ label: string; id: number }> = [];
  for (const g of GENRE_OPTIONS) {
    const id = g.ids.find((x): x is number => typeof x === 'number' && set.has(x));
    if (id !== undefined) out.push({ label: g.label, id });
  }
  return out;
}

export interface Rule {
  type: 'movie' | 'tv';
  genre: number | null;
  from: number | null;
  to: number | null;
  /** Note minimale sur 10 (0 = aucune). */
  rating: number;
  sort: 'popularity' | 'rating' | 'recent';
}

const SORTS: Record<Rule['sort'], string> = { popularity: 'popularity.desc', rating: 'vote_average.desc', recent: 'date' };

/** Paramètres discover d'une règle (genre, années, note, ordre). */
export function ruleParams(r: Rule): Record<string, string> {
  const date = r.type === 'tv' ? 'first_air_date' : 'primary_release_date';
  const p: Record<string, string> = { sort_by: r.sort === 'recent' ? date + '.desc' : SORTS[r.sort] };
  if (r.genre !== null) p.with_genres = String(r.genre);
  if (r.from !== null) p[date + '.gte'] = r.from + '-01-01';
  if (r.to !== null) p[date + '.lte'] = r.to + '-12-31';
  if (r.rating > 0) p['vote_average.gte'] = String(r.rating);
  // Un classement par note a besoin d'un minimum de votes, sinon il remonte des fiches confidentielles.
  if (r.rating > 0 || r.sort === 'rating') p['vote_count.gte'] = r.type === 'tv' ? '100' : '200';
  return p;
}
