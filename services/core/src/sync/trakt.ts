/**
 * Client de l'API Trakt (https://trakt.docs.apiary.io). Connexion par code appareil (adaptée à la TV : un code court à
 * saisir sur trakt.tv/activate), jetons rafraîchis par le serveur. Les erreurs ne recopient jamais un jeton ni un corps.
 */

const TRAKT_API = 'https://api.trakt.tv';
const TIMEOUT_MS = 20_000;
/** Taille d'une page pour les listes paginées (watchlist). */
const PAGE_LIMIT = 500;
const MAX_PAGES = 40;

export type FetchFn = typeof fetch;

export interface TraktApp {
  clientId: string;
  clientSecret: string;
}

export class TraktError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`trakt ${code}`);
    this.name = 'TraktError';
  }
}

export interface TraktIds {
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

export interface TraktWatchedMovie {
  last_watched_at?: string;
  movie: TraktMedia;
}

export interface TraktWatchedShow {
  last_watched_at?: string;
  show: TraktMedia;
  seasons?: { number: number; episodes?: { number: number; last_watched_at?: string }[] }[];
}

export interface TraktListItem {
  listed_at?: string;
  type: 'movie' | 'show' | string;
  movie?: TraktMedia;
  show?: TraktMedia;
}

export interface TraktPlayback {
  progress: number;
  paused_at: string;
  type: 'movie' | 'episode' | string;
  movie?: TraktMedia;
  show?: TraktMedia;
  episode?: { season: number; number: number; runtime?: number | null };
}

export interface TraktTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  created_at: number;
}

export interface DeviceCode {
  device_code: string;
  user_code: string;
  verification_url: string;
  expires_in: number;
  interval: number;
}

/** Issue d'une interrogation du code appareil (Trakt répond par des statuts HTTP). */
export type DevicePoll =
  | { status: 'ok'; tokens: TraktTokenResponse }
  | { status: 'pending' | 'slow_down' | 'expired' | 'denied' | 'invalid' };

export interface HistoryPush {
  movies: { ids: TraktIds; watched_at?: string }[];
  shows: { ids: TraktIds; seasons: { number: number; episodes: { number: number; watched_at?: string }[] }[] }[];
}

export interface ListPush {
  movies: { ids: TraktIds }[];
  shows: { ids: TraktIds }[];
}

export type ScrobbleAction = 'start' | 'pause' | 'stop';

export type ScrobbleTarget =
  | { kind: 'movie'; ids: TraktIds }
  | { kind: 'episode'; show: TraktIds; season: number; episode: number };

export class TraktClient {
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
      throw new TraktError(0, 'network');
    }
  }

  private async json<T>(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<T> {
    const res = await this.raw(path, init);
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new TraktError(res.status, res.status === 401 ? 'unauthorized' : res.status === 429 ? 'rate_limited' : `http_${res.status}`);
    }
    if (res.status === 204) return undefined as T;
    try {
      return (await res.json()) as T;
    } catch {
      throw new TraktError(502, 'bad_json');
    }
  }

  // ---------- Connexion ----------

  deviceCode(): Promise<DeviceCode> {
    return this.json<DeviceCode>('/oauth/device/code', { method: 'POST', body: { client_id: this.app.clientId } });
  }

  async pollDevice(deviceCode: string): Promise<DevicePoll> {
    const res = await this.raw('/oauth/device/token', {
      method: 'POST',
      body: { code: deviceCode, client_id: this.app.clientId, client_secret: this.app.clientSecret },
    });
    if (res.status === 200) {
      try {
        return { status: 'ok', tokens: (await res.json()) as TraktTokenResponse };
      } catch {
        throw new TraktError(502, 'bad_json');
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
      default: throw new TraktError(res.status, `http_${res.status}`);
    }
  }

  refresh(refreshToken: string): Promise<TraktTokenResponse> {
    return this.json<TraktTokenResponse>('/oauth/token', {
      method: 'POST',
      body: {
        refresh_token: refreshToken,
        client_id: this.app.clientId,
        client_secret: this.app.clientSecret,
        redirect_uri: 'urn:ietf:wg:oauth:2.0:oob',
        grant_type: 'refresh_token',
      },
    });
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

  lastActivities(token: string): Promise<Record<string, unknown>> {
    return this.json<Record<string, unknown>>('/sync/last_activities', { token });
  }

  watchedMovies(token: string): Promise<TraktWatchedMovie[]> {
    return this.json<TraktWatchedMovie[]>('/sync/watched/movies', { token });
  }

  watchedShows(token: string): Promise<TraktWatchedShow[]> {
    return this.json<TraktWatchedShow[]>('/sync/watched/shows', { token });
  }

  /** Watchlist complète (films et séries), page par page. */
  async watchlist(token: string): Promise<TraktListItem[]> {
    return [...(await this.watchlistOf(token, 'movies')), ...(await this.watchlistOf(token, 'shows'))];
  }

  private async watchlistOf(token: string, type: 'movies' | 'shows'): Promise<TraktListItem[]> {
    const out: TraktListItem[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const res = await this.raw(`/sync/watchlist/${type}?page=${page}&limit=${PAGE_LIMIT}`, { token });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new TraktError(res.status, res.status === 401 ? 'unauthorized' : `http_${res.status}`);
      }
      const items: unknown = await res.json().catch(() => []);
      if (!Array.isArray(items) || items.length === 0) break;
      out.push(...(items as TraktListItem[]));
      const pages = Number(res.headers.get('x-pagination-page-count') ?? '1');
      if (!Number.isFinite(pages) || page >= pages) break;
    }
    return out;
  }

  playback(token: string): Promise<TraktPlayback[]> {
    return this.json<TraktPlayback[]>('/sync/playback?extended=full', { token });
  }

  // ---------- Écriture ----------

  async addHistory(token: string, push: HistoryPush): Promise<void> {
    await this.json('/sync/history', { method: 'POST', token, body: push });
  }

  async addWatchlist(token: string, push: ListPush): Promise<void> {
    await this.json('/sync/watchlist', { method: 'POST', token, body: push });
  }

  async removeWatchlist(token: string, push: ListPush): Promise<void> {
    await this.json('/sync/watchlist/remove', { method: 'POST', token, body: push });
  }

  async scrobble(token: string, action: ScrobbleAction, target: ScrobbleTarget, progress: number): Promise<void> {
    const body =
      target.kind === 'movie'
        ? { movie: { ids: target.ids }, progress }
        : { show: { ids: target.show }, episode: { season: target.season, number: target.episode }, progress };
    const res = await this.raw(`/scrobble/${action}`, { method: 'POST', token, body });
    await res.body?.cancel().catch(() => {});
    // 409 : déjà scrobblé il y a peu (Trakt ignore le doublon) ; ce n'est pas une erreur.
    if (!res.ok && res.status !== 409) throw new TraktError(res.status, res.status === 401 ? 'unauthorized' : `http_${res.status}`);
  }
}
