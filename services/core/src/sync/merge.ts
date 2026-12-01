/**
 * Fusion entre un profil Laststream et un service (Trakt, Simkl). Fonctions pures, testées. Règles de conflit :
 *
 * - Vus : union. Un film ou un épisode vu d'un côté devient vu de l'autre, avec sa date. Rien n'est jamais « dé-vu »
 *   par la synchro (un retrait d'historique reste un geste manuel, de chaque côté).
 * - « Ma liste » ↔ watchlist : fusion à trois voies avec l'instantané de la dernière synchro. Un ajout d'un côté est
 *   ajouté de l'autre ; un retrait d'un côté est retiré de l'autre. Exception : un titre retiré de la watchlist alors
 *   qu'il a été vu (le service le fait seul après un visionnage) reste dans « Ma liste ».
 * - Reprises : une lecture en pause sur le service n'avance la position du profil que si elle est plus récente et que
 *   l'épisode n'est pas déjà vu ; une progression locale plus récente n'est jamais écrasée.
 */

import type { MediaType } from '../user/store.js';
import type { SyncLibraryRow, SyncLocalData, SyncLocalWrites, SyncProgressRow } from './store.js';
import type { SyncOptions, SyncState } from './types.js';

interface RemoteIds {
  tmdb?: number | null;
  imdb?: string | null;
  tvdb?: number | null;
  trakt?: number;
  simkl?: number;
}

interface RemoteEpisode {
  season: number;
  episode: number;
  at?: string;
}

/** Données lues sur le service, sous une forme commune à Trakt et Simkl. */
export interface RemoteData {
  watchedMovies: { ids: RemoteIds; title: string; at?: string }[];
  watchedShows: { ids: RemoteIds; title: string; episodes: RemoteEpisode[] }[];
  list: { type: MediaType; ids: RemoteIds; title: string; at?: string }[];
  playback: { type: MediaType; ids: RemoteIds; title: string; season?: number; episode?: number; progress: number; pausedAt: string; runtimeMin?: number | null }[];
  /**
   * Titres rangés ailleurs que dans la watchlist chez le service (Simkl : en cours, en pause, terminés, abandonnés) : ni
   * ajoutés à la watchlist, ni retirés de « Ma liste » parce qu'ils n'y sont pas.
   */
  locked?: { type: MediaType; ids: RemoteIds }[];
}

/** Envois vers le service. */
export interface RemotePush {
  history: {
    movies: { ids: RemoteIds; at: string }[];
    shows: { ids: RemoteIds; episodes: RemoteEpisode[] }[];
  };
  listAdd: { type: MediaType; ids: RemoteIds }[];
  listRemove: { type: MediaType; ids: RemoteIds }[];
}

export interface MergeCounts {
  watchedIn: number;
  watchedOut: number;
  listIn: number;
  listOut: number;
  listRemovedIn: number;
  listRemovedOut: number;
  resumeIn: number;
}

export interface MergePlan {
  local: SyncLocalWrites;
  remote: RemotePush;
  /** Nouvel instantané (à enregistrer seulement si les envois ont réussi). */
  localList: string[];
  remoteList: string[];
  counts: MergeCounts;
}

const IMDB = /^tt\d{1,12}$/;

/** Identifiants nettoyés : TMDB entier positif, IMDb au bon format. */
function clean(ids: RemoteIds): { tmdb: number | null; imdb: string | null } {
  const tmdb = typeof ids.tmdb === 'number' && Number.isSafeInteger(ids.tmdb) && ids.tmdb > 0 ? ids.tmdb : null;
  const imdb = typeof ids.imdb === 'string' && IMDB.test(ids.imdb) ? ids.imdb : null;
  return { tmdb, imdb };
}

/**
 * Clés canoniques des titres : `movie:tmdb:603`, sinon `movie:imdb:tt0133093`. Un titre connu d'un côté par IMDb seul et
 * de l'autre par TMDB et IMDb retombe sur la même clé grâce aux alias appris en lisant les deux côtés.
 */
class Keys {
  private readonly imdbToTmdb = new Map<string, number>();

