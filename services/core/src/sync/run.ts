/**
 * Exécution d'une synchro Trakt pour un profil : jetons (rafraîchis au besoin), lecture des deux côtés, fusion
 * (merge.ts), écritures locales en une transaction, envois au service, nouvel instantané. Une synchro sans changement
 * d'un côté ni de l'autre (dernières activités Trakt et empreinte du profil identiques) s'arrête après deux lectures.
 */

import { decryptJson, encryptJson } from '../config/codec.js';
import { getServerServices, type ServerServicesEnv } from '../config/server-services.js';
import type { UserRepo } from '../user/repo.js';
import type { MediaType } from '../user/store.js';
import { emptyPlan, localPrint, mergePlan, type MergeCounts, type RemoteData, type RemotePush } from './merge.js';
import {
  type FetchFn,
  type HistoryPush,
  type ListPush,
  TraktClient,
  TraktError,
  type TraktIds,
  type TraktTokenResponse,
} from './trakt.js';
import type { SyncLinkRecord, SyncService, SyncTokens } from './types.js';

/** Rafraîchir le jeton quand il expire dans moins d'une heure. */
const REFRESH_MARGIN_MS = 3600_000;
/** Bail d'une synchro : au-delà, une autre synchro peut repartir (synchro interrompue). */
const RUN_LEASE_MS = 5 * 60_000;
/** Trakt limite les écritures à une par seconde et par utilisateur. */
const POST_GAP_MS = 1100;
const HISTORY_CHUNK = 250;
const LIST_CHUNK = 250;

const sealPurpose = (service: SyncService, profileId: string): string => `sync-${service}:${profileId}`;

export function sealTokens(tokens: SyncTokens, service: SyncService, profileId: string, secret: string): string {
  return encryptJson(tokens, secret, sealPurpose(service, profileId));
}

export function openTokens(sealed: string, service: SyncService, profileId: string, secret: string): SyncTokens | null {
  try {
    const v = decryptJson(sealed, secret, sealPurpose(service, profileId));
    if (typeof v !== 'object' || v === null) return null;
    const t = v as Record<string, unknown>;
    if (typeof t.access !== 'string') return null;
    return { access: t.access, ...(typeof t.refresh === 'string' ? { refresh: t.refresh } : {}), expiresAt: typeof t.expiresAt === 'number' ? t.expiresAt : 0 };
  } catch {
    return null;
  }
}

export function tokensOfTrakt(r: TraktTokenResponse): SyncTokens {
  const created = typeof r.created_at === 'number' ? r.created_at * 1000 : Date.now();
  return { access: r.access_token, refresh: r.refresh_token, expiresAt: created + Math.max(0, r.expires_in) * 1000 };
}

/** Client Trakt avec les identifiants de l'application, ou null si le propriétaire ne les a pas encore posés. */
export async function traktClient(env: ServerServicesEnv, fetchFn: FetchFn): Promise<TraktClient | null> {
  const keys = await getServerServices(env);
  if (!keys.traktClientId || !keys.traktClientSecret) return null;
  return new TraktClient({ clientId: keys.traktClientId, clientSecret: keys.traktClientSecret }, fetchFn);
}

export async function servicesConfigured(env: ServerServicesEnv): Promise<Record<SyncService, boolean>> {
  const keys = await getServerServices(env);
  return { trakt: !!(keys.traktClientId && keys.traktClientSecret), simkl: !!(keys.simklClientId && keys.simklClientSecret) };
}

export class SyncRunError extends Error {
  constructor(readonly code: 'not_configured' | 'reconnect' | 'busy' | 'unavailable' | 'not_linked') {
    super(code);
    this.name = 'SyncRunError';
  }
}

