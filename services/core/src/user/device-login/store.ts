import type { SqlDb } from '../sql.js';

/**
 * Demandes de connexion par QR code (DeviceLoginStore), sur la même base que UserStore. L'appareil crée la demande et
 * garde deux secrets : le code affiché (dans le QR code) et son secret d'interrogation. Un téléphone connecté valide le
 * code ; l'appareil, en interrogeant avec son secret, récupère alors la validation une seule fois (la ligne est effacée).
 */

export interface DeviceLoginInput {
  id: string;
  codeHash: string;
  pollHash: string;
  device: string | null;
  now: number;
  expiresAt: number;
}

/** Demande lue par son code (page de validation du téléphone). */
export interface DeviceLoginByCode {
  device: string | null;
  expiresAt: number;
  accountId: string | null;
}

/** Résultat d'une interrogation : rien (inconnue), en attente, ou validée (consommée). */
export type DeviceLoginTake =
  | { found: false }
  | { found: true; expiresAt: number; accountId: null }
  | { found: true; expiresAt: number; accountId: string; profileId: string | null };

export type ApproveResult = 'ok' | 'unknown' | 'expired' | 'already';

/** Demandes ouvertes en même temps, toutes confondues : au-delà, la création est refusée (protection du stockage). */
const MAX_OPEN = 5000;

export class DeviceLoginStore {
  constructor(private readonly db: SqlDb) {}

  /** Enregistre une demande (et purge les échues). Faux si trop de demandes sont ouvertes. */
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

  /** Demande portant ce code, ou undefined. */
  findByCode(codeHash: string): DeviceLoginByCode | undefined {
    const row = this.db.prepare('SELECT device, expires_at, account_id FROM device_logins WHERE code_hash = ?').get(codeHash);
    if (row === undefined) return undefined;
    return { device: (row.device as string | null) ?? null, expiresAt: Number(row.expires_at), accountId: (row.account_id as string | null) ?? null };
  }

  /** Valide la demande au nom du compte (et du profil verrouillé de la session, s'il y en a un). */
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

  /** Refuse la demande (le téléphone a dit « Ce n'est pas moi ») : elle disparaît. Vrai si elle existait, non validée. */
  denyRequest(codeHash: string): boolean {
    return Number(this.db.prepare('DELETE FROM device_logins WHERE code_hash = ? AND account_id IS NULL').run(codeHash).changes) > 0;
  }

  /** Interrogation de l'appareil : une demande validée est rendue une seule fois puis effacée. */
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

  /** Abandon par l'appareil (QR code fermé ou renouvelé). */
  cancelRequest(pollHash: string): void {
    this.db.prepare('DELETE FROM device_logins WHERE poll_hash = ?').run(pollHash);
  }
}
