import type { SqlDb } from './sql.js';

export function isLiveEligible(db: SqlDb, pid: string): boolean {
  return db.prepare('SELECT 1 AS ok FROM profiles WHERE pid = ? AND is_kid = 0 LIMIT 1').get(pid) !== undefined;
}

export function consumeLiveTicketNonce(db: SqlDb, nonce: string, exp: number, now: number): boolean {
  return db.transaction(() => {
    db.prepare('DELETE FROM live_ticket_nonces WHERE expires_at <= ?').run(now);
    if (!Number.isFinite(exp) || exp <= now || nonce === '') return false;
    const result = db.prepare('INSERT INTO live_ticket_nonces (nonce, expires_at) VALUES (?, ?) ON CONFLICT (nonce) DO NOTHING').run(nonce, exp);
    return Number(result.changes) === 1;
  });
}
