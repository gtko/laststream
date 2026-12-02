import { appFetch } from './crossFetch';
import { requireBase } from './config';
import { getSession, validProfileToken } from './session';

/* Client de l'API utilisateur de lastAddon : {base}/user/… (comptes, profils, bibliothèque, progression, réglages). */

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
  /** Rôle du compte : le propriétaire accède à /admin. */
  role?: 'owner' | 'member';
}

export interface ProfileDto {
  id: string;
  name: string;
  avatarColor: string;
  /** Avatar illustré (dicebear:<style>:<graine>), absent ou null : initiale sur la couleur. */
  avatar?: string | null;
  isKid: boolean;
  kidMaxAge: KidMaxAge | null;
  hasPin: boolean;
  allowedCatalogs: string[];
  /** Profil administrateur du serveur (seul à accéder à l'administration ; annoncé au propriétaire). */
  isAdminProfile?: boolean;
  /** Profil principal du compte (gère sources, extensions et clés). */
  isMainProfile?: boolean;
  createdAt: string;
}

export interface ProfileInput {
  name: string;
  avatarColor?: string;
  /** dicebear:<style>:<graine>, hero:<famille>:<graine> ou col:<colId>:<charId> ; null retire l'avatar illustré. */
  avatar?: string | null;
  isKid?: boolean;
  kidMaxAge?: KidMaxAge;
  pin?: string | null;
  /** Sections du catalogue enfant autorisées (vide : toutes sauf la TV jeunesse). */
  allowedCatalogs?: string[];
}

export type Visibility = 'private' | 'friends';

export interface LibraryItemDto {
  /** Partage : `private` par défaut. */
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
  /** Reprise d'un autre service (migration) : pas compté comme une lecture faite ici. */
  imported?: boolean;
}

/** Évènements remontés à l'interface (session expirée, PIN requis). */
export const authEvents: { onUnauthorized: () => void; onPinRequired: (profileId: string) => void; onSubscriptionRequired: () => void } = {
  onUnauthorized: () => undefined,
  onPinRequired: () => undefined,
  /** 402 subscription_required : l'abonnement de soutien du compte a expiré pendant l'utilisation. */
  onSubscriptionRequired: () => undefined,
};

interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Route d'un profil : joint X-Profile-Token si le profil en a un de valable. */
  profileId?: string;
  anonymous?: boolean;
  bootstrapToken?: string;
  timeoutMs?: number;
  /** Préfixe de l'API (défaut `/user`) ; `/party` pour les salons. */
  prefix?: string;
  /** En-têtes supplémentaires (administration : X-Profile-Id, X-Admin-Elevation). */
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

// ---- Comptes ----
/** `autoFriend` (billet de parrainage) : absent = comportement serveur par défaut (amitié créée), false = pas d'amitié. */
export const register = (username: string, password: string, bootstrapToken?: string, invite?: string, autoFriend?: boolean) =>
  call<{ account: AccountDto }>('/register', { method: 'POST', body: { username, password, ...(invite ? { invite } : {}), ...(autoFriend === undefined ? {} : { autoFriend }) }, anonymous: true, bootstrapToken });
export const login = (username: string, password: string) =>
  call<{ token: string; expiresAt: string }>('/login', { method: 'POST', body: { username, password }, anonymous: true });
export const logout = () => call<void>('/logout', { method: 'POST' });
/** Supprime définitivement le compte, ses profils et ses données (et arrête l'abonnement de soutien). Mot de passe exigé. */
export const deleteAccount = (password: string) => call<void>('/account', { method: 'DELETE', body: { password } });
/** Page publique de réinitialisation : le jeton vient d'un lien généré par le propriétaire (24 h, usage unique). */
export const passwordReset = (token: string, password: string) =>
  call<void>('/password-reset', { method: 'POST', body: { token, password }, anonymous: true });
/** Session courante. `lockedProfileId` : profil sur lequel la session est verrouillée (invitation au foyer), sinon null. */
export const me = (timeoutMs?: number) =>
  call<{ account: AccountDto; lockedProfileId?: string | null; subscription?: { enabled: boolean; required: boolean }; community?: boolean }>('/me', { timeoutMs });

// ---- Abonnement de soutien ----
/** État de l'abonnement (serveur hébergé). `enabled: false` : serveur sans abonnement, accès libre. */
export interface BillingDto {
  enabled: boolean;
  access: boolean;
  /** owner, free (transition), comp (offert), paid (abonnement), disabled, ou null (pas d'accès). */
  reason: 'owner' | 'free' | 'comp' | 'paid' | 'beta' | 'disabled' | null;
  accessUntil?: string | null;
  subscribed?: boolean;
  status?: string | null;
  paidUntil?: string | null;
  cancelAtPeriodEnd?: boolean;
  compUntil?: string | null;
  freeUntil?: string | null;
  /**
   * Faux pour tout autre que le titulaire (profil principal adulte, déverrouillé) : autre profil du foyer, enfant, session
   * invitée. La réponse ne porte alors que l'état d'accès (ni prix, ni échéances, ni parrainage, ni moyen de paiement).
   */
  canManage?: boolean;
  hasCustomer?: boolean;
  price?: { amount: number; currency: string; interval: string } | null;
  /** Plus grand montant accepté pour le tarif « J'adore » (centimes). */
  maxAmount?: number;
  /** Essai payant proposé à ce compte (une fois) : prix ponctuel et durée en jours. */
  trial?: { amount: number; currency: string; days: number } | null;
  referral?: { discount: boolean; rewardMonths: number; earnedMonths: number };
}
/*
 * Gestion de l'abonnement : réservée au titulaire du compte, c'est-à-dire au profil principal adulte, qui s'annonce par
 * X-Profile-Id (`actor`) avec son jeton de PIN. Un autre profil du foyer (enfant compris) ou une session invitée ne lit
 * que l'état d'accès (`canManage: false`) et le serveur refuse ses écritures (403 main_profile_required / profile_locked).
 * Sans acteur (compte sans profil), aucun en-tête.
 */
