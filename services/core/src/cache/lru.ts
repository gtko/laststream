import { createHash } from 'node:crypto';

export interface LruOptions {
  max: number;
  ttlMs: number;
  now?: () => number;
}

export interface LruDumpEntry<V> {
  key: string;
  value: V;
  remainingMs: number;
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

export class LruCache<V> {
  private readonly max: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly map = new Map<string, Entry<V>>();

  constructor(opts: LruOptions) {
    if (!Number.isInteger(opts.max) || opts.max < 1) throw new RangeError('max doit être un entier >= 1');
    if (!(opts.ttlMs > 0)) throw new RangeError('ttlMs doit être > 0');
    this.max = opts.max;
    this.ttlMs = opts.ttlMs;
    this.now = opts.now ?? Date.now;
  }

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs: number = this.ttlMs): void {
    if (!(ttlMs > 0)) throw new RangeError('ttlMs doit être > 0');
    this.map.delete(key);
    this.map.set(key, { value, expiresAt: this.now() + ttlMs });
    if (this.map.size <= this.max) return;
    this.prune();
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next();
      if (oldest.done === true) break;
      this.map.delete(oldest.value);
    }
  }

  delete(key: string): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    this.prune();
    return this.map.size;
  }

  prune(): number {
    const now = this.now();
    let removed = 0;
    for (const [key, entry] of this.map) {
      if (entry.expiresAt <= now) {
        this.map.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  dump(): LruDumpEntry<V>[] {
    const now = this.now();
    const out: LruDumpEntry<V>[] = [];
    for (const [key, entry] of this.map) {
      const remainingMs = entry.expiresAt - now;
      if (remainingMs > 0) out.push({ key, value: entry.value, remainingMs });
    }
    return out;
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function canonical(value: unknown, stack: Set<object>): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') throw new TypeError('valeur BigInt non sérialisable');
  if (typeof value !== 'object') return undefined;
  if (stack.has(value)) throw new TypeError('référence circulaire non sérialisable');
  stack.add(value);
  try {
    const withToJson = value as { toJSON?: unknown };
    if (typeof withToJson.toJSON === 'function') {
      return canonical((withToJson.toJSON as () => unknown).call(value), stack);
    }
    if (Array.isArray(value)) {
      return value.map((item: unknown) => {
        const normalized = canonical(item, stack);
        return normalized === undefined ? null : normalized;
      });
    }
    if (!isPlainObject(value)) return undefined;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const normalized = canonical(value[key], stack);
      if (normalized !== undefined) out[key] = normalized;
    }
    return out;
  } finally {
    stack.delete(value);
  }
}

export function stableStringify(value: unknown): string {
  const normalized = canonical(value, new Set());
  return JSON.stringify(normalized === undefined ? null : normalized);
}

export function hashConfigKey(config: unknown, id: string): string {
  return createHash('sha256').update(stableStringify({ id, config }), 'utf8').digest('hex');
}
