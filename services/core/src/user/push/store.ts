import type { SqlDb, SqlRow } from '../sql.js';

export const PUSH_TOPICS = ['recap'] as const;
export type PushTopic = (typeof PUSH_TOPICS)[number];
type PushKind = 'web' | 'fcm';

const MAX_PER_PROFILE = 12;
const MAX_FAILURES = 6;

export interface PushSubscriptionInput {
  profileId: string;
  kind: PushKind;
  endpoint: string;
  p256dh?: string | null;
  auth?: string | null;
  topics: readonly PushTopic[];
  lang: string;
  now: number;
}

export interface PushTarget {
  id: string;
  kind: PushKind;
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
  lang: string;
}

export interface RecapPushJob {
  profileId: string;
  name: string;
  plays: number;
  titles: number;
  seconds: number;
  targets: PushTarget[];
}

async function subscriptionId(profileId: string, endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(profileId + '\n' + endpoint));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function pushSubscriptionId(profileId: string, endpoint: string): Promise<string> {
  return subscriptionId(profileId, endpoint);
}

function parseTopics(raw: unknown): PushTopic[] {
  try {
    const list = JSON.parse(String(raw)) as unknown;
    return Array.isArray(list) ? PUSH_TOPICS.filter((t) => list.includes(t)) : [];
  } catch {
    return [];
  }
}

function toTarget(row: SqlRow): PushTarget {
  return {
    id: String(row.id),
    kind: row.kind === 'fcm' ? 'fcm' : 'web',
    endpoint: String(row.endpoint),
    p256dh: row.p256dh === null || row.p256dh === undefined ? null : String(row.p256dh),
    auth: row.auth === null || row.auth === undefined ? null : String(row.auth),
    lang: String(row.lang ?? 'fr'),
  };
}

const RECAP_MIN_SEC = 300;
const RECAP_MOVIE_MIN_SEC = 600;

const RECAP_STATS_SQL = `WITH r AS (
    SELECT type, tmdb_id, finished, duration_sec,
      CASE WHEN finished = 1 THEN MAX(duration_sec, position_sec)
           WHEN duration_sec > 0 THEN MIN(position_sec, duration_sec)
           ELSE position_sec END AS secs
    FROM progress
    WHERE profile_id = ? AND manual = 0 AND tmdb_id IS NOT NULL AND updated_at >= ? AND updated_at < ?
      AND (finished = 1 OR position_sec >= ?)
  ), t AS (
    SELECT type, COUNT(*) AS plays, SUM(secs) AS secs,
      MAX(CASE WHEN finished = 1 AND (duration_sec IS NULL OR duration_sec <= 0) THEN 1 ELSE 0 END) AS keep
    FROM r GROUP BY type, tmdb_id
  )
  SELECT COALESCE(SUM(plays), 0) AS plays, COUNT(*) AS titles, COALESCE(SUM(secs), 0) AS seconds
  FROM t WHERE type <> 'movie' OR secs >= ? OR keep = 1`;

const RECAP_CANDIDATES_SQL = `SELECT p.id, p.name FROM profiles p
  WHERE p.is_kid = 0
    AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.profile_id = p.id AND s.topics LIKE '%"recap"%')
    AND NOT EXISTS (SELECT 1 FROM push_sent x WHERE x.profile_id = p.id AND x.key = ?)
  ORDER BY p.id LIMIT ?`;

function recapJob(db: SqlDb, row: SqlRow, from: string, to: string): RecapPushJob | undefined {
  const profileId = String(row.id);
  const stats = db.prepare(RECAP_STATS_SQL).get(profileId, from, to, RECAP_MIN_SEC, RECAP_MOVIE_MIN_SEC);
  const plays = Number(stats?.plays ?? 0);
  if (plays === 0) return undefined;
  const targets = db
    .prepare(`SELECT * FROM push_subscriptions WHERE profile_id = ? AND topics LIKE '%"recap"%' ORDER BY updated_at DESC`)
    .all(profileId)
    .map(toTarget);
  return { profileId, name: String(row.name), plays, titles: Number(stats?.titles ?? 0), seconds: Math.round(Number(stats?.seconds ?? 0)), targets };
}

export interface RecapClaim {
  key: string;
  from: string;
  to: string;
  now: number;
  limit: number;
}

export class PushStore {
  constructor(private readonly db: SqlDb) {}

  savePushSubscription(id: string, input: PushSubscriptionInput): void {
    const db = this.db;
    db.transaction(() => {
      if (input.topics.length === 0) {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(id);
        return;
      }
      db.prepare(
        `INSERT INTO push_subscriptions (id, profile_id, kind, endpoint, p256dh, auth, topics, lang, created_at, updated_at, failures)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (id) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, topics = excluded.topics,
           lang = excluded.lang, updated_at = excluded.updated_at, failures = 0`,
      ).run(id, input.profileId, input.kind, input.endpoint, input.p256dh ?? null, input.auth ?? null, JSON.stringify(input.topics), input.lang, input.now, input.now);
      const extra = db
        .prepare('SELECT id FROM push_subscriptions WHERE profile_id = ? ORDER BY updated_at DESC, id LIMIT -1 OFFSET ?')
        .all(input.profileId, MAX_PER_PROFILE);
      for (const row of extra) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(String(row.id));
    });
  }

  pushSubscriptionTopics(id: string, profileId: string): PushTopic[] | null {
    const row = this.db.prepare('SELECT topics FROM push_subscriptions WHERE id = ? AND profile_id = ?').get(id, profileId);
    return row === undefined ? null : parseTopics(row.topics);
  }

  pushTarget(id: string, profileId: string): PushTarget | undefined {
    const row = this.db.prepare('SELECT * FROM push_subscriptions WHERE id = ? AND profile_id = ?').get(id, profileId);
    return row === undefined ? undefined : toTarget(row);
  }

  removePushSubscription(id: string, profileId: string): boolean {
    return Number(this.db.prepare('DELETE FROM push_subscriptions WHERE id = ? AND profile_id = ?').run(id, profileId).changes) > 0;
  }

  recordPushResults(results: { gone: readonly string[]; failed: readonly string[]; ok: readonly string[] }): void {
    const db = this.db;
    db.transaction(() => {
      for (const id of results.gone) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(id);
      for (const id of results.ok) db.prepare('UPDATE push_subscriptions SET failures = 0 WHERE id = ?').run(id);
      for (const id of results.failed) db.prepare('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?').run(id);
      db.prepare('DELETE FROM push_subscriptions WHERE failures >= ?').run(MAX_FAILURES);
    });
  }

  claimRecapPush(claim: RecapClaim): { jobs: RecapPushJob[]; more: boolean } {
    const { key, from, to, now, limit } = claim;
    const db = this.db;
    return db.transaction(() => {
      const candidates = db.prepare(RECAP_CANDIDATES_SQL).all(key, limit + 1);
      const jobs: RecapPushJob[] = [];
      for (const row of candidates.slice(0, limit)) {
        db.prepare('INSERT OR IGNORE INTO push_sent (profile_id, key, sent_at) VALUES (?, ?, ?)').run(String(row.id), key, now);
        const job = recapJob(db, row, from, to);
        if (job !== undefined) jobs.push(job);
      }
      db.prepare('DELETE FROM push_sent WHERE sent_at < ?').run(now - 400 * 86_400_000);
      return { jobs, more: candidates.length > limit };
    });
  }
}
