import { createHash } from 'node:crypto';
import { type CacheProvider, REFRESH_RETRY_MS } from '../cache/ttl-cache.js';
import type { LtContext } from './context.js';
import type { MetaBlobStore } from './meta.js';

interface Loaded<T> {
  value: T;
  stale: boolean;
}

interface Stored<T> {
  value: T;
  fresh: boolean;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

async function readStored<T>(blobs: MetaBlobStore, key: string): Promise<Stored<T> | undefined> {
  try {
    const blob = await blobs.get(key);
    if (blob === undefined) return undefined;
    return { value: JSON.parse(blob.body) as T, fresh: blob.expiresAt > Date.now() };
  } catch {
    return undefined;
  }
}

async function writeStored<T>(blobs: MetaBlobStore, key: string, value: T, ttlMs: number): Promise<void> {
  try {
    const body = JSON.stringify(value) as string | undefined;
    if (body === undefined) return;
    await blobs.put(key, { body, etag: sha256(body), expiresAt: Date.now() + ttlMs, ttl: ttlMs });
  } catch {
  }
}

async function fromStore<T>(blobs: MetaBlobStore | undefined, key: string, ttlMs: number, load: () => Promise<T>): Promise<Loaded<T>> {
  if (blobs === undefined) return { value: await load(), stale: false };
  const stored = await readStored<T>(blobs, key);
  if (stored?.fresh === true) return { value: stored.value, stale: false };
  let value: T;
  try {
    value = await load();
  } catch (err) {
    if (stored === undefined) throw err;
    return { value: stored.value, stale: true };
  }
  await writeStored(blobs, key, value, ttlMs);
  return { value, stale: false };
}

export async function cachedInBlobs<T>(ctx: LtContext, key: string, ttlMs: number, load: () => Promise<T>, provider: CacheProvider): Promise<T> {
  const loaded = await ctx.state.cache.get<Loaded<T>>(
    `blob:${key}`,
    (entry) => (entry.stale ? REFRESH_RETRY_MS : ttlMs),
    () => fromStore(ctx.blobs, key, ttlMs, load),
    { provider, l2: false, swr: true },
  );
  return loaded.value;
}
