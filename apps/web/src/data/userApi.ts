import { appFetch } from './crossFetch';
import { requireBase } from './config';
import { getSession, validProfileToken } from './session';

export type MediaKind = 'movie' | 'series';
export type KidMaxAge = 10 | 12 | 16 | 18;
export const KID_AGES: readonly KidMaxAge[] = [10, 12, 16, 18];

export class UserApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSec?: number;
  readonly issues?: string[];

  constructor(status: number, code: string, extra: { retryAfterSec?: number; issues?: string[] } = {}) {
    super(code);
    this.name = 'UserApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSec = extra.retryAfterSec;
    this.issues = extra.issues;
  }
}

export interface AccountDto {
  id: string;
  username: string;
  isAdmin?: boolean;
  isOwner?: boolean;
  role?: 'owner' | 'member';
}

export interface ProfileDto {
  id: string;
  name: string;
  avatarColor: string;
  avatar?: string | null;
  isKid: boolean;
  kidMaxAge: KidMaxAge | null;
  hasPin: boolean;
  allowedCatalogs: string[];
  isAdminProfile?: boolean;
  isMainProfile?: boolean;
  createdAt: string;
}

export interface ProfileInput {
  name: string;
  avatarColor?: string;
  avatar?: string | null;
  isKid?: boolean;
  kidMaxAge?: KidMaxAge;
  pin?: string | null;
  allowedCatalogs?: string[];
}

export type Visibility = 'private' | 'friends';

export interface LibraryItemDto {
  visibility?: Visibility;
  type: MediaKind;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  poster: string | null;
  addedAt: string;
}

export interface ContinueDto {
  type: MediaKind;
  tmdbId: number | null;
  imdbId: string | null;
  season: number | null;
  episode: number | null;
  positionSec: number;
  durationSec: number | null;
  updatedAt: string;
  suggested: boolean;
}

export interface ProgressWrite {
  type: MediaKind;
  tmdbId: number;
  season?: number;
  episode?: number;
  positionSec: number;
  durationSec: number;
  imported?: boolean;
}

export const authEvents: { onUnauthorized: () => void; onPinRequired: (profileId: string) => void; onSubscriptionRequired: () => void } = {
  onUnauthorized: () => undefined,
  onPinRequired: () => undefined,
  onSubscriptionRequired: () => undefined,
};

interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  profileId?: string;
  anonymous?: boolean;
  bootstrapToken?: string;
  timeoutMs?: number;
  prefix?: string;
  headers?: Record<string, string>;
}

export async function call<T>(path: string, o: CallOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  let body: string | undefined;
  if (o.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(o.body);
  }
  const session = getSession();
  if (!o.anonymous && session) headers.authorization = 'Bearer ' + session.token;
  if (o.profileId) {
    const pt = validProfileToken(o.profileId);
    if (pt) headers['x-profile-token'] = pt;
  }
  if (o.bootstrapToken) headers['x-bootstrap-token'] = o.bootstrapToken;
  if (o.headers) Object.assign(headers, o.headers);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 10_000);
  let res: Response;
  try {
    res = await appFetch(requireBase() + (o.prefix ?? '/user') + path, { method: o.method ?? 'GET', headers, body, signal: controller.signal });
  } catch {
    throw new UserApiError(0, 'network');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return undefined as T;
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok) {
    const code = typeof json?.error === 'string' ? json.error : 'http_' + res.status;
    const retry = Number(res.headers.get('retry-after'));
    const err = new UserApiError(res.status, code, {
      retryAfterSec: Number.isFinite(retry) && retry > 0 ? retry : undefined,
      issues: Array.isArray(json?.issues) ? json.issues : undefined,
    });
    if (res.status === 401 && !o.anonymous && code === 'unauthorized') authEvents.onUnauthorized();
    if (res.status === 403 && code === 'pin_required' && o.profileId) authEvents.onPinRequired(o.profileId);
    if (res.status === 402 && code === 'subscription_required') authEvents.onSubscriptionRequired();
    throw err;
  }
  return json as T;
}

export const register = (username: string, password: string, bootstrapToken?: string, invite?: string, autoFriend?: boolean) =>
  call<{ account: AccountDto }>('/register', { method: 'POST', body: { username, password, ...(invite ? { invite } : {}), ...(autoFriend === undefined ? {} : { autoFriend }) }, anonymous: true, bootstrapToken });
export const login = (username: string, password: string) =>
  call<{ token: string; expiresAt: string }>('/login', { method: 'POST', body: { username, password }, anonymous: true });
export const logout = () => call<void>('/logout', { method: 'POST' });
export const deleteAccount = (password: string) => call<void>('/account', { method: 'DELETE', body: { password } });
export const passwordReset = (token: string, password: string) =>
  call<void>('/password-reset', { method: 'POST', body: { token, password }, anonymous: true });
