import { createHash } from 'node:crypto';
import { type KvCache, platform } from '../platform/index.js';
import { createMemoryKvCache } from '../platform/memory-kv-cache.js';

const ISSUED_TTL_MS = 6 * 3600e3;

function hrefOf(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const keyOf = (prefix: 'u' | 'r', value: string): string => `${prefix}:${createHash('sha256').update(value).digest('hex')}`;

export class IssuedUrls {
  private readonly kv: KvCache;
  private readonly ttlSeconds: number;

  constructor(now: () => number = Date.now, ttlMs: number = ISSUED_TTL_MS, kv?: KvCache) {
    this.ttlSeconds = ttlMs / 1000;
    this.kv = kv ?? createMemoryKvCache(now);
  }

  async note(raw: unknown): Promise<void> {
    if (typeof raw !== 'string') return;
    const href = hrefOf(raw);
    if (href !== undefined) await this.kv.set(keyOf('u', href), '1', this.ttlSeconds);
  }

  async noteStreams(streams: readonly unknown[]): Promise<void> {
    const urls = streams.flatMap((stream) =>
      typeof stream === 'object' && stream !== null && 'url' in stream ? [(stream as { url?: unknown }).url] : [],
    );
    await Promise.all(urls.map((url) => this.note(url)));
  }

  async noteResolved(path: string, target: string): Promise<void> {
    const href = hrefOf(target);
    if (href === undefined) return;
    await Promise.all([this.kv.set(keyOf('r', path), href, this.ttlSeconds), this.kv.set(keyOf('u', href), '1', this.ttlSeconds)]);
  }

  async has(raw: string): Promise<boolean> {
    const href = hrefOf(raw);
    return href !== undefined && (await this.kv.get(keyOf('u', href))) !== undefined;
  }

  async resolvedFor(raw: string): Promise<string | undefined> {
    try {
      const url = new URL(raw);
      return await this.kv.get(keyOf('r', url.pathname + url.search));
    } catch {
      return undefined;
    }
  }
}

let shared: IssuedUrls | undefined;

export function issuedUrls(): IssuedUrls {
  shared ??= new IssuedUrls(Date.now, ISSUED_TTL_MS, platform().createKvCache('issued'));
  return shared;
}