  learn(type: MediaType, tmdb: number | null, imdb: string | null): void {
    if (tmdb !== null && imdb !== null) this.imdbToTmdb.set(`${type}:${imdb}`, tmdb);
  }

  key(type: MediaType, tmdb: number | null, imdb: string | null): string | null {
    const t = tmdb ?? (imdb !== null ? this.imdbToTmdb.get(`${type}:${imdb}`) ?? null : null);
    if (t !== null) return `${type}:tmdb:${t}`;
    return imdb !== null ? `${type}:imdb:${imdb}` : null;
  }
}

const epKey = (season: number, episode: number): string => `${season}:${episode}`;

interface LocalTitle {
  type: MediaType;
  tmdbId: number | null;
  imdbId: string | null;
  /** Épisodes terminés (film : « 0:0 ») → date. */
  finished: Map<string, string>;
  rows: Map<string, SyncProgressRow>;
}

function localTitles(rows: readonly SyncProgressRow[], keys: Keys): Map<string, LocalTitle> {
  const out = new Map<string, LocalTitle>();
  for (const r of rows) keys.learn(r.type, r.tmdbId, r.imdbId);
  for (const r of rows) {
    const k = keys.key(r.type, r.tmdbId, r.imdbId);
    if (k === null) continue;
    let t = out.get(k);
    if (t === undefined) {
      t = { type: r.type, tmdbId: r.tmdbId, imdbId: r.imdbId, finished: new Map(), rows: new Map() };
      out.set(k, t);
    }
    t.tmdbId ??= r.tmdbId;
    t.imdbId ??= r.imdbId;
    const ek = r.type === 'movie' ? epKey(0, 0) : epKey(r.season, r.episode);
    t.rows.set(ek, r);
    if (r.finished) t.finished.set(ek, r.updatedAt);
  }
  return out;
}

/** Date ISO valide, ou `fallback`. */
function iso(at: string | undefined, fallback: string): string {
  if (at === undefined) return fallback;
  const t = Date.parse(at);
  return Number.isFinite(t) ? new Date(t).toISOString() : fallback;
}

const remoteIdsOf = (tmdb: number | null, imdb: string | null): RemoteIds => ({ ...(tmdb !== null ? { tmdb } : {}), ...(imdb !== null ? { imdb } : {}) });

export function emptyPlan(): MergePlan {
  return {
    local: { watched: [], libraryAdd: [], libraryRemove: [], progress: [] },
    remote: { history: { movies: [], shows: [] }, listAdd: [], listRemove: [] },
    localList: [],
    remoteList: [],
    counts: { watchedIn: 0, watchedOut: 0, listIn: 0, listOut: 0, listRemovedIn: 0, listRemovedOut: 0, resumeIn: 0 },
  };
}

