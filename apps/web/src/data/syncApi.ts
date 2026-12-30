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
  lastError: string | null;
  connectedAt: string;
}

export interface SyncServiceState {
  available: boolean;
  configured: boolean;
  link: SyncLink | null;
}

export interface DeviceCode {
  userCode: string;
  verificationUrl: string;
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

export const runSync = (profileId: string, service: SyncService, force = false) =>
  call<{ unchanged: boolean; counts: SyncCounts; link: SyncLink | null }>(P(profileId) + '/' + service + '/run', { method: 'POST', body: { force }, profileId, timeoutMs: 120_000 });

export const unlinkSync = (profileId: string, service: SyncService) =>
  call<void>(P(profileId) + '/' + service, { method: 'DELETE', profileId });
