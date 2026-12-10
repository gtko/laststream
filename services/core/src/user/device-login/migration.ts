import type { Migration } from '../migrations.js';

/** Connexion d'un appareil par QR code : demandes en attente, ajoutée à MIGRATIONS (migrations.ts). */
export const DEVICE_LOGIN_MIGRATION: Migration = {
  version: 48,
  name: 'connexion par QR code : demandes des appareils en attente de validation',
  sql: `
    -- Une ligne par demande (voir device-login/store.ts). Seules les empreintes du code affiché et du secret de l'appareil
    -- sont gardées. account_id / profile_id : session qui a validé (profile_id = profil verrouillé, ou NULL).
    CREATE TABLE device_logins (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      poll_hash TEXT NOT NULL UNIQUE,
      device TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
      profile_id TEXT,
      approved_at INTEGER
    );
    CREATE INDEX device_logins_expires ON device_logins(expires_at);
  `,
};
