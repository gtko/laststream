import type { R2Bucket } from '@cloudflare/workers-types';
import type { OpsPorts, R2Listing, SqlStats } from '../../admin/ops-stats.js';
import type { WorkerEnv } from './env.js';
import { USER_STORE_NAME } from './user-backend.js';
import type { HealthProbe } from '../../health/probes.js';

const HEALTH_PROBE_KEY = 'health/probe';

function listingOf(bucket: R2Bucket | undefined): R2Listing | undefined {
  if (bucket === undefined) return undefined;
  return {
    list: async (options) => {
      const page = await bucket.list(options);
      return { objects: page.objects, truncated: page.truncated, ...(page.truncated ? { cursor: page.cursor } : {}) };
    },
  };
}

export function createWorkersOpsPorts(env: WorkerEnv): OpsPorts {
  return {
    r2: { TV: listingOf(env.TV), META: listingOf(env.META), AVATARS: listingOf(env.AVATARS) },
    sqlStats: async (): Promise<SqlStats> => await env.USER_STORE.getByName(USER_STORE_NAME).opsSqlStats(),
  };
}

export function createWorkersHealthProbes(env: WorkerEnv): Record<string, HealthProbe> {
  return {
    kv: async () => await env.CACHE.get(HEALTH_PROBE_KEY),
    r2: async () => {
      if (env.TV === undefined) throw new Error('bucket TV absent');
      return await env.TV.head(HEALTH_PROBE_KEY);
    },
    base: async () => await env.USER_STORE.getByName(USER_STORE_NAME).healthPing(),
  };
}
