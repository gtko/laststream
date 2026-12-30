import type { SqlDb } from '../sql.js';

export interface DeviceLoginInput {
  id: string;
  codeHash: string;
  pollHash: string;
  device: string | null;
  now: number;
  expiresAt: number;
}

export interface DeviceLoginByCode {
  device: string | null;
  expiresAt: number;
  accountId: string | null;
}

export type DeviceLoginTake =
  | { found: false }
  | { found: true; expiresAt: number; accountId: null }
  | { found: true; expiresAt: number; accountId: string; profileId: string | null };

export type ApproveResult = 'ok' | 'unknown' | 'expired' | 'already';

const MAX_OPEN = 5000;

export class DeviceLoginStore {
  constructor(private readonly db: SqlDb) {}

  createRequest(input: DeviceLoginInput): boolean {
    return this.db.transaction(() => {
      this.db.prepare('DELETE FROM device_logins WHERE expires_at <= ?').run(input.now);
      const open = Number(this.db.prepare('SELECT COUNT(*) AS n FROM device_logins').get()?.n ?? 0);
      if (open >= MAX_OPEN) return false;
      this.db
        .prepare('INSERT INTO device_logins (id, code_hash, poll_hash, device, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(input.id, input.codeHash, input.pollHash, input.device, input.now, input.expiresAt);
      return true;
    });
  }

  findByCode(codeHash: string): DeviceLoginByCode | undefined {
    const row = this.db.prepare('SELECT device, expires_at, account_id FROM device_logins WHERE code_hash = ?').get(codeHash);
    if (row === undefined) return undefined;
    return { device: (row.device as string | null) ?? null, expiresAt: Number(row.expires_at), accountId: (row.account_id as string | null) ?? null };
  }

  approveRequest(codeHash: string, accountId: string, profileId: string | null, now: number): ApproveResult {
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT expires_at, account_id FROM device_logins WHERE code_hash = ?').get(codeHash);
      if (row === undefined) return 'unknown';
      if (Number(row.expires_at) <= now) return 'expired';
      if (row.account_id !== null && row.account_id !== undefined) return 'already';
      this.db.prepare('UPDATE device_logins SET account_id = ?, profile_id = ?, approved_at = ? WHERE code_hash = ?').run(accountId, profileId, now, codeHash);
      return 'ok';
    });
  }

  denyRequest(codeHash: string): boolean {
    return Number(this.db.prepare('DELETE FROM device_logins WHERE code_hash = ? AND account_id IS NULL').run(codeHash).changes) > 0;
  }

  takeRequest(pollHash: string): DeviceLoginTake {
    return this.db.transaction((): DeviceLoginTake => {
      const row = this.db.prepare('SELECT expires_at, account_id, profile_id FROM device_logins WHERE poll_hash = ?').get(pollHash);
      if (row === undefined) return { found: false };
      const expiresAt = Number(row.expires_at);
      const accountId = (row.account_id as string | null) ?? null;
      if (accountId === null) return { found: true, expiresAt, accountId: null };
      this.db.prepare('DELETE FROM device_logins WHERE poll_hash = ?').run(pollHash);
      return { found: true, expiresAt, accountId, profileId: (row.profile_id as string | null) ?? null };
    });
  }

  cancelRequest(pollHash: string): void {
    this.db.prepare('DELETE FROM device_logins WHERE poll_hash = ?').run(pollHash);
  }
}
