import { createRateLimiter } from './rate-limit.js';

export interface LimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export const SHARED_LIMITS = {
  config: { binding: 'RL_30_PER_MIN', periodSec: 60 },
  ltWrite: { binding: 'RL_30_PER_MIN', periodSec: 60 },
  partyWrite: { binding: 'RL_30_PER_MIN', periodSec: 60 },
  adminWrite: { binding: 'RL_30_PER_MIN', periodSec: 60 },
  adminRead: { binding: 'RL_120_PER_MIN', periodSec: 60 },
  partyRead: { binding: 'RL_120_PER_MIN', periodSec: 60 },
  userWrite: { binding: 'RL_120_PER_MIN', periodSec: 60 },
  userRead: { binding: 'RL_300_PER_MIN', periodSec: 60 },
  ltRead: { binding: 'RL_1200_PER_MIN', periodSec: 60 },
  userSensitive: { binding: 'RL_10_PER_MIN', periodSec: 60 },
  liveTicket: { binding: 'RL_20_PER_MIN', periodSec: 60 },
  typing: { binding: 'RL_TYPING', periodSec: 10 },
  socialUpgrade: { binding: 'RL_30_PER_MIN', periodSec: 60 },
  partyUpgrade: { binding: 'RL_60_PER_MIN', periodSec: 60 },
  partyAccountUpgrade: { binding: 'RL_30_PER_MIN', periodSec: 60 },
  remotePair: { binding: 'RL_10_PER_MIN', periodSec: 60 },
  remoteClaim: { binding: 'RL_10_PER_MIN', periodSec: 60 },
  remoteUpgrade: { binding: 'RL_60_PER_MIN', periodSec: 60 },
} as const;

export type SharedLimitName = keyof typeof SHARED_LIMITS;

export type SharedLimits = Partial<Record<SharedLimitName, LimitBinding>>;

export interface LimitVerdict {
  allowed: boolean;
  retryAfterSec: number;
}

export function sharedLimitsFromEnv(env: Readonly<Record<string, unknown>>): SharedLimits {
  const limits: Partial<Record<SharedLimitName, LimitBinding>> = {};
  for (const name of Object.keys(SHARED_LIMITS) as SharedLimitName[]) {
    const candidate = env[SHARED_LIMITS[name].binding];
    if (isLimitBinding(candidate)) limits[name] = candidate;
  }
  return limits;
}

function isLimitBinding(value: unknown): value is LimitBinding {
  return typeof value === 'object' && value !== null && typeof (value as { limit?: unknown }).limit === 'function';
}

let isolate: string | undefined;

export function isolateId(): string {
  if (isolate === undefined) {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    isolate = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return isolate;
}

export function logRefusal(limiter: string, scope: string = 'shared'): void {
  console.warn(`[rate-limit] refus ${JSON.stringify({ limiter, scope, isolate: isolateId() })}`);
}

export function createSharedLimiter(
  shared: SharedLimits | undefined,
  name: SharedLimitName,
  limit: number,
  windowMs: number,
  now: () => number = Date.now,
): (key: string) => Promise<LimitVerdict> {
  const local = createRateLimiter(limit, windowMs, now);
  const binding = shared?.[name];
  const { periodSec } = SHARED_LIMITS[name];
  return async (key) => {
    const verdict = local(key);
    if (!verdict.allowed || binding === undefined) return verdict;
    let success: boolean;
    try {
      success = (await binding.limit({ key: `${name}:${key}` })).success;
    } catch {
      success = true;
    }
    if (success) return verdict;
    logRefusal(name, 'shared');
    return { allowed: false, retryAfterSec: periodSec };
  };
}

export function sharedLimiterFor(
  name: SharedLimitName,
  limit: number,
  windowMs: number,
  now: () => number = Date.now,
): (shared: SharedLimits | undefined, key: string) => Promise<LimitVerdict> {
  const bySharedObject = new WeakMap<object, (key: string) => Promise<LimitVerdict>>();
  let withoutShared: ((key: string) => Promise<LimitVerdict>) | undefined;
  return (shared, key) => {
    let limiter = shared === undefined ? withoutShared : bySharedObject.get(shared);
    if (limiter === undefined) {
      limiter = createSharedLimiter(shared, name, limit, windowMs, now);
      if (shared === undefined) withoutShared = limiter;
      else bySharedObject.set(shared, limiter);
    }
    return limiter(key);
  };
}