export const me = (timeoutMs?: number) =>
  call<{ account: AccountDto; lockedProfileId?: string | null; subscription?: { enabled: boolean; required: boolean }; community?: boolean }>('/me', { timeoutMs });

export interface BillingDto {
  enabled: boolean;
  access: boolean;
  reason: 'owner' | 'free' | 'comp' | 'paid' | 'beta' | 'disabled' | null;
  accessUntil?: string | null;
  subscribed?: boolean;
  status?: string | null;
  paidUntil?: string | null;
  cancelAtPeriodEnd?: boolean;
  compUntil?: string | null;
  freeUntil?: string | null;
  canManage?: boolean;
  hasCustomer?: boolean;
  price?: { amount: number; currency: string; interval: string } | null;
  maxAmount?: number;
  trial?: { amount: number; currency: string; days: number } | null;
  referral?: { discount: boolean; rewardMonths: number; earnedMonths: number };
}
const asBillingActor = (actor?: string | null): Pick<CallOptions, 'profileId' | 'headers'> =>
  actor ? { profileId: actor, headers: { 'x-profile-id': actor } } : {};
export const billing = (actor?: string | null) => call<BillingDto>('/billing', asBillingActor(actor));
export const billingCheckout = (amount: number | undefined, actor?: string | null) =>
  call<{ url: string }>('/billing/checkout', { method: 'POST', body: amount === undefined ? {} : { amount }, ...asBillingActor(actor) });
export const billingPortal = (actor?: string | null) => call<{ url: string }>('/billing/portal', { method: 'POST', body: {}, ...asBillingActor(actor) });
export const billingCancel = (actor?: string | null) =>
  call<{ cancelAtPeriodEnd: boolean; paidUntil: string | null }>('/billing/cancel', { method: 'POST', body: {}, ...asBillingActor(actor) });
export const billingResume = (actor?: string | null) =>
  call<{ cancelAtPeriodEnd: boolean; paidUntil: string | null }>('/billing/resume', { method: 'POST', body: {}, ...asBillingActor(actor) });

export const listProfiles = () => call<{ profiles: ProfileDto[] }>('/profiles');
const asActor = (actor?: string): Pick<CallOptions, 'profileId' | 'headers'> =>
  actor ? { profileId: actor, headers: { 'x-profile-id': actor } } : {};
export const createProfile = (p: ProfileInput, actor?: string) => call<ProfileDto>('/profiles', { method: 'POST', body: p, ...asActor(actor) });
export const updateProfile = (id: string, patch: Partial<ProfileInput>, actor: string = id) =>
  call<ProfileDto>('/profiles/' + encodeURIComponent(id), { method: 'PATCH', body: patch, ...asActor(actor) });
export const deleteProfile = (id: string, actor?: string) =>
  call<void>('/profiles/' + encodeURIComponent(id), { method: 'DELETE', ...asActor(actor) });
export const unlockProfile = (id: string, pin: string) =>
  call<{ token: string; expiresAt: string }>('/profiles/' + encodeURIComponent(id) + '/unlock', { method: 'POST', body: { pin } });

export type FollowKind = MediaKind | 'person';
export interface FollowDto {
  type: FollowKind;
  tmdbId: number;
  title?: string;
  name?: string;
  poster?: string | null;
  addedAt?: string;
}
export interface RatingDto {
  type: MediaKind;
  tmdbId: number;
  rating: number;
  title?: string;
  year?: string | number | null;
  updatedAt?: string;
}
const PF = (id: string) => '/profiles/' + encodeURIComponent(id);
export const getFollows = (id: string) => call<{ items: FollowDto[] }>(PF(id) + '/follows', { profileId: id });
export const putFollow = (id: string, type: FollowKind, tmdbId: number, body: { title?: string; poster?: string | null }) =>
  call<void>(`${PF(id)}/follows/${type}/${tmdbId}`, { method: 'PUT', body, profileId: id });
export const deleteFollow = (id: string, type: FollowKind, tmdbId: number) =>
  call<void>(`${PF(id)}/follows/${type}/${tmdbId}`, { method: 'DELETE', profileId: id });
export const getRatings = (id: string) => call<{ items: RatingDto[] }>(PF(id) + '/ratings', { profileId: id });
export const putRating = (id: string, type: MediaKind, tmdbId: number, body: { rating: number; title?: string; year?: string | null }) =>
  call<void>(`${PF(id)}/ratings/${type}/${tmdbId}`, { method: 'PUT', body, profileId: id });
export const deleteRating = (id: string, type: MediaKind, tmdbId: number) =>
  call<void>(`${PF(id)}/ratings/${type}/${tmdbId}`, { method: 'DELETE', profileId: id });

