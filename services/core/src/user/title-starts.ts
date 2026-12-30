import type { SqlDb } from './sql.js';

const UNKNOWN_COUNTRY = 'XX';
export const MIN_STARTS = 3;
export const RETENTION_DAYS = 90;

const DAY_MS = 86_400_000;

export function countryCode(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z]{2}$/.test(value) ? value.toUpperCase() : UNKNOWN_COUNTRY;
}

export function utcDay(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

export function shiftDay(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

export function titleStartKey(type: string, ref: string): string {
  return `${type}|${ref}`;
}

export function accountHasProgress(db: SqlDb, profileId: string, type: string, ref: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 AS found FROM profiles pr JOIN progress p ON p.profile_id = pr.id
         WHERE pr.account_id = (SELECT account_id FROM profiles WHERE id = ?) AND p.type = ? AND p.title_ref = ? LIMIT 1`,
      )
      .get(profileId, type, ref) !== undefined
  );
}

export function recordTitleStart(db: SqlDb, day: string, country: string, key: string): void {
  db.prepare(
    `INSERT INTO title_starts (day, country, key, n) VALUES (?, ?, ?, 1)
     ON CONFLICT (day, country, key) DO UPDATE SET n = n + 1`,
  ).run(day, country, key);
}

export function purgeTitleStarts(db: SqlDb, cutoffDay: string): void {
  db.prepare('DELETE FROM title_starts WHERE day < ?').run(cutoffDay);
}

export interface TitleStart {
  key: string;
  n: number;
}

export function topTitleStarts(db: SqlDb, country: string, sinceDay: string, limit: number): TitleStart[] {
  const rows = db
    .prepare(
      `SELECT key, SUM(n) AS n FROM title_starts WHERE country = ? AND day >= ?
       GROUP BY key HAVING SUM(n) >= ? ORDER BY n DESC, key LIMIT ?`,
    )
    .all(country, sinceDay, MIN_STARTS, Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1);
  return rows.map((row) => ({ key: String(row.key), n: Number(row.n) }));
}
