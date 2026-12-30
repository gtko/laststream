import type { SqlDb } from '../user/sql.js';
import type { TvCronState } from './cache-types.js';

export type R2BucketName = 'TV' | 'META' | 'AVATARS';
export const R2_BUCKET_NAMES: readonly R2BucketName[] = ['TV', 'META', 'AVATARS'];

export const R2_PAGE_LIMIT = 1000;
export const R2_MAX_PAGES = 10;

export interface R2Page {
  objects: readonly { size: number }[];
  truncated: boolean;
  cursor?: string;
}

export interface R2Listing {
  list(options: { limit: number; cursor?: string }): Promise<R2Page>;
}

export interface R2Usage {
  objects: number | null;
  bytes: number | null;
  truncated: boolean;
}

export async function r2UsageOf(bucket: R2Listing | undefined): Promise<R2Usage> {
  const unavailable: R2Usage = { objects: null, bytes: null, truncated: false };
  if (bucket === undefined) return unavailable;
  try {
    let objects = 0;
    let bytes = 0;
    let cursor: string | undefined;
    for (let page = 0; page < R2_MAX_PAGES; page += 1) {
      const result = await bucket.list({ limit: R2_PAGE_LIMIT, ...(cursor === undefined ? {} : { cursor }) });
      objects += result.objects.length;
      bytes += result.objects.reduce((sum, object) => sum + object.size, 0);
      if (!result.truncated) return { objects, bytes, truncated: false };
      cursor = result.cursor;
      if (cursor === undefined) break;
    }
    return { objects, bytes, truncated: true };
  } catch {
    return unavailable;
  }
}

export interface SqlStats {
  sizeBytes: number | null;
  tables: { name: string; rows: number | null }[];
}

const internalTable = (name: string): boolean => name.startsWith('sqlite_') || name.startsWith('_cf_');

export function sqlStatsOf(db: SqlDb, sizeBytes: number | null): SqlStats {
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => String(row.name))
    .filter((name) => !internalTable(name));
  const tables = names.map((name) => {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).get();
      return { name, rows: row === undefined ? null : Number(row.n) };
    } catch {
      return { name, rows: null };
    }
  });
  return { sizeBytes, tables };
}

const TV_CRON_PERIOD_MS = 6 * 3600_000;
const TV_CRON_SLACK_MS = 3600_000;

export function nextTvRun(now: number): string {
  return new Date(Math.floor(now / TV_CRON_PERIOD_MS) * TV_CRON_PERIOD_MS + TV_CRON_PERIOD_MS).toISOString();
}

export function tvOverdue(lastCron: TvCronState | null, now: number): boolean {
  if (lastCron === null) return true;
  const started = Date.parse(lastCron.startedAt);
  if (!Number.isFinite(started)) return true;
  return now - started > TV_CRON_PERIOD_MS + TV_CRON_SLACK_MS;
}

export interface OpsPorts {
  r2?: Partial<Record<R2BucketName, R2Listing>>;
  sqlStats?: () => Promise<SqlStats>;
}
