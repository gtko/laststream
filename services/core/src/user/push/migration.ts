import type { Migration } from '../migrations.js';

/** Notifications push (LAST-1701) : tables des abonnements et des envois, ajoutée à MIGRATIONS (migrations.ts). */
export const PUSH_MIGRATION: Migration = {
  version: 46,
  name: 'notifications push : abonnements des appareils par profil, envois déjà faits',
  sql: `
    -- LAST-1701 (voir store.ts). kind 'web' : Web Push (endpoint, p256dh, auth) ; 'fcm' : jeton d'appareil Android dans endpoint.
    CREATE TABLE push_subscriptions (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('web', 'fcm')),
      endpoint TEXT NOT NULL,
      p256dh TEXT,
      auth TEXT,
      topics TEXT NOT NULL,
      lang TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX push_subscriptions_profile ON push_subscriptions(profile_id, updated_at);
    CREATE TABLE push_sent (
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      sent_at INTEGER NOT NULL,
      PRIMARY KEY (profile_id, key)
    );
    CREATE INDEX push_sent_at ON push_sent(sent_at);
  `,
};