export function mergePlan(local: SyncLocalData, remote: RemoteData, state: SyncState, options: SyncOptions, now: string): MergePlan {
  const plan = emptyPlan();
  const keys = new Keys();
  for (const r of local.library) keys.learn(r.type, r.tmdbId, r.imdbId);
  for (const m of remote.watchedMovies) { const c = clean(m.ids); keys.learn('movie', c.tmdb, c.imdb); }
  for (const s of remote.watchedShows) { const c = clean(s.ids); keys.learn('series', c.tmdb, c.imdb); }
  for (const l of remote.list) { const c = clean(l.ids); keys.learn(l.type, c.tmdb, c.imdb); }
  for (const l of remote.locked ?? []) { const c = clean(l.ids); keys.learn(l.type, c.tmdb, c.imdb); }
  const titles = localTitles(local.progress, keys);

  // Vus côté service, par clé.
  const remoteWatched = new Map<string, { type: MediaType; tmdb: number | null; imdb: string | null; title: string; eps: Map<string, string | undefined> }>();
  for (const m of remote.watchedMovies) {
    const c = clean(m.ids);
    const k = keys.key('movie', c.tmdb, c.imdb);
    if (k !== null) remoteWatched.set(k, { type: 'movie', ...c, title: m.title, eps: new Map([[epKey(0, 0), m.at]]) });
  }
  for (const s of remote.watchedShows) {
    const c = clean(s.ids);
    const k = keys.key('series', c.tmdb, c.imdb);
    if (k === null) continue;
    const eps = new Map<string, string | undefined>();
    for (const e of s.episodes) if (Number.isInteger(e.season) && e.season >= 0 && Number.isInteger(e.episode) && e.episode > 0) eps.set(epKey(e.season, e.episode), e.at);
    if (eps.size) remoteWatched.set(k, { type: 'series', ...c, title: s.title, eps });
  }

  if (options.history) {
    // Service → profil : épisodes et films vus manquants, regroupés par date (une écriture garde une seule date).
    for (const [k, r] of remoteWatched) {
      const mine = titles.get(k);
      const tmdbId = mine?.tmdbId ?? r.tmdb;
      const imdbId = mine?.imdbId ?? r.imdb;
      const byDate = new Map<string, { season: number; episode: number }[]>();
      for (const [ek, at] of r.eps) {
        if (mine?.finished.has(ek)) continue;
        const [season, episode] = ek.split(':').map(Number) as [number, number];
        const when = iso(at, now);
        const list = byDate.get(when) ?? [];
        list.push({ season, episode });
        byDate.set(when, list);
      }
      for (const [updatedAt, episodes] of byDate) {
        plan.local.watched.push({ type: r.type, tmdbId, imdbId, episodes, watched: true, updatedAt });
        plan.counts.watchedIn += episodes.length;
      }
    }
    // Profil → service : vus absents du service.
    for (const [k, t] of titles) {
      const theirs = remoteWatched.get(k);
      const missing = [...t.finished].filter(([ek]) => !theirs?.eps.has(ek) && (t.type === 'movie' || ek !== epKey(0, 0)));
      if (!missing.length) continue;
      const ids = remoteIdsOf(t.tmdbId, t.imdbId);
      if (t.type === 'movie') {
        plan.remote.history.movies.push({ ids, at: iso(missing[0]?.[1], now) });
      } else {
        plan.remote.history.shows.push({
          ids,
          episodes: missing.map(([ek, at]) => {
            const [season, episode] = ek.split(':').map(Number) as [number, number];
            return { season, episode, at: iso(at, now) };
          }),
        });
      }
      plan.counts.watchedOut += missing.length;
    }
  }

  // « À regarder plus tard » ↔ watchlist, fusion à trois voies.
  const localByKey = new Map<string, SyncLibraryRow>();
  for (const r of local.library) {
    const k = keys.key(r.type, r.tmdbId, r.imdbId);
    if (k !== null) localByKey.set(k, r);
  }
  const remoteByKey = new Map<string, RemoteData['list'][number]>();
  for (const l of remote.list) {
    const c = clean(l.ids);
    const k = keys.key(l.type, c.tmdb, c.imdb);
    if (k !== null) remoteByKey.set(k, l);
  }
  if (!options.watchlist) {
    plan.localList = state.localList ?? [];
    plan.remoteList = state.remoteList ?? [];
    return withPlayback(plan, local, remote, titles, keys, options);
  }
  const canon = (list: readonly string[] | undefined): Set<string> => new Set((list ?? []).map((k) => canonKey(k, keys)));
  const SL = canon(state.localList);
  const SR = canon(state.remoteList);
  const L = new Set(localByKey.keys());
  const R = new Set(remoteByKey.keys());
  const finalLocal = new Set(L);
  const finalRemote = new Set(R);
  const watchedAnywhere = (k: string): boolean => remoteWatched.has(k) || (titles.get(k)?.finished.size ?? 0) > 0;
  const locked = new Set<string>();
  for (const l of remote.locked ?? []) {
    const c = clean(l.ids);
    const k = keys.key(l.type, c.tmdb, c.imdb);
    if (k !== null) locked.add(k);
  }

  for (const k of R) {
    if (L.has(k)) continue;
    const item = remoteByKey.get(k)!;
    const c = clean(item.ids);
    if (SL.has(k)) {
      // Retiré de « À regarder plus tard » depuis la dernière synchro : retiré aussi de la watchlist.
      plan.remote.listRemove.push({ type: item.type, ids: remoteIdsOf(c.tmdb, c.imdb) });
      finalRemote.delete(k);
      plan.counts.listRemovedOut += 1;
    } else {
      plan.local.libraryAdd.push({ type: item.type, tmdbId: c.tmdb, imdbId: c.imdb, title: item.title || String(c.tmdb ?? c.imdb), poster: null, addedAt: iso(item.at, now) });
      finalLocal.add(k);
      plan.counts.listIn += 1;
    }
  }
  for (const k of L) {
    if (R.has(k) || locked.has(k)) continue;
    const row = localByKey.get(k)!;
    if (SR.has(k)) {
      // Retiré de la watchlist depuis la dernière synchro. Vu entre-temps : le service l'a retiré seul, on le garde, et
      // l'instantané le garde aussi côté service pour qu'il ne soit pas renvoyé dans la watchlist à la synchro suivante.
      if (watchedAnywhere(k)) {
        finalRemote.add(k);
        continue;
      }
      plan.local.libraryRemove.push({ type: row.type, tmdbId: row.tmdbId, imdbId: row.imdbId });
      finalLocal.delete(k);
      plan.counts.listRemovedIn += 1;
    } else {
      plan.remote.listAdd.push({ type: row.type, ids: remoteIdsOf(row.tmdbId, row.imdbId) });
      finalRemote.add(k);
      plan.counts.listOut += 1;
    }
  }
  plan.localList = [...finalLocal].sort();
  plan.remoteList = [...finalRemote].sort();
  return withPlayback(plan, local, remote, titles, keys, options);
}

