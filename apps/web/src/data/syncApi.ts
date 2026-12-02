/* Synchro Trakt / Simkl du profil actif (LAST-1684). Le serveur garde les jetons et parle seul aux services : l'app ne
 * voit que l'état du lien et le code à saisir sur le site du service. */

import { call } from './userApi';

export type SyncService = 'trakt' | 'simkl';

export interface SyncOptions {
  history: boolean;
  watchlist: boolean;
  scrobble: boolean;
  playback: boolean;
}

export interface SyncLink {
  service: SyncService;
  connected: true;
  username: string | null;
  options: SyncOptions;
  lastSyncAt: string | null;
  /** reconnect, unavailable… : dernière synchro en échec. */
  lastError: string | null;
  connectedAt: string;
}

export interface SyncServiceState {
  /** Connexion possible (identifiants posés par le propriétaire du serveur, service livré). */
  available: boolean;
  configured: boolean;
  link: SyncLink | null;
}

export interface DeviceCode {
  userCode: string;
  verificationUrl: string;
  /** Même page, code prérempli (QR code), quand le service le permet (Simkl). */
  verificationUrlComplete?: string;
  expiresAt: string;
  interval: number;
  pending: string;
}

export type PollStatus = 'pending' | 'slow_down' | 'expired' | 'denied' | 'invalid' | 'connected';

export interface SyncCounts {
  watchedIn: number;
  watchedOut: number;
  listIn: number;
  listOut: number;
  listRemovedIn: number;
  listRemovedOut: number;
  resumeIn: number;
}

const P = (id: string) => '/profiles/' + encodeURIComponent(id) + '/sync';

export const getSyncState = (profileId: string) =>
  call<{ services: Record<SyncService, SyncServiceState> }>(P(profileId), { profileId });

export const startDevice = (profileId: string, service: SyncService) =>
  call<DeviceCode>(P(profileId) + '/' + service + '/device', { method: 'POST', body: {}, profileId });

export const pollDevice = (profileId: string, service: SyncService, pending: string) =>
  call<{ status: PollStatus; link?: SyncLink | null }>(P(profileId) + '/' + service + '/device/poll', { method: 'POST', body: { pending }, profileId });

export const setSyncOptions = (profileId: string, service: SyncService, options: Partial<SyncOptions>) =>
  call<{ link: SyncLink | null }>(P(profileId) + '/' + service, { method: 'PATCH', body: { options }, profileId });

/** Une synchro peut envoyer beaucoup de vus la première fois : délai large. */
export const runSync = (profileId: string, service: SyncService, force = false) =>
  call<{ unchanged: boolean; counts: SyncCounts; link: SyncLink | null }>(P(profileId) + '/' + service + '/run', { method: 'POST', body: { force }, profileId, timeoutMs: 120_000 });

export const unlinkSync = (profileId: string, service: SyncService) =>
  call<void>(P(profileId) + '/' + service, { method: 'DELETE', profileId });
