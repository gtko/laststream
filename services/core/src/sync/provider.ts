import type { RemoteData, RemotePush } from './merge.js';
import type { SyncService, SyncTokens } from './types.js';

export type FetchFn = typeof fetch;

export class ServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`sync ${code}`);
    this.name = 'ServiceError';
  }
}

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  verificationUrlComplete?: string;
  expiresIn: number;
  interval: number;
}

export type DevicePoll =
  | { status: 'ok'; tokens: SyncTokens }
  | { status: 'pending' | 'slow_down' | 'expired' | 'denied' | 'invalid' };

export type ScrobbleAction = 'start' | 'pause' | 'stop';

export interface ScrobbleIds {
  tmdb?: number;
  imdb?: string;
}

export type ScrobbleTarget =
  | { kind: 'movie'; ids: ScrobbleIds }
  | { kind: 'episode'; show: ScrobbleIds; season: number; episode: number };

export interface ReadWant {
  history: boolean;
  watchlist: boolean;
  playback: boolean;
}

export interface SyncProvider {
  readonly service: SyncService;
  deviceCode(): Promise<DeviceStart>;
  pollDevice(deviceCode: string): Promise<DevicePoll>;
  refresh(refreshToken: string): Promise<SyncTokens>;
  revoke(token: string): Promise<void>;
  username(token: string): Promise<string | null>;
  activity(token: string): Promise<string>;
  read(token: string, want: ReadWant): Promise<RemoteData>;
  push(token: string, push: RemotePush, remote: RemoteData, sleep: (ms: number) => Promise<void>): Promise<void>;
  scrobble(token: string, action: ScrobbleAction, target: ScrobbleTarget, progress: number): Promise<void>;
}

export function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function bySeason(episodes: readonly { season: number; episode: number; at?: string }[]): { number: number; episodes: { number: number; watched_at?: string }[] }[] {
  const map = new Map<number, { number: number; watched_at?: string }[]>();
  for (const e of episodes) {
    const list = map.get(e.season) ?? [];
    list.push({ number: e.episode, ...(e.at ? { watched_at: e.at } : {}) });
    map.set(e.season, list);
  }
  return [...map].map(([number, eps]) => ({ number, episodes: eps }));
}

export const pushIds = (ids: { tmdb?: number | null; imdb?: string | null }): ScrobbleIds => ({
  ...(ids.tmdb ? { tmdb: ids.tmdb } : {}),
  ...(ids.imdb ? { imdb: ids.imdb } : {}),
});

export async function spaced(calls: readonly (() => Promise<void>)[], gapMs: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  for (let i = 0; i < calls.length; i += 1) {
    if (i > 0) await sleep(gapMs);
    await calls[i]!();
  }
}
