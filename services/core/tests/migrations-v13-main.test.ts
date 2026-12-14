import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS } from '../src/user/migrations.js';
import { wrapSqlite } from '../src/platform/node/user-db.js';
import type { SqlDb } from '../src/user/sql.js';

const tables = (db: SqlDb): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name);

/** Versions présentes : 1 à 39, contiguës (social v2 en 14 à 17, social v3 en 18 à 23, administration en 24 à 26, invitations du foyer en 27, billets de parrainage en 28, marquage « vu » manuel en 29, session TV du compte en 30, fin d'extrait des liens publics en 31, services du serveur en 32, coups de cœur des amis en 33, soirées planifiées en 34, clés OpenRouter du serveur en 35, abonnement de soutien en 36, forum communautaire en 37, feedbacks de l’app en 38, sections réservées du forum en 39). */
const EXPECTED_VERSIONS = Array.from({ length: 49 }, (_, i) => i + 1);

describe('migrations : v13 de main (title_starts) puis social v2 (14 à 17), social v3 (18 à 23), administration (24 à 26)', () => {
  it('numérotation continue, v13 = title_starts, social v2 en 14 à 17, social v3 en 18 à 23, annonces en 24, révocation d invitations en 25, sessions (user-agent, dernière activité) en 26', () => {
    expect(MIGRATIONS.map((m) => m.version)).toEqual(EXPECTED_VERSIONS);
    expect(MIGRATIONS[12]?.name).toMatch(/^lancements de titres par pays/);
    expect(MIGRATIONS.slice(13).map((m) => m.version)).toEqual([14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49]);
  });

  it('base déjà en v13 (déployée depuis main) : applique 14 à 30 sans toucher à title_starts', () => {
    const db = wrapSqlite(new DatabaseSync(':memory:'));
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, MIGRATIONS.slice(0, 13));
    db.exec("INSERT INTO title_starts (day, country, key, n) VALUES ('2026-01-01', 'CH', 'movie|tt1', 3)");
    db.exec("INSERT INTO accounts (id, username, password_hash, is_owner, created_at) VALUES ('a1', 'alice', 'h', 1, '2026-01-01')");
    db.exec(
      "INSERT INTO profiles (id, account_id, name, avatar_color, is_kid, kid_max_age, allowed_catalogs, created_at) VALUES ('p1', 'a1', 'Greg', '#000000', 0, NULL, '[]', '2026-01-02T00:00:00.000Z')",
    );
    expect(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v).toBe(13);

    migrate(db);

    expect(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => (r as { version: number }).version)).toEqual(
      MIGRATIONS.map((m) => m.version),
    );
    expect(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v).toBe(49);
    expect(tables(db)).toEqual(
      expect.arrayContaining(['title_starts', 'profile_friendships', 'profile_presence', 'messages', 'notes', 'note_creations', 'live_ticket_nonces', 'share_links', 'shared_lists', 'announcements', 'inbox_dismissed']),
    );
    expect(db.prepare('SELECT n FROM title_starts').get()?.n).toBe(3);
    expect(String(db.prepare("SELECT pid FROM profiles WHERE id = 'p1'").get()?.pid)).toMatch(/\S/);
  });

  it('base vierge : 1 à 30', () => {
    const db = wrapSqlite(new DatabaseSync(':memory:'));
    migrate(db);
    expect(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get()?.n).toBe(EXPECTED_VERSIONS.length);
    expect(tables(db)).toEqual(expect.arrayContaining(['title_starts', 'live_ticket_nonces']));
  });

  it('base v17 avec messages : la reconstruction de la table garde chaque message (kind text, destinataire, ordre)', () => {
    const db = wrapSqlite(new DatabaseSync(':memory:'));
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, MIGRATIONS.slice(0, 17));
    db.exec("INSERT INTO accounts (id, username, password_hash, is_owner, created_at) VALUES ('a1', 'alice', 'h', 1, '2026-01-01'), ('a2', 'bob', 'h', 0, '2026-01-01')");
    db.exec(
      "INSERT INTO profiles (id, account_id, name, avatar_color, is_kid, kid_max_age, allowed_catalogs, created_at, pid, handle_name, handle_key, handle_tag) VALUES ('p1', 'a1', 'Alice', '#000000', 0, NULL, '[]', '2026-01-02T00:00:00.000Z', 'PPPPPPPPPPPPPPPP', 'Alice', 'alice', 'AAAA'), ('p2', 'a2', 'Bob', '#000000', 0, NULL, '[]', '2026-01-02T00:00:00.000Z', 'QQQQQQQQQQQQQQQQ', 'Bob', 'bob', 'BBBB')",
    );
    db.exec(
      `INSERT INTO messages (id, from_pid, to_pid, body, context, created_at, read_at) VALUES ('m1', 'PPPPPPPPPPPPPPPP', 'QQQQQQQQQQQQQQQQ', 'un', NULL, 1000, NULL), ('m2', 'QQQQQQQQQQQQQQQQ', 'PPPPPPPPPPPPPPPP', 'deux', '{"type":"movie","tmdbId":603}', 2000, 2500)`,
    );

    migrate(db);

    const rows = db.prepare('SELECT id, to_pid, group_id, kind, body, context, created_at, read_at FROM messages ORDER BY created_at').all();
    expect(rows).toEqual([
      { id: 'm1', to_pid: 'QQQQQQQQQQQQQQQQ', group_id: null, kind: 'text', body: 'un', context: null, created_at: 1000, read_at: null },
      { id: 'm2', to_pid: 'PPPPPPPPPPPPPPPP', group_id: null, kind: 'text', body: 'deux', context: '{"type":"movie","tmdbId":603}', created_at: 2000, read_at: 2500 },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v).toBe(Math.max(...MIGRATIONS.map((m) => m.version)));
  });
});

describe('migration 35 : clés OpenRouter du serveur', () => {
  it('une base en v34 garde ses clés serveur et accepte ensuite la clé et le modèle OpenRouter', () => {
    const db = wrapSqlite(new DatabaseSync(':memory:'));
    migrate(db, MIGRATIONS.filter((m) => m.version <= 34));
    db.prepare('INSERT INTO server_services (field, sealed, updated_at) VALUES (?, ?, ?)').run('tmdbToken', 'scelle', 1);
    expect(() => db.prepare('INSERT INTO server_services (field, sealed, updated_at) VALUES (?, ?, ?)').run('openrouterApiKey', 'x', 1)).toThrow();
    migrate(db);
    expect(db.prepare('SELECT field, sealed, updated_at FROM server_services').all()).toEqual([{ field: 'tmdbToken', sealed: 'scelle', updated_at: 1 }]);
    db.prepare('INSERT INTO server_services (field, sealed, updated_at) VALUES (?, ?, ?)').run('openrouterApiKey', 'a', 2);
    db.prepare('INSERT INTO server_services (field, sealed, updated_at) VALUES (?, ?, ?)').run('openrouterModel', 'b', 2);
    expect(() => db.prepare('INSERT INTO server_services (field, sealed, updated_at) VALUES (?, ?, ?)').run('inconnu', 'c', 2)).toThrow();
  });
});
