/**
 * Client de l'API Trakt (https://trakt.docs.apiary.io). Connexion par code appareil (adaptée à la TV : un code court à
 * saisir sur trakt.tv/activate), jetons rafraîchis par le serveur. Les erreurs ne recopient jamais un jeton ni un corps.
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

const TRAKT_API = 'https://api.trakt.tv';
const TIMEOUT_MS = 20_000;
/** Taille d'une page pour les listes paginées (watchlist). */
const PAGE_LIMIT = 500;
const MAX_PAGES = 40;

export interface TraktApp {
  clientId: string;
  clientSecret: string;
}

/** Trakt limite les écritures à une par seconde et par utilisateur. */
const POST_GAP_MS = 1100;
const HISTORY_CHUNK = 250;
const LIST_CHUNK = 250;

interface TraktIds {
  trakt?: number;
  slug?: string;
  imdb?: string | null;
  tmdb?: number | null;
  tvdb?: number | null;
}

interface TraktMedia {
  title?: string;
  year?: number | null;
  ids: TraktIds;
  runtime?: number | null;
}

interface TraktWatchedMovie {
  last_watched_at?: string;
  movie: TraktMedia;
}

interface TraktWatchedShow {
  last_watched_at?: string;
  show: TraktMedia;
  seasons?: { number: number; episodes?: { number: number; last_watched_at?: string }[] }[];
}

interface TraktListItem {
  listed_at?: string;
  type: 'movie' | 'show' | string;
  movie?: TraktMedia;
  show?: TraktMedia;
}

interface TraktPlayback {
  progress: number;
  paused_at: string;
  type: 'movie' | 'episode' | string;
  movie?: TraktMedia;
  show?: TraktMedia;
  episode?: { season: number; number: number; runtime?: number | null };
}

interface TraktTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  created_at: number;
}

interface DeviceCode {
  device_code: string;
  user_code: string;
  verification_url: string;
  expires_in: number;
  interval: number;
}

interface HistoryPush {
  movies: { ids: TraktIds; watched_at?: string }[];
  shows: { ids: TraktIds; seasons: { number: number; episodes: { number: number; watched_at?: string }[] }[] }[];
}

interface ListPush {
  movies: { ids: TraktIds }[];
  shows: { ids: TraktIds }[];
}

function tokensOfTrakt(r: TraktTokenResponse): SyncTokens {
  const created = typeof r.created_at === 'number' ? r.created_at * 1000 : Date.now();
  return { access: r.access_token, refresh: r.refresh_token, expiresAt: created + Math.max(0, r.expires_in) * 1000 };
}

const typeOf = (t: string): MediaType => (t === 'movie' ? 'movie' : 'series');

export class TraktClient implements SyncProvider {
  readonly service = 'trakt' as const;

  constructor(
    private readonly app: TraktApp,
    private readonly fetchFn: FetchFn,
  ) {}

