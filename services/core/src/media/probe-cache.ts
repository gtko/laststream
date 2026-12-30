import type { MediaProbe } from './probe.js';

export const PROBE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const PROBE_CACHE_MAX_ENTRIES = 5000;

export interface ProbeCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export function probeCacheKey(infoHash: string, fileIdx?: number): string {
  return `${infoHash.toLowerCase()}:${fileIdx ?? 'x'}`;
}

export class ProbeCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly pending = new Map<string, Promise<T | null>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: ProbeCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? PROBE_TTL_MS;
    this.maxEntries = options.maxEntries ?? PROBE_CACHE_MAX_ENTRIES;
    this.now = options.now ?? Date.now;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) break;
      this.entries.delete(oldest.value);
    }
  }

  size(): number {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  async probe(key: string, fn: () => Promise<T | null>): Promise<T | null> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const inFlight = this.pending.get(key);
    if (inFlight !== undefined) return inFlight;
    const run = (async (): Promise<T | null> => {
      try {
        const value = await fn();
        if (value !== null && value !== undefined) this.set(key, value);
        return value ?? null;
      } finally {
        this.pending.delete(key);
      }
    })();
    this.pending.set(key, run);
    return run;
  }
}

const probeCache = new ProbeCache<MediaProbe>();

export function probeWithCache(
  key: string,
  fn: () => Promise<MediaProbe | null>,
  cache: ProbeCache<MediaProbe> = probeCache,
): Promise<MediaProbe | null> {
  return cache.probe(key, fn);
}

export function peekProbeWithCache(key: string, cache: ProbeCache<MediaProbe> = probeCache): MediaProbe | undefined {
  return cache.get(key);
}
