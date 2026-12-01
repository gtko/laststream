/**
 * Client de l'API Simkl (https://api.simkl.org), connexion OAuth 2.0 « V2 » par code appareil : un code court à saisir
 * sur simkl.com/pin, adapté à la TV. Jetons d'accès de 7 jours, rafraîchis par le serveur (jeton de rafraîchissement de
 * 180 jours, glissant). Le secret client n'existe que pour une application Simkl de type « Server apps » : sans lui, la
 * connexion marche aussi (application de type « TV, devices & command line »).
 *
 * Correspondances avec Laststream :
 * - « Plan to Watch » ↔ « Ma liste » ; les titres rangés ailleurs sur Simkl (en cours, en pause, terminés, abandonnés)
 *   ne sont ni importés dans « Ma liste » ni renvoyés en « Plan to Watch » (leur statut Simkl ne bouge pas) ;
 * - films « completed » et épisodes vus ↔ vus ; les animes vont avec les séries (ou les films pour un film d'animation) ;
 * - retirer de « Plan to Watch » passe par /sync/history/remove, qui efface aussi l'historique du titre : on ne l'envoie
 *   que pour un titre en « Plan to Watch » sans aucun visionnage chez Simkl.
 */

import type { MediaType } from '../user/store.js';
import type { RemoteData, RemotePush } from './merge.js';
import {
  bySeason,
  chunks,
  type DevicePoll,
  type DeviceStart,
  type FetchFn,
  pushIds,
  type ReadWant,
  type ScrobbleAction,
  type ScrobbleTarget,
  ServiceError,
  spaced,
  type SyncProvider,
} from './provider.js';
import type { SyncTokens } from './types.js';

const SIMKL_API = 'https://api.simkl.com';
const APP_NAME = 'laststream';
const APP_VERSION = '1.0';
const USER_AGENT = `Laststream/${APP_VERSION}`;
const TIMEOUT_MS = 30_000;
const SCOPE = 'media:read media:write';
/** Simkl limite les écritures à une par seconde. */
const POST_GAP_MS = 1100;
const CHUNK = 100;

export interface SimklApp {
  clientId: string;
  /** Vide pour une application sans secret (type « TV, devices & command line »). */
  clientSecret: string;
}

interface SimklIds {
  simkl?: number;
  imdb?: unknown;
  tmdb?: unknown;
  tvdb?: unknown;
}

interface SimklMedia {
  title?: string;
  ids?: SimklIds;
}

interface SimklEntry {
  status?: string;
  last_watched_at?: string | null;
  added_to_watchlist_at?: string | null;
  anime_type?: string;
  movie?: SimklMedia;
  show?: SimklMedia;
  seasons?: { number?: number; episodes?: { number?: number; watched_at?: string | null }[] }[];
}

interface SimklPlayback {
  progress?: number;
  paused_at?: string;
  type?: string;
  episode?: { season?: number; number?: number };
  movie?: SimklMedia;
  show?: SimklMedia;
  anime?: SimklMedia;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

const IMDB = /^tt\d{1,12}$/;

/** Simkl renvoie parfois les identifiants TMDB en texte : nombres entiers positifs seulement. */
function idsOf(raw: SimklIds | undefined): { tmdb?: number; imdb?: string } {
  const tmdbN = typeof raw?.tmdb === 'number' ? raw.tmdb : typeof raw?.tmdb === 'string' && /^\d{1,10}$/.test(raw.tmdb) ? Number(raw.tmdb) : 0;
  const imdb = typeof raw?.imdb === 'string' && IMDB.test(raw.imdb) ? raw.imdb : undefined;
  return { ...(Number.isSafeInteger(tmdbN) && tmdbN > 0 ? { tmdb: tmdbN } : {}), ...(imdb ? { imdb } : {}) };
}

const hasIds = (ids: { tmdb?: number; imdb?: string }): boolean => ids.tmdb !== undefined || ids.imdb !== undefined;
const at = (v: string | null | undefined): { at: string } | Record<string, never> => (typeof v === 'string' && v ? { at: v } : {});

function tokensOf(r: TokenResponse, previousRefresh?: string): SyncTokens {
  const refresh = r.refresh_token ?? previousRefresh;
  const expiresIn = typeof r.expires_in === 'number' && r.expires_in > 0 ? r.expires_in : 0;
  return { access: r.access_token, ...(refresh ? { refresh } : {}), expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : 0 };
}

/** Même titre (TMDB ou IMDb en commun) ? */
const sameTitle = (a: { tmdb?: number | null; imdb?: string | null }, b: { tmdb?: number | null; imdb?: string | null }): boolean =>
  (!!a.tmdb && a.tmdb === b.tmdb) || (!!a.imdb && a.imdb === b.imdb);

export class SimklClient implements SyncProvider {
  readonly service = 'simkl' as const;

  constructor(
    private readonly app: SimklApp,
    private readonly fetchFn: FetchFn,
  ) {}

