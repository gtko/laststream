import { createHash } from 'node:crypto';
import type { Config } from '../config/schema.js';
import type { MetaBlobStore } from './meta.js';

const KEY = /^(?:(?:movie|tv|show):[1-9]\d{0,9}|dub2-(?:fr|en|es|de|it):[1-9]\d{0,9}:\d{1,4}:\d{1,5})$/;
const MAX_KEYS = 60;
const MAX_ENTRIES = 20_000;
const MAX_AGE_S = 92 * 24 * 3600;
const MEMORY_MS = 60_000;
const BLOB_TTL_MS = 365 * 24 * 3_600_000;

type Entry = [0 | 1, number];
type Table = Record<string, Entry>;

export function sourceProfile(config: Pick<Config, 'sources'>): string | null {
  const parts = new Set<string>();
  for (const s of config.sources) {
    if (s.enabled === false) continue;
    const raw = s.type === 'upstream' ? s.url : s.baseUrl;
    try {
      parts.add(`${s.type}:${new URL(raw).origin.toLowerCase()}`);
    } catch {}
  }
  if (parts.size === 0) return null;
  return createHash('sha256').update([...parts].sort().join('\n')).digest('hex').slice(0, 32);
}

export function parseKeys(raw: unknown): string[] {
  const list = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : [];
  return [...new Set(list.filter((k): k is string => typeof k === 'string' && KEY.test(k)))].slice(0, MAX_KEYS);
}

export function parseVerdicts(body: Record<string, unknown>): Array<{ key: string; ok: boolean }> {
  const raw = Array.isArray(body.verdicts) ? body.verdicts : [];
  const out = new Map<string, boolean>();
  for (const v of raw as unknown[]) {
    if (out.size >= MAX_KEYS) break;
    const r = v as { key?: unknown; ok?: unknown } | null;
    if (r && typeof r.key === 'string' && KEY.test(r.key) && typeof r.ok === 'boolean') out.set(r.key, r.ok);
  }
  return [...out].map(([key, ok]) => ({ key, ok }));
}

const isEntry = (v: unknown): v is Entry => Array.isArray(v) && v.length === 2 && (v[0] === 0 || v[0] === 1) && typeof v[1] === 'number';

function tableOf(parsed: unknown): Table {
  const table: Table = {};
  if (!parsed || typeof parsed !== 'object') return table;
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (KEY.test(k) && isEntry(v)) table[k] = v;
  return table;
}

async function readTable(blobs: MetaBlobStore, key: string): Promise<Table | undefined> {
  try {
    const blob = await blobs.get(key);
    return blob ? tableOf(JSON.parse(blob.body)) : undefined;
  } catch {
    return undefined;
  }
}

export interface DocsAvailStore {
  read(profile: string, keys: readonly string[]): Promise<Table>;
  write(profile: string, verdicts: ReadonlyArray<{ key: string; ok: boolean }>): Promise<void>;
}

export function createDocsAvailStore(blobs: MetaBlobStore | undefined, now: () => number = Date.now): DocsAvailStore {
  const memory = new Map<string, { table: Table; at: number }>();
  const blobKey = (profile: string): string => `docs-avail/v1/${profile}.json`;

  async function load(profile: string, fresh: boolean): Promise<Table> {
    const known = memory.get(profile);
    if (known && (!blobs || (!fresh && now() - known.at < MEMORY_MS))) return known.table;
    const stored = blobs ? await readTable(blobs, blobKey(profile)) : undefined;
    const table: Table = stored ?? known?.table ?? {};
    memory.set(profile, { table, at: now() });
    return table;
  }

  return {
    async read(profile, keys) {
      const table = await load(profile, false);
      const limit = Math.floor(now() / 1000) - MAX_AGE_S;
      const out: Table = {};
      for (const k of keys) {
        const e = table[k];
        if (e && e[1] >= limit) out[k] = e;
      }
      return out;
    },
    async write(profile, verdicts) {
      if (verdicts.length === 0) return;
      const table = { ...(await load(profile, true)) };
      const at = Math.floor(now() / 1000);
      for (const v of verdicts) table[v.key] = [v.ok ? 1 : 0, at];
      let entries = Object.entries(table);
      if (entries.length > MAX_ENTRIES) {
        entries = entries.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_ENTRIES);
      }
      const next = Object.fromEntries(entries) as Table;
      memory.set(profile, { table: next, at: now() });
      if (!blobs) return;
      const body = JSON.stringify(next);
      try {
        await blobs.put(blobKey(profile), { body, etag: createHash('sha256').update(body).digest('hex').slice(0, 16), expiresAt: now() + BLOB_TTL_MS, ttl: BLOB_TTL_MS });
      } catch {}
    },
  };
}
