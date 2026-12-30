import type { KVNamespace } from '@cloudflare/workers-types';
import type { KvCache } from '../types.js';

const KV_MIN_TTL_SECONDS = 60;
const KV_DEFAULT_TTL_SECONDS = 24 * 3600;
const KV_MAX_KEY_BYTES = 512;

export function createWorkersKvCache(kv: KVNamespace, namespace: string): KvCache {
  const keyOf = (key: string): string | undefined => {
    const full = `${namespace}:${key}`;
    return new TextEncoder().encode(full).byteLength <= KV_MAX_KEY_BYTES ? full : undefined;
  };
  return {
    async get(key) {
      const full = keyOf(key);
      return full === undefined ? undefined : ((await kv.get(full)) ?? undefined);
    },
    async set(key, value, ttlSeconds) {
      const full = keyOf(key);
      if (full === undefined) return;
      const seconds = Number.isFinite(ttlSeconds) ? ttlSeconds : KV_DEFAULT_TTL_SECONDS;
      await kv.put(full, value, { expirationTtl: Math.max(KV_MIN_TTL_SECONDS, Math.ceil(seconds)) });
    },
    async delete(key) {
      const full = keyOf(key);
      if (full !== undefined) await kv.delete(full);
    },
  };
}