export interface SyncDeps {
  users: UserRepo;
  client: TraktClient;
  secret: string;
  /** Attente entre deux écritures (remplacée dans les tests). */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Jeton d'accès valide (rafraîchi et réenregistré si besoin). */
export async function accessToken(link: SyncLinkRecord, deps: SyncDeps): Promise<string> {
  const tokens = openTokens(link.sealed, link.service, link.profileId, deps.secret);
  if (tokens === null) throw new SyncRunError('reconnect');
  const now = deps.now?.() ?? Date.now();
  if (tokens.expiresAt === 0 || tokens.expiresAt - now > REFRESH_MARGIN_MS) return tokens.access;
  if (!tokens.refresh) throw new SyncRunError('reconnect');
  let fresh: SyncTokens;
  try {
    fresh = tokensOfTrakt(await deps.client.refresh(tokens.refresh));
  } catch (err) {
    if (err instanceof TraktError && (err.status === 400 || err.status === 401)) throw new SyncRunError('reconnect');
    throw new SyncRunError('unavailable');
  }
  await deps.users.patchSyncLink(link.profileId, link.service, { sealed: sealTokens(fresh, link.service, link.profileId, deps.secret) }, new Date(now).toISOString());
  return fresh.access;
}

// ---------- Conversions Trakt ↔ forme commune ----------

const typeOf = (t: string): MediaType => (t === 'movie' ? 'movie' : 'series');

async function readTrakt(client: TraktClient, token: string, want: { history: boolean; watchlist: boolean; playback: boolean }): Promise<RemoteData> {
  const data: RemoteData = { watchedMovies: [], watchedShows: [], list: [], playback: [] };
  if (want.history) {
    for (const m of await client.watchedMovies(token)) {
      if (m?.movie?.ids) data.watchedMovies.push({ ids: m.movie.ids, title: m.movie.title ?? '', ...(m.last_watched_at ? { at: m.last_watched_at } : {}) });
    }
    for (const s of await client.watchedShows(token)) {
      if (!s?.show?.ids) continue;
      const episodes = (s.seasons ?? []).flatMap((season) =>
        (season.episodes ?? []).map((e) => ({ season: season.number, episode: e.number, ...(e.last_watched_at ? { at: e.last_watched_at } : {}) })),
      );
      data.watchedShows.push({ ids: s.show.ids, title: s.show.title ?? '', episodes });
    }
  }
  if (want.watchlist) {
    for (const l of await client.watchlist(token)) {
      const media = l.type === 'movie' ? l.movie : l.type === 'show' ? l.show : undefined;
      if (media?.ids) data.list.push({ type: typeOf(l.type), ids: media.ids, title: media.title ?? '', ...(l.listed_at ? { at: l.listed_at } : {}) });
    }
  }
  if (want.playback) {
    for (const p of await client.playback(token)) {
      if (p.type === 'movie' && p.movie?.ids) {
        data.playback.push({ type: 'movie', ids: p.movie.ids, title: p.movie.title ?? '', progress: p.progress, pausedAt: p.paused_at, runtimeMin: p.movie.runtime ?? null });
      } else if (p.type === 'episode' && p.show?.ids && p.episode) {
        data.playback.push({
          type: 'series', ids: p.show.ids, title: p.show.title ?? '', season: p.episode.season, episode: p.episode.number,
          progress: p.progress, pausedAt: p.paused_at, runtimeMin: p.episode.runtime ?? null,
        });
      }
    }
  }
  return data;
}

const traktIds = (ids: { tmdb?: number | null; imdb?: string | null }): TraktIds => ({
  ...(ids.tmdb ? { tmdb: ids.tmdb } : {}),
  ...(ids.imdb ? { imdb: ids.imdb } : {}),
});

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Envois au service, par paquets, en respectant une écriture par seconde. */
async function pushTrakt(client: TraktClient, token: string, push: RemotePush, sleep: (ms: number) => Promise<void>): Promise<void> {
  const calls: (() => Promise<void>)[] = [];
  for (const movies of chunks(push.history.movies, HISTORY_CHUNK)) {
    const body: HistoryPush = { movies: movies.map((m) => ({ ids: traktIds(m.ids), watched_at: m.at })), shows: [] };
    calls.push(() => client.addHistory(token, body));
  }
  for (const shows of chunks(push.history.shows, Math.max(1, Math.floor(HISTORY_CHUNK / 10)))) {
    const body: HistoryPush = {
      movies: [],
      shows: shows.map((s) => {
        const bySeason = new Map<number, { number: number; watched_at?: string }[]>();
        for (const e of s.episodes) {
          const list = bySeason.get(e.season) ?? [];
          list.push({ number: e.episode, ...(e.at ? { watched_at: e.at } : {}) });
          bySeason.set(e.season, list);
        }
        return { ids: traktIds(s.ids), seasons: [...bySeason].map(([number, episodes]) => ({ number, episodes })) };
      }),
    };
    calls.push(() => client.addHistory(token, body));
  }
  const listBody = (items: RemotePush['listAdd']): ListPush => ({
    movies: items.filter((i) => i.type === 'movie').map((i) => ({ ids: traktIds(i.ids) })),
    shows: items.filter((i) => i.type === 'series').map((i) => ({ ids: traktIds(i.ids) })),
  });
  for (const part of chunks(push.listAdd, LIST_CHUNK)) calls.push(() => client.addWatchlist(token, listBody(part)));
  for (const part of chunks(push.listRemove, LIST_CHUNK)) calls.push(() => client.removeWatchlist(token, listBody(part)));
  for (let i = 0; i < calls.length; i += 1) {
    if (i > 0) await sleep(POST_GAP_MS);
    await calls[i]!();
  }
}

/** Dernières activités utiles (vus, liste, pauses), en une chaîne comparable. */
function activityKey(a: Record<string, unknown>): string {
  const pick = (k: string): unknown => a[k];
  return JSON.stringify({ m: pick('movies'), e: pick('episodes'), s: pick('shows'), w: pick('watchlist') });
}

export interface SyncResult {
  /** Rien n'a changé d'un côté ni de l'autre depuis la dernière synchro. */
  unchanged: boolean;
  counts: MergeCounts;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Synchronise un profil avec Trakt. Lève SyncRunError (code lisible par le client). */
export async function runTraktSync(link: SyncLinkRecord, deps: SyncDeps, force = false): Promise<SyncResult> {
  const nowMs = deps.now?.() ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { users } = deps;
  if (!(await users.claimSyncRun(link.profileId, link.service, nowIso, new Date(nowMs + RUN_LEASE_MS).toISOString()))) {
    throw new SyncRunError('busy');
  }
  try {
    const token = await accessToken(link, deps);
    const activity = activityKey(await deps.client.lastActivities(token));
    const local = await users.syncLocalData(link.profileId);
    const print = localPrint(local);
    if (!force && link.state.remoteActivity === activity && link.state.localPrint === print) {
      await users.patchSyncLink(link.profileId, link.service, { lastSyncAt: nowIso, lastError: null }, nowIso);
      return { unchanged: true, counts: emptyPlan().counts };
    }
    const remote = await readTrakt(deps.client, token, link.options);
    const plan = mergePlan(local, remote, link.state, link.options, nowIso);
    const l = plan.local;
    if (l.watched.length || l.libraryAdd.length || l.libraryRemove.length || l.progress.length) await users.applySyncWrites(link.profileId, l);
    await pushTrakt(deps.client, token, plan.remote, deps.sleep ?? defaultSleep);
    const pushed = plan.remote.history.movies.length + plan.remote.history.shows.length + plan.remote.listAdd.length + plan.remote.listRemove.length > 0;
    // Nos propres envois changent les dernières activités : on les relit pour que la prochaine synchro puisse s'arrêter tôt.
    const after = pushed ? activityKey(await deps.client.lastActivities(token)) : activity;
    const afterLocal = l.watched.length || l.libraryAdd.length || l.libraryRemove.length || l.progress.length ? localPrint(await users.syncLocalData(link.profileId)) : print;
    await users.patchSyncLink(
      link.profileId,
      link.service,
      { state: { localList: plan.localList, remoteList: plan.remoteList, remoteActivity: after, localPrint: afterLocal }, lastSyncAt: nowIso, lastError: null },
      nowIso,
    );
    return { unchanged: false, counts: plan.counts };
  } catch (err) {
    const code = err instanceof SyncRunError ? err.code : err instanceof TraktError && err.status === 401 ? 'reconnect' : 'unavailable';
    await users.patchSyncLink(link.profileId, link.service, { lastError: code }, nowIso).catch(() => false);
    if (err instanceof SyncRunError) throw err;
    throw new SyncRunError(code);
  } finally {
    await users.releaseSyncRun(link.profileId, link.service).catch(() => undefined);
  }
}