  private headers(token?: string): Record<string, string> {
    return {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'Laststream',
      'trakt-api-version': '2',
      'trakt-api-key': this.app.clientId,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  }

  private async raw(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<Response> {
    try {
      return await this.fetchFn(`${TRAKT_API}${path}`, {
        method: init.method ?? 'GET',
        headers: this.headers(init.token),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ServiceError(0, 'network');
    }
  }

  private async json<T>(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<T> {
    const res = await this.raw(path, init);
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new ServiceError(res.status, res.status === 401 ? 'unauthorized' : res.status === 429 ? 'rate_limited' : `http_${res.status}`);
    }
    if (res.status === 204) return undefined as T;
    try {
      return (await res.json()) as T;
    } catch {
      throw new ServiceError(502, 'bad_json');
    }
  }

  // ---------- Connexion ----------

  async deviceCode(): Promise<DeviceStart> {
    const c = await this.json<DeviceCode>('/oauth/device/code', { method: 'POST', body: { client_id: this.app.clientId } });
    return { deviceCode: c.device_code, userCode: c.user_code, verificationUrl: c.verification_url, expiresIn: c.expires_in, interval: c.interval };
  }

  async pollDevice(deviceCode: string): Promise<DevicePoll> {
    const res = await this.raw('/oauth/device/token', {
      method: 'POST',
      body: { code: deviceCode, client_id: this.app.clientId, client_secret: this.app.clientSecret },
    });
    if (res.status === 200) {
      try {
        return { status: 'ok', tokens: tokensOfTrakt((await res.json()) as TraktTokenResponse) };
      } catch {
        throw new ServiceError(502, 'bad_json');
      }
    }
    await res.body?.cancel().catch(() => {});
    switch (res.status) {
      case 400: return { status: 'pending' };
      case 429: return { status: 'slow_down' };
      case 404: return { status: 'invalid' };
      case 409: return { status: 'invalid' };
      case 410: return { status: 'expired' };
      case 418: return { status: 'denied' };
      default: throw new ServiceError(res.status, `http_${res.status}`);
    }
  }

  async refresh(refreshToken: string): Promise<SyncTokens> {
    const r = await this.json<TraktTokenResponse>('/oauth/token', {
      method: 'POST',
      body: {
        refresh_token: refreshToken,
        client_id: this.app.clientId,
        client_secret: this.app.clientSecret,
        redirect_uri: 'urn:ietf:wg:oauth:2.0:oob',
        grant_type: 'refresh_token',
      },
    });
    return tokensOfTrakt(r);
  }

  async revoke(token: string): Promise<void> {
    const res = await this.raw('/oauth/revoke', { method: 'POST', body: { token, client_id: this.app.clientId, client_secret: this.app.clientSecret } });
    await res.body?.cancel().catch(() => {});
  }

  async username(token: string): Promise<string | null> {
    const s = await this.json<{ user?: { username?: string; ids?: { slug?: string } } }>('/users/settings', { token });
    return s.user?.username ?? s.user?.ids?.slug ?? null;
  }

  // ---------- Lecture ----------

  /** Dernières activités utiles (vus, liste), en une chaîne comparable. */
  async activity(token: string): Promise<string> {
    const a = await this.json<Record<string, unknown>>('/sync/last_activities', { token });
    return JSON.stringify({ m: a.movies, e: a.episodes, s: a.shows, w: a.watchlist });
  }

  private watchedMovies(token: string): Promise<TraktWatchedMovie[]> {
    return this.json<TraktWatchedMovie[]>('/sync/watched/movies', { token });
  }

  private watchedShows(token: string): Promise<TraktWatchedShow[]> {
    return this.json<TraktWatchedShow[]>('/sync/watched/shows', { token });
  }

  /** Watchlist complète (films et séries), page par page. */
  private async watchlist(token: string): Promise<TraktListItem[]> {
    return [...(await this.watchlistOf(token, 'movies')), ...(await this.watchlistOf(token, 'shows'))];
  }

  private async watchlistOf(token: string, type: 'movies' | 'shows'): Promise<TraktListItem[]> {
    const out: TraktListItem[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const res = await this.raw(`/sync/watchlist/${type}?page=${page}&limit=${PAGE_LIMIT}`, { token });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new ServiceError(res.status, res.status === 401 ? 'unauthorized' : `http_${res.status}`);
      }
      const items: unknown = await res.json().catch(() => []);
      if (!Array.isArray(items) || items.length === 0) break;
      out.push(...(items as TraktListItem[]));
      const pages = Number(res.headers.get('x-pagination-page-count') ?? '1');
      if (!Number.isFinite(pages) || page >= pages) break;
    }
    return out;
  }

  private playback(token: string): Promise<TraktPlayback[]> {
    return this.json<TraktPlayback[]>('/sync/playback?extended=full', { token });
  }

  // ---------- Écriture ----------

  private async addHistory(token: string, push: HistoryPush): Promise<void> {
    await this.json('/sync/history', { method: 'POST', token, body: push });
  }

  private async addWatchlist(token: string, push: ListPush): Promise<void> {
    await this.json('/sync/watchlist', { method: 'POST', token, body: push });
  }

  private async removeWatchlist(token: string, push: ListPush): Promise<void> {
    await this.json('/sync/watchlist/remove', { method: 'POST', token, body: push });
  }

  async read(token: string, want: ReadWant): Promise<RemoteData> {
    const data: RemoteData = { watchedMovies: [], watchedShows: [], list: [], playback: [] };
    if (want.history) {
      for (const m of await this.watchedMovies(token)) {
        if (m?.movie?.ids) data.watchedMovies.push({ ids: m.movie.ids, title: m.movie.title ?? '', ...(m.last_watched_at ? { at: m.last_watched_at } : {}) });
      }
      for (const s of await this.watchedShows(token)) {
        if (!s?.show?.ids) continue;
        const episodes = (s.seasons ?? []).flatMap((season) =>
          (season.episodes ?? []).map((e) => ({ season: season.number, episode: e.number, ...(e.last_watched_at ? { at: e.last_watched_at } : {}) })),
        );
        data.watchedShows.push({ ids: s.show.ids, title: s.show.title ?? '', episodes });
      }
    }
    if (want.watchlist) {
      for (const l of await this.watchlist(token)) {
        const media = l.type === 'movie' ? l.movie : l.type === 'show' ? l.show : undefined;
        if (media?.ids) data.list.push({ type: typeOf(l.type), ids: media.ids, title: media.title ?? '', ...(l.listed_at ? { at: l.listed_at } : {}) });
      }
    }
    if (want.playback) {
      for (const p of await this.playback(token)) {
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

  /** Envois par paquets, une écriture par seconde. */
  async push(token: string, push: RemotePush, _remote: RemoteData, sleep: (ms: number) => Promise<void>): Promise<void> {
    const calls: (() => Promise<void>)[] = [];
    for (const movies of chunks(push.history.movies, HISTORY_CHUNK)) {
      const body: HistoryPush = { movies: movies.map((m) => ({ ids: pushIds(m.ids), watched_at: m.at })), shows: [] };
      calls.push(() => this.addHistory(token, body));
    }
    for (const shows of chunks(push.history.shows, Math.max(1, Math.floor(HISTORY_CHUNK / 10)))) {
      const body: HistoryPush = { movies: [], shows: shows.map((s) => ({ ids: pushIds(s.ids), seasons: bySeason(s.episodes) })) };
      calls.push(() => this.addHistory(token, body));
    }
    const listBody = (items: RemotePush['listAdd']): ListPush => ({
      movies: items.filter((i) => i.type === 'movie').map((i) => ({ ids: pushIds(i.ids) })),
      shows: items.filter((i) => i.type === 'series').map((i) => ({ ids: pushIds(i.ids) })),
    });
    for (const part of chunks(push.listAdd, LIST_CHUNK)) calls.push(() => this.addWatchlist(token, listBody(part)));
    for (const part of chunks(push.listRemove, LIST_CHUNK)) calls.push(() => this.removeWatchlist(token, listBody(part)));
    await spaced(calls, POST_GAP_MS, sleep);
  }

  async scrobble(token: string, action: ScrobbleAction, target: ScrobbleTarget, progress: number): Promise<void> {
    const body =
      target.kind === 'movie'
        ? { movie: { ids: target.ids }, progress }
        : { show: { ids: target.show }, episode: { season: target.season, number: target.episode }, progress };
    const res = await this.raw(`/scrobble/${action}`, { method: 'POST', token, body });
    await res.body?.cancel().catch(() => {});
    // 409 : déjà scrobblé il y a peu (Trakt ignore le doublon) ; ce n'est pas une erreur.
    if (!res.ok && res.status !== 409) throw new ServiceError(res.status, res.status === 401 ? 'unauthorized' : `http_${res.status}`);
  }
}
