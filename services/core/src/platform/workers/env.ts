import type { DurableObjectNamespace, KVNamespace, R2Bucket } from '@cloudflare/workers-types';
import type { EnvLike, RuntimeEnv } from '../types.js';
import type { Metrics } from './metrics-do.js';
import type { PartyRoom } from './party-room.js';
import type { RemoteRoom } from './remote-room.js';
import type { UserStoreDO } from './user-store-do.js';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface WorkerEnv {
  USER_STORE: DurableObjectNamespace<UserStoreDO>;
  PARTY_ROOM: DurableObjectNamespace<PartyRoom>;
  REMOTE_ROOM?: DurableObjectNamespace<RemoteRoom>;
  METRICS?: DurableObjectNamespace<Metrics>;
  EMAIL?: { send(message: { from: { email: string; name: string }; to: string; subject: string; text: string; html: string }): Promise<unknown> };
  LASTADDON_MAIL_FROM?: string;
  CACHE: KVNamespace;
  ASSETS: AssetsFetcher;
  AUTH_LIMITER_IP?: RateLimitBinding;
  AUTH_LIMITER_USER?: RateLimitBinding;
  MDBLIST_LIMITER?: RateLimitBinding;
  RL_10_PER_MIN?: RateLimitBinding;
  RL_20_PER_MIN?: RateLimitBinding;
  RL_30_PER_MIN?: RateLimitBinding;
  RL_60_PER_MIN?: RateLimitBinding;
  RL_120_PER_MIN?: RateLimitBinding;
  RL_300_PER_MIN?: RateLimitBinding;
  RL_1200_PER_MIN?: RateLimitBinding;
  RL_TYPING?: RateLimitBinding;
  MDBLIST_DAILY_BUDGET?: string;
  AI_DESCRIBE_DAILY_BUDGET?: string;
  AI_DUB_MODEL?: string;
  AI_DUB_ACCOUNT_MONTHLY?: string;
  AI_DUB_DAILY_BUDGET?: string;
  AI_WHO_MODEL?: string;
  AI_WHO_ACCOUNT_DAILY?: string;
  AI_WHO_ACCOUNT_MONTHLY?: string;
  AI_WHO_DAILY_BUDGET?: string;
  TV?: R2Bucket;
  META?: R2Bucket;
  AVATARS?: R2Bucket;
  DEMO_MEDIA?: R2Bucket;
  SENTRY_DSN?: string;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  [name: string]: unknown;
}

const ALIASES: Readonly<Record<string, string>> = {
  LASTADDON_EDGE_SECRET: 'EDGE_SECRET',
};

export function workersRuntimeEnv(env: WorkerEnv): RuntimeEnv {
  const get = (name: string): string | undefined => {
    const direct = env[name];
    if (typeof direct === 'string') return direct;
    const alias = ALIASES[name];
    const aliased = alias === undefined ? undefined : env[alias];
    return typeof aliased === 'string' ? aliased : undefined;
  };
  return {
    get,
    all: (): EnvLike => {
      const out: Record<string, string | undefined> = {};
      for (const [name, value] of Object.entries(env)) if (typeof value === 'string') out[name] = value;
      for (const name of Object.keys(ALIASES)) out[name] ??= get(name);
      return out;
    },
  };
}