  // ---------- HTTP ----------

  private async send(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<Response> {
    const sep = path.includes('?') ? '&' : '?';
    try {
      return await this.fetchFn(`${SIMKL_API}${path}${sep}app-name=${APP_NAME}&app-version=${APP_VERSION}`, {
        method: init.method ?? 'GET',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'user-agent': USER_AGENT,
          'simkl-api-key': this.app.clientId,
          ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ServiceError(0, 'network');
    }
  }

  private async json<T>(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<T> {
    const res = await this.send(path, init);
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new ServiceError(res.status, res.status === 401 ? 'unauthorized' : res.status === 429 ? 'rate_limited' : `http_${res.status}`);
    }
    const text = await res.text().catch(() => '');
    if (!text) return null as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ServiceError(502, 'bad_json');
    }
  }

  /** Points /oauth2/* : formulaire, avec le secret pour une application « Server apps ». */
  private async oauth(path: string, fields: Record<string, string>): Promise<Response> {
    const form = new URLSearchParams({ client_id: this.app.clientId, ...fields });
    if (this.app.clientSecret) form.set('client_secret', this.app.clientSecret);
    try {
      return await this.fetchFn(`${SIMKL_API}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': USER_AGENT },
        body: form.toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ServiceError(0, 'network');
    }
  }

  // ---------- Connexion ----------

  async deviceCode(): Promise<DeviceStart> {
    const res = await this.oauth('/oauth2/device', { scope: SCOPE });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new ServiceError(res.status, `http_${res.status}`);
    }
    const c = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (typeof c?.device_code !== 'string' || typeof c.user_code !== 'string') throw new ServiceError(502, 'bad_json');
    return {
      deviceCode: c.device_code,
      userCode: c.user_code,
      verificationUrl: typeof c.verification_uri === 'string' ? c.verification_uri : 'https://simkl.com/pin',
      ...(typeof c.verification_uri_complete === 'string' ? { verificationUrlComplete: c.verification_uri_complete } : {}),
      expiresIn: typeof c.expires_in === 'number' ? c.expires_in : 900,
      interval: typeof c.interval === 'number' ? c.interval : 5,
    };
  }

  async pollDevice(deviceCode: string): Promise<DevicePoll> {
    const res = await this.oauth('/oauth2/token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.status === 200) {
      if (typeof body?.access_token !== 'string') throw new ServiceError(502, 'bad_json');
      return { status: 'ok', tokens: tokensOf(body as unknown as TokenResponse) };
    }
    const error = typeof body?.error === 'string' ? body.error : '';
    if (res.status === 400) {
      switch (error) {
        case 'authorization_pending': return { status: 'pending' };
        case 'slow_down': return { status: 'slow_down' };
        case 'expired_token': return { status: 'expired' };
        case 'access_denied': return { status: 'denied' };
        default: return { status: 'invalid' };
      }
    }
    throw new ServiceError(res.status, res.status === 401 ? 'invalid_client' : `http_${res.status}`);
  }

  async refresh(refreshToken: string): Promise<SyncTokens> {
    const res = await this.oauth('/oauth2/token', { grant_type: 'refresh_token', refresh_token: refreshToken });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || typeof body?.access_token !== 'string') throw new ServiceError(res.ok ? 502 : res.status, res.ok ? 'bad_json' : `http_${res.status}`);
    return tokensOf(body as unknown as TokenResponse, refreshToken);
  }

  async revoke(token: string): Promise<void> {
    const res = await this.oauth('/oauth2/revoke', { token });
    await res.body?.cancel().catch(() => {});
  }

  async username(token: string): Promise<string | null> {
    const s = await this.json<{ user?: { name?: string } } | null>('/users/settings', { method: 'POST', token });
    return typeof s?.user?.name === 'string' && s.user.name ? s.user.name : null;
  }

  // ---------- Lecture ----------

  async activity(token: string): Promise<string> {
    return JSON.stringify(await this.json<unknown>('/sync/activities', { token }));
  }

  async read(token: string, want: ReadWant): Promise<RemoteData> {
    const data: RemoteData = { watchedMovies: [], watchedShows: [], list: [], playback: [], locked: [] };
    if (want.history || want.watchlist) {
      // Toute la bibliothèque en une lecture : le statut de chaque titre sert aux vus comme à la liste.
      const all = await this.json<Record<string, SimklEntry[] | null> | null>('/sync/all-items/?extended=full&episode_watched_at=yes', { token });
      for (const group of ['movies', 'shows', 'anime'] as const) {
        const entries = all?.[group];
        if (!Array.isArray(entries)) continue;
        for (const e of entries) this.readEntry(e, group, data, want);
      }
    }
    if (want.playback) {
      const items = await this.json<SimklPlayback[] | null>('/sync/playback', { token });
      for (const p of Array.isArray(items) ? items : []) {
        if (typeof p.progress !== 'number' || typeof p.paused_at !== 'string') continue;
        if (p.type === 'movie') {
          const ids = idsOf(p.movie?.ids ?? p.anime?.ids);
          if (hasIds(ids)) data.playback.push({ type: 'movie', ids, title: p.movie?.title ?? p.anime?.title ?? '', progress: p.progress, pausedAt: p.paused_at, runtimeMin: null });
        } else if (p.type === 'episode' && p.episode) {
          const media = p.show ?? p.anime;
          const ids = idsOf(media?.ids);
          if (!hasIds(ids) || typeof p.episode.number !== 'number') continue;
          data.playback.push({
            type: 'series', ids, title: media?.title ?? '', season: typeof p.episode.season === 'number' ? p.episode.season : 1, episode: p.episode.number,
            progress: p.progress, pausedAt: p.paused_at, runtimeMin: null,
          });
        }
      }
    }
    return data;
  }

  private readEntry(e: SimklEntry, group: 'movies' | 'shows' | 'anime', data: RemoteData, want: ReadWant): void {
    const media = e.movie ?? e.show;
    const ids = idsOf(media?.ids);
    if (!hasIds(ids)) return;
    const type: MediaType = group === 'movies' || (group === 'anime' && e.anime_type === 'movie') ? 'movie' : 'series';
    const status = String(e.status ?? '').toLowerCase();
    const title = media?.title ?? '';
    if (status === 'plantowatch') {
      if (want.watchlist) data.list.push({ type, ids, title, ...at(e.added_to_watchlist_at) });
    } else if (want.watchlist) {
      data.locked!.push({ type, ids });
    }
    if (!want.history) return;
    if (type === 'movie') {
      if (status === 'completed') data.watchedMovies.push({ ids, title, ...at(e.last_watched_at) });
      return;
    }
    const episodes: { season: number; episode: number; at?: string }[] = [];
    for (const s of e.seasons ?? []) {
      // Animes sans saison chez Simkl : saison 1.
      const season = typeof s.number === 'number' ? s.number : 1;
      for (const ep of s.episodes ?? []) if (typeof ep.number === 'number') episodes.push({ season, episode: ep.number, ...at(ep.watched_at) });
    }
    if (episodes.length) data.watchedShows.push({ ids, title, episodes });
  }

  // ---------- Écriture ----------

  async push(token: string, push: RemotePush, remote: RemoteData, sleep: (ms: number) => Promise<void>): Promise<void> {
    const calls: (() => Promise<void>)[] = [];
    const post = (path: string, body: unknown) => async (): Promise<void> => {
      await this.json(path, { method: 'POST', token, body });
    };
    for (const movies of chunks(push.history.movies, CHUNK)) {
      calls.push(post('/sync/history', { movies: movies.map((m) => ({ ids: pushIds(m.ids), watched_at: m.at })) }));
    }
    for (const shows of chunks(push.history.shows, Math.max(1, Math.floor(CHUNK / 10)))) {
      calls.push(post('/sync/history', { shows: shows.map((s) => ({ ids: pushIds(s.ids), seasons: bySeason(s.episodes) })) }));
    }
    const split = <T extends { type: MediaType }>(items: readonly T[], map: (i: T) => unknown): { movies: unknown[]; shows: unknown[] } => ({
      movies: items.filter((i) => i.type === 'movie').map(map),
      shows: items.filter((i) => i.type === 'series').map(map),
    });
    for (const part of chunks(push.listAdd, CHUNK)) calls.push(post('/sync/add-to-list', split(part, (i) => ({ to: 'plantowatch', ids: pushIds(i.ids) }))));
    // Retrait de « Plan to Watch » : seulement un titre qui y est encore et n'a aucun visionnage chez Simkl.
    const watched = [...remote.watchedMovies.map((m) => m.ids), ...remote.watchedShows.map((s) => s.ids)];
    const removable = push.listRemove.filter((i) => remote.list.some((l) => l.type === i.type && sameTitle(l.ids, i.ids)) && !watched.some((w) => sameTitle(w, i.ids)));
    for (const part of chunks(removable, CHUNK)) calls.push(post('/sync/history/remove', split(part, (i) => ({ ids: pushIds(i.ids) }))));
    await spaced(calls, POST_GAP_MS, sleep);
  }

  async scrobble(token: string, action: ScrobbleAction, target: ScrobbleTarget, progress: number): Promise<void> {
    const body =
      target.kind === 'movie'
        ? { progress, movie: { ids: target.ids } }
        : { progress, show: { ids: target.show }, episode: { season: target.season, number: target.episode } };
    const res = await this.send(`/scrobble/${action}`, { method: 'POST', token, body });
    await res.body?.cancel().catch(() => {});
    // 409 : déjà enregistré ; 400 : verrou de 20 s par utilisateur chez Simkl. Ni l'un ni l'autre n'est une panne.
    if (!res.ok && res.status !== 409 && res.status !== 400) throw new ServiceError(res.status, res.status === 401 ? 'unauthorized' : `http_${res.status}`);
  }
}
