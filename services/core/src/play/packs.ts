import { LruCache } from '../cache/lru.js';
import type { KvCache } from '../platform/types.js';
import { parseEpisode } from '../parse/meta.js';

export interface PackFile {
  idx: number;
  name: string;
  size: number;
}

export interface PackStoreOptions {
  max?: number;
  ttlMs?: number;
  now?: () => number;
  kv?: KvCache;
  background?: (work: Promise<unknown>) => void;
}

interface PackSnapshotEntry {
  infoHash: string;
  remainingMs: number;
  files: PackFile[];
}

export interface PackSnapshot {
  version: 1;
  packs: PackSnapshotEntry[];
}

const DEFAULT_MAX = 2000;
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const INFO_HASH = /^[0-9a-f]{40}$/;
const MAX_FILES_PER_PACK = 10_000;
const MAX_NAME_LENGTH = 512;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonNegativeInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function normalizeInfoHash(value: string): string | undefined {
  const hash = value.trim().toLowerCase();
  return INFO_HASH.test(hash) ? hash : undefined;
}

function cleanFiles(files: readonly unknown[]): PackFile[] {
  const seen = new Set<number>();
  const out: PackFile[] = [];
  for (const raw of files) {
    if (out.length >= MAX_FILES_PER_PACK) break;
    if (!isRecord(raw)) continue;
    const { idx, name, size } = raw;
    if (!isNonNegativeInteger(idx) || seen.has(idx)) continue;
    if (typeof name !== 'string' || typeof size !== 'number' || !Number.isFinite(size) || size < 0) continue;
    seen.add(idx);
    out.push({ idx, name: name.slice(0, MAX_NAME_LENGTH), size });
  }
  return out.sort((a, b) => a.idx - b.idx);
}

const baseName = (name: string): string => name.split(/[\\/]/).pop() ?? name;

export class PackStore {
  private readonly cache: LruCache<PackFile[]>;
  private readonly kv: KvCache | undefined;
  private readonly ttlMs: number;
  private readonly background: (work: Promise<unknown>) => void;

  constructor(opts: PackStoreOptions = {}) {
    this.kv = opts.kv;
    this.ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
    this.background = opts.background ?? ((work) => void work.catch(() => undefined));
    this.cache = new LruCache<PackFile[]>({
      max: opts.max ?? DEFAULT_MAX,
      ttlMs: opts.ttlMs ?? DEFAULT_TTL_MS,
      now: opts.now,
    });
  }

  learn(infoHash: string, files: readonly PackFile[]): boolean {
    const hash = normalizeInfoHash(infoHash);
    if (hash === undefined || !Array.isArray(files)) return false;
    const clean = cleanFiles(files);
    if (clean.length === 0) return false;
    this.cache.set(hash, clean);
    if (this.kv !== undefined) {
      this.background(this.kv.set(`pack:${hash}`, JSON.stringify(clean), Math.ceil(this.ttlMs / 1000)).catch(() => undefined));
    }
    return true;
  }

  async warm(infoHashes: readonly string[]): Promise<void> {
    const kv = this.kv;
    if (kv === undefined) return;
    const hashes = [...new Set(infoHashes.map(normalizeInfoHash).filter((hash): hash is string => hash !== undefined))];
    await Promise.all(
      hashes.map(async (hash) => {
        if (this.cache.get(hash) !== undefined) return;
        try {
          const raw = await kv.get(`pack:${hash}`);
          if (raw === undefined) return;
          const files = cleanFiles(JSON.parse(raw) as unknown[]);
          if (files.length > 0) this.cache.set(hash, files);
        } catch {
        }
      }),
    );
  }

  get(infoHash: string): PackFile[] | undefined {
    const hash = normalizeInfoHash(infoHash);
    if (hash === undefined) return undefined;
    return this.cache.get(hash)?.map((file) => ({ ...file }));
  }

  findEpisode(infoHash: string, season: number, episode: number): PackFile | undefined {
    const hash = normalizeInfoHash(infoHash);
    if (hash === undefined || !isNonNegativeInteger(season) || !isNonNegativeInteger(episode)) return undefined;
    const files = this.cache.get(hash);
    if (files === undefined) return undefined;

    let best: PackFile | undefined;
    for (const file of files) {
      const info = parseEpisode(baseName(file.name));
      if (info.season !== season || info.episode !== episode) continue;
      if (best === undefined || file.size > best.size) best = file;
    }
    return best === undefined ? undefined : { ...best };
  }

  toJSON(): PackSnapshot {
    return {
      version: 1,
      packs: this.cache.dump().map((entry) => ({
        infoHash: entry.key,
        remainingMs: Math.ceil(entry.remainingMs),
        files: entry.value.map((file) => ({ ...file })),
      })),
    };
  }

  static fromJSON(data: unknown, opts: PackStoreOptions = {}): PackStore {
    const store = new PackStore(opts);
    if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.packs)) return store;
    for (const entry of data.packs as unknown[]) {
      if (!isRecord(entry) || typeof entry.infoHash !== 'string') continue;
      const hash = normalizeInfoHash(entry.infoHash);
      const remainingMs = entry.remainingMs;
      if (hash === undefined || typeof remainingMs !== 'number' || !(remainingMs > 0) || !Number.isFinite(remainingMs)) {
        continue;
      }
      if (!Array.isArray(entry.files)) continue;
      const files = cleanFiles(entry.files as unknown[]);
      if (files.length === 0) continue;
      store.cache.set(hash, files, remainingMs);
    }
    return store;
  }
}
