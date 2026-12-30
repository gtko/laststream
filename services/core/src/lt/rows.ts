import { isRecord } from '../sources/http.js';
import { recordMetaEvent } from '../metrics/index.js';
import { buildCatalogMetas, CATALOGS, catalogMetas, type CatalogDef, type StremioMeta } from './catalog.js';
import type { LtContext } from './context.js';
import { etagOf } from './meta.js';

export interface RowBlob {
  body: string;
  etag: string;
  generatedAt: number;
}

export interface RowBlobStore {
  get(key: string): Promise<RowBlob | undefined>;
  put(key: string, blob: RowBlob): Promise<void>;
}

export function rowKey(def: CatalogDef): string {
  return `rows/${def.id}.json`;
}

export interface RowRuntime {
  ctx: LtContext;
  blobs: RowBlobStore | undefined;
  now: () => number;
  background: (work: Promise<unknown>) => void;
}

export interface ServedRow {
  body: string;
  etag: string;
  source: 'r2' | 'computed';
}

export type RowStatus = 'written' | 'unchanged' | 'skipped' | 'failed';

function rowBody(metas: StremioMeta[]): string {
  return JSON.stringify({ metas });
}

function usableRow(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) && Array.isArray(parsed.metas) && parsed.metas.length > 0;
  } catch {
    return false;
  }
}

async function readRow(blobs: RowBlobStore, key: string): Promise<RowBlob | undefined> {
  try {
    const blob = await blobs.get(key);
    if (blob !== undefined && !usableRow(blob.body)) {
      console.warn('[lt][rows] rangée illisible dans le stockage : recalculée');
      return undefined;
    }
    return blob;
  } catch (err) {
    console.warn(`[lt][rows] lecture du stockage échouée (${err instanceof Error ? err.name : 'inconnue'})`);
    return undefined;
  }
}

async function storeRow(blobs: RowBlobStore, key: string, body: string, etag: string, now: number): Promise<'written' | 'unchanged'> {
  const previous = await blobs.get(key);
  if (previous !== undefined && previous.etag === etag) return 'unchanged';
  await blobs.put(key, { body, etag, generatedAt: now });
  return 'written';
}

export async function serveRow(rt: RowRuntime, token: string, def: CatalogDef): Promise<ServedRow> {
  const key = rowKey(def);
  const blobs = rt.blobs;
  if (blobs !== undefined) {
    const stored = await readRow(blobs, key);
    if (stored !== undefined) {
      recordMetaEvent('r2hit', 'rows');
      return { body: stored.body, etag: stored.etag, source: 'r2' };
    }
    recordMetaEvent('r2miss', 'rows');
  }
  const metas = await catalogMetas(rt.ctx, token, def, 0);
  const body = rowBody(metas);
  const etag = etagOf(body);
  if (blobs !== undefined && metas.length > 0) {
    rt.background(
      storeRow(blobs, key, body, etag, rt.now()).catch((err: unknown) => {
        console.warn(`[lt][rows] écriture du stockage échouée (${err instanceof Error ? err.name : 'inconnue'})`);
      }),
    );
  }
  return { body, etag, source: 'computed' };
}

export interface RowRefreshRuntime {
  ctx: LtContext;
  blobs: RowBlobStore;
  now: () => number;
}

export async function refreshRows(rt: RowRefreshRuntime, token: string, defs: readonly CatalogDef[] = CATALOGS): Promise<Record<string, RowStatus>> {
  const statuses: Record<string, RowStatus> = {};
  for (const def of defs) {
    try {
      const metas = await buildCatalogMetas(rt.ctx, token, def, 1);
      if (metas.length === 0) {
        statuses[def.id] = 'skipped';
        continue;
      }
      const body = rowBody(metas);
      statuses[def.id] = await storeRow(rt.blobs, rowKey(def), body, etagOf(body), rt.now());
    } catch (err) {
      console.warn(`[lt][rows] ${def.id} : reconstruction échouée (${err instanceof Error ? err.name : 'inconnue'})`);
      statuses[def.id] = 'failed';
    }
  }
  return statuses;
}