/** Clé d'instantané relue avec les alias connus (une clé IMDb devient TMDB si l'alias est appris depuis). */
function canonKey(k: string, keys: Keys): string {
  const m = /^(movie|series):imdb:(tt\d+)$/.exec(k);
  return m ? keys.key(m[1] as MediaType, null, m[2]!) ?? k : k;
}

function withPlayback(plan: MergePlan, _local: SyncLocalData, remote: RemoteData, titles: Map<string, LocalTitle>, keys: Keys, options: SyncOptions): MergePlan {
  if (!options.playback) return plan;
  for (const p of remote.playback) {
    if (!(p.progress > 1 && p.progress < 95)) continue;
    const c = clean(p.ids);
    const k = keys.key(p.type, c.tmdb, c.imdb);
    if (k === null) continue;
    const mine = titles.get(k);
    const tmdbId = mine?.tmdbId ?? c.tmdb;
    if (tmdbId === null) continue; // « Reprendre » s'appuie sur l'identifiant TMDB
    const season = p.type === 'movie' ? 0 : p.season ?? -1;
    const episode = p.type === 'movie' ? 0 : p.episode ?? -1;
    if (season < 0 || episode <= (p.type === 'movie' ? -1 : 0)) continue;
    const row = mine?.rows.get(epKey(season, episode));
    const pausedAt = iso(p.pausedAt, '');
    if (!pausedAt) continue;
    if (row && (row.finished || row.updatedAt >= pausedAt)) continue;
    const duration = row && row.durationSec > 0 ? row.durationSec : (p.runtimeMin ?? 0) * 60;
    if (!(duration > 0)) continue;
    plan.local.progress.push({
      type: p.type,
      tmdbId,
      imdbId: mine?.imdbId ?? c.imdb,
      season,
      episode,
      positionSec: Math.floor((duration * p.progress) / 100),
      durationSec: Math.floor(duration),
      updatedAt: pausedAt,
      finished: false,
    });
    plan.counts.resumeIn += 1;
  }
  return plan;
}

/** Empreinte des données du profil : change dès qu'un vu, une progression ou un titre de « Ma liste » change. */
export function localPrint(local: SyncLocalData): string {
  let max = '';
  let finished = 0;
  for (const r of local.progress) {
    if (r.updatedAt > max) max = r.updatedAt;
    if (r.finished) finished += 1;
  }
  const list = local.library.map((r) => `${r.type}:${r.tmdbId ?? r.imdbId}`).sort().join(',');
  let h = 0;
  for (let i = 0; i < list.length; i += 1) h = (Math.imul(h, 31) + list.charCodeAt(i)) | 0;
  return `${local.progress.length}/${finished}/${max}/${local.library.length}/${h}`;
}