export interface WatchedEpisode {
  season: number;
  episode: number;
}
export interface WatchedDto {
  movie?: boolean;
  episodes?: Array<WatchedEpisode & { finished?: boolean; positionSec?: number; durationSec?: number }>;
}
export const putWatched = (id: string, body: { type: MediaKind; tmdbId: number; imdbId?: string; episodes?: WatchedEpisode[]; watched: boolean }) =>
  call<void>('/profiles/' + encodeURIComponent(id) + '/watched', { method: 'PUT', body, profileId: id });
export interface WatchedTitleDto {
  type: MediaKind;
  tmdbId: number | null;
  imdbId: string | null;
  watched: number;
  lastWatchedAt: string;
}
export const getWatchedTitles = (id: string) =>
  call<{ items: WatchedTitleDto[] }>('/profiles/' + encodeURIComponent(id) + '/watched', { profileId: id });
export interface YearPlayDto {
  type: MediaKind;
  tmdbId: number;
  season: number;
  episode: number;
  watchedSec: number;
  durationSec: number;
  finished: boolean;
  at: string;
}
export const getYearPlays = (id: string, year: number) =>
  call<{ year: number; items: YearPlayDto[] }>('/profiles/' + encodeURIComponent(id) + '/year/' + year, { profileId: id });
export const getWatched = (id: string, type: MediaKind, tmdbId: number) =>
  call<WatchedDto>('/profiles/' + encodeURIComponent(id) + '/watched/' + type + '/' + tmdbId, { profileId: id });

const P = (id: string) => '/profiles/' + encodeURIComponent(id);
export const getLibrary = (id: string) => call<{ items: LibraryItemDto[] }>(P(id) + '/library', { profileId: id });
export const putLibrary = (id: string, type: MediaKind, tmdbId: number, body: { title: string; poster?: string | null; imdbId?: string }) =>
  call<void>(`${P(id)}/library/${type}/${tmdbId}`, { method: 'PUT', body, profileId: id });
export const deleteLibrary = (id: string, type: MediaKind, tmdbId: number) =>
  call<void>(`${P(id)}/library/${type}/${tmdbId}`, { method: 'DELETE', profileId: id });
export const getWatchLater = (id: string) => call<{ items: LibraryItemDto[] }>(P(id) + '/watchlater', { profileId: id });
export const putWatchLater = (id: string, type: MediaKind, tmdbId: number, body: { title: string; poster?: string | null }) =>
  call<void>(`${P(id)}/watchlater/${type}/${tmdbId}`, { method: 'PUT', body, profileId: id });
export const deleteWatchLater = (id: string, type: MediaKind, tmdbId: number) =>
  call<void>(`${P(id)}/watchlater/${type}/${tmdbId}`, { method: 'DELETE', profileId: id });
export const putProgress = (id: string, p: ProgressWrite) => call<unknown>(P(id) + '/progress', { method: 'PUT', body: p, profileId: id });
export const deleteContinue = (id: string, type: MediaKind, tmdbId: number) =>
  call<void>(`${'/profiles/' + encodeURIComponent(id)}/continue/${type}/${tmdbId}`, { method: 'DELETE', profileId: id });
export const getContinue = (id: string) => call<{ items: ContinueDto[] }>(P(id) + '/continue', { profileId: id });
export const getTitleProgress = (id: string, type: MediaKind, tmdbId: number) =>
  call<{ items: Array<{ season: number | null; episode: number | null; positionSec: number; durationSec: number; finished: boolean }> }>(`${P(id)}/progress/${type}/${tmdbId}`, { profileId: id });
export const getSettings = (id: string) => call<{ settings: Record<string, unknown> }>(P(id) + '/settings', { profileId: id });
export const putSettings = (id: string, settings: Record<string, unknown>) =>
  call<{ settings: Record<string, unknown> }>(P(id) + '/settings', { method: 'PUT', body: settings, profileId: id });
export const getAccountConfig = (profileId: string) => call<{ config: string | null }>('/account/config', { headers: { 'x-profile-id': profileId } });
export const putAccountConfig = (mainProfileId: string, config: string | null) =>
  call<{ config: string | null }>('/account/config', { method: 'PUT', body: { config }, profileId: mainProfileId, headers: { 'x-profile-id': mainProfileId } });
export interface TvSourceWire { id: string; name: string; kind: 'url' | 'freebox'; url: string; guideUrl: string; enabled: boolean }
export const getTvSources = (profileId: string) => call<{ lists: TvSourceWire[] | null }>('/account/tv-sources', { headers: { 'x-profile-id': profileId } });
export const putTvSources = (mainProfileId: string, lists: TvSourceWire[]) =>
  call<{ ok: boolean }>('/account/tv-sources', { method: 'PUT', body: { lists }, profileId: mainProfileId, headers: { 'x-profile-id': mainProfileId } });