const asBillingActor = (actor?: string | null): Pick<CallOptions, 'profileId' | 'headers'> =>
  actor ? { profileId: actor, headers: { 'x-profile-id': actor } } : {};
export const billing = (actor?: string | null) => call<BillingDto>('/billing', asBillingActor(actor));
/** Ouvre Stripe Checkout. `amount` (centimes) : tarif « Soutenir, J'adore » à prix libre, au moins le prix de base. */
export const billingCheckout = (amount: number | undefined, actor?: string | null) =>
  call<{ url: string }>('/billing/checkout', { method: 'POST', body: amount === undefined ? {} : { amount }, ...asBillingActor(actor) });
export const billingPortal = (actor?: string | null) => call<{ url: string }>('/billing/portal', { method: 'POST', body: {}, ...asBillingActor(actor) });
/** Résilie (fin de période payée) ou reprend l'abonnement de soutien, sans passer par le portail Stripe. */
export const billingCancel = (actor?: string | null) =>
  call<{ cancelAtPeriodEnd: boolean; paidUntil: string | null }>('/billing/cancel', { method: 'POST', body: {}, ...asBillingActor(actor) });
export const billingResume = (actor?: string | null) =>
  call<{ cancelAtPeriodEnd: boolean; paidUntil: string | null }>('/billing/resume', { method: 'POST', body: {}, ...asBillingActor(actor) });

// ---- Profils ----
export const listProfiles = () => call<{ profiles: ProfileDto[] }>('/profiles');
/**
 * Gestion des profils : réservée au profil principal, qui s'annonce par X-Profile-Id (`actor`) avec son jeton de PIN.
 * Sans acteur (compte sans profil : le premier profil), aucun en-tête.
 */
const asActor = (actor?: string): Pick<CallOptions, 'profileId' | 'headers'> =>
  actor ? { profileId: actor, headers: { 'x-profile-id': actor } } : {};
export const createProfile = (p: ProfileInput, actor?: string) => call<ProfileDto>('/profiles', { method: 'POST', body: p, ...asActor(actor) });
export const updateProfile = (id: string, patch: Partial<ProfileInput>, actor: string = id) =>
  call<ProfileDto>('/profiles/' + encodeURIComponent(id), { method: 'PATCH', body: patch, ...asActor(actor) });
export const deleteProfile = (id: string, actor?: string) =>
  call<void>('/profiles/' + encodeURIComponent(id), { method: 'DELETE', ...asActor(actor) });
export const unlockProfile = (id: string, pin: string) =>
  call<{ token: string; expiresAt: string }>('/profiles/' + encodeURIComponent(id) + '/unlock', { method: 'POST', body: { pin } });

// ---- Suivis et notes ----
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

// ---- « Vu » (films et épisodes) ----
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
/** Une ligne de l'historique « vu » : `watched` = 1 pour un film, épisodes vus hors saison 0 pour une série. */
export interface WatchedTitleDto {
  type: MediaKind;
  tmdbId: number | null;
  imdbId: string | null;
  watched: number;
  lastWatchedAt: string;
}
export const getWatchedTitles = (id: string) =>
  call<{ items: WatchedTitleDto[] }>('/profiles/' + encodeURIComponent(id) + '/watched', { profileId: id });
/** Une lecture de l'année (rétrospective, LAST-1691) : film ou épisode lu dans l'app, jamais un marquage manuel. */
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
/** Lectures de l'année `year` (un jour de marge de chaque côté : l'app recoupe dans le fuseau local). */
export const getYearPlays = (id: string, year: number) =>
  call<{ year: number; items: YearPlayDto[] }>('/profiles/' + encodeURIComponent(id) + '/year/' + year, { profileId: id });
export const getWatched = (id: string, type: MediaKind, tmdbId: number) =>
  call<WatchedDto>('/profiles/' + encodeURIComponent(id) + '/watched/' + type + '/' + tmdbId, { profileId: id });

// ---- Bibliothèque, progression, réglages d'un profil ----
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
/** Config lastAddon chiffrée du compte : lisible par tout profil (sans PIN), écrite par le seul profil principal. */
export const getAccountConfig = (profileId: string) => call<{ config: string | null }>('/account/config', { headers: { 'x-profile-id': profileId } });
export const putAccountConfig = (mainProfileId: string, config: string | null) =>
  call<{ config: string | null }>('/account/config', { method: 'PUT', body: { config }, profileId: mainProfileId, headers: { 'x-profile-id': mainProfileId } });
/** Sources TV (playlists M3U, guides XMLTV) du compte : chiffrées côté serveur, rendues en clair à ce compte seulement (no-store). Lecture par tout profil, écriture par le principal. Le serveur ne télécharge jamais les playlists. */
export interface TvSourceWire { id: string; name: string; kind: 'url' | 'freebox'; url: string; guideUrl: string; enabled: boolean }
export const getTvSources = (profileId: string) => call<{ lists: TvSourceWire[] | null }>('/account/tv-sources', { headers: { 'x-profile-id': profileId } });
export const putTvSources = (mainProfileId: string, lists: TvSourceWire[]) =>
  call<{ ok: boolean }>('/account/tv-sources', { method: 'PUT', body: { lists }, profileId: mainProfileId, headers: { 'x-profile-id': mainProfileId } });
