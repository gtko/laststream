import type { MetaKind } from '../lt/meta-policy.js';

export const CACHE_PREFIXES = ['issued', 'packs', 'hosts', 'torrents', 'tmdb', 'mdb', 'tvdb'] as const;
export type CachePrefix = (typeof CACHE_PREFIXES)[number];
export const isCachePrefix = (value: unknown): value is CachePrefix => (CACHE_PREFIXES as readonly unknown[]).includes(value);

export interface CacheStat {
  prefix: string;
  keys: number;
  exact: boolean;
}

type PurgeStatus = 'running' | 'done' | 'failed';

export interface PurgeJob {
  id: string;
  prefix: string;
  status: PurgeStatus;
  deleted: number;
  startedAt: string;
  updatedAt: string;
  error: string | null;
}

export interface CacheAdmin {
  stats(): Promise<CacheStat[]>;
  startPurge(prefix: CachePrefix): Promise<PurgeJob>;
  getPurgeJob(id: string): Promise<PurgeJob | undefined>;
  listPurgeJobs(): Promise<PurgeJob[]>;
}

export interface TvCronState {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  ok: boolean;
  channels: number | null;
  programmes: number | null;
  epgOk: boolean;
  error: string | null;
  sources?: Record<string, TvCronSourceState>;
  probes?: number;
  probesPending?: boolean;
}

interface TvCronSourceState {
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  durationMs: number;
  error: string | null;
}

export interface TvAdmin {
  lastCron(): Promise<TvCronState | null>;
  rerun(): Promise<unknown>;
}

export interface MetaAdmin {
  deleteFiche(kind: MetaKind, tmdbId: number): Promise<number>;
}
