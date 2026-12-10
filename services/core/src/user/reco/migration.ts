import type { Migration } from '../migrations.js';

/** Algorithme de recommandation : signaux récoltés et goût de chaque profil, ajoutée à MIGRATIONS (migrations.ts). */
export const RECO_MIGRATION: Migration = {
  version: 47,
  name: 'recommandations : signaux de visionnage et de navigation par profil, profil de goût par profil',
  sql: `
    -- Un signal par ligne (voir reco/store.ts) : item = clé de titre (movie:550, tv:1399), kind = type de signal,
    -- surface = endroit de l'app (home, search, fiche…), device = tv/mobile/desktop, hour = heure locale, value = part
    -- regardée ou note, explore = titre proposé par l'exploration. Purge après RETENTION_DAYS.
    CREATE TABLE reco_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      item TEXT NOT NULL,
      surface TEXT,
      device TEXT,
      hour INTEGER,
      value REAL,
      explore INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX reco_events_profile ON reco_events(profile_id, at);
    CREATE INDEX reco_events_at ON reco_events(at);
    CREATE INDEX reco_events_item ON reco_events(item, kind);
    -- Goût d'un profil : vecteur creux de traits (JSON), nombre de signaux qui l'ont formé, dernier calcul.
    CREATE TABLE reco_taste (
      profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      vector TEXT NOT NULL,
      signals INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `,
};
