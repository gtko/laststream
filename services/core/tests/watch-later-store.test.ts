// « À regarder plus tard » (LAST-1696) : table à part de la bibliothèque, et oubli de l'instantané Trakt / Simkl à la migration.
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS } from '../src/user/migrations.js';
import { wrapSqlite } from '../src/platform/node/user-db.js';
import { applySyncWrites, syncLocalData } from '../src/sync/store.js';

function base(upTo: number) {
  const db = wrapSqlite(new DatabaseSync(':memory:'));
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db, MIGRATIONS.filter((m) => m.version <= upTo));
  db.exec("INSERT INTO accounts (id, username, password_hash, is_owner, created_at) VALUES ('a1', 'alice', 'h', 1, '2026-01-01')");
  db.exec(
    "INSERT INTO profiles (id, account_id, name, avatar_color, is_kid, kid_max_age, allowed_catalogs, created_at) VALUES ('p1', 'a1', 'Greg', '#000000', 0, NULL, '[]', '2026-01-02T00:00:00.000Z')",
  );
  return db;
}

describe('« À regarder plus tard »', () => {
  it('migration 43 : oublie l’instantané de liste de la synchro, garde le reste de son état', () => {
    const db = base(41);
    const state = JSON.stringify({ localList: ['movie:550'], remoteList: ['movie:550'], remoteActivity: { a: 1 }, localPrint: 'x' });
    db.prepare(
      "INSERT INTO profile_sync (profile_id, service, sealed, state, connected_at, updated_at) VALUES ('p1', 'trakt', 's', ?, '2026-01-01', '2026-01-01')",
    ).run(state);
    migrate(db, MIGRATIONS);
    const after = JSON.parse(String(db.prepare("SELECT state FROM profile_sync WHERE profile_id = 'p1'").get()?.state));
    expect(after).toEqual({ remoteActivity: { a: 1 }, localPrint: 'x' });
  });

  it('la synchro lit et écrit la liste, jamais la bibliothèque', () => {
    const db = base(Math.max(...MIGRATIONS.map((m) => m.version)));
    db.exec("INSERT INTO library_items (profile_id, type, title_ref, tmdb_id, imdb_id, title, poster, added_at) VALUES ('p1', 'movie', 'tmdb:1', 1, NULL, 'Gardé', NULL, '2026-01-01')");
    db.exec("INSERT INTO watch_later_items (profile_id, type, title_ref, tmdb_id, imdb_id, title, poster, added_at) VALUES ('p1', 'movie', 'tmdb:2', 2, NULL, 'Plus tard', NULL, '2026-01-01')");
    expect(syncLocalData(db, 'p1').library.map((r) => r.tmdbId)).toEqual([2]);
    applySyncWrites(db, 'p1', {
      watched: [],
      libraryAdd: [{ type: 'series', tmdbId: 3, imdbId: null, title: 'Venue de Trakt', poster: null, addedAt: '2026-01-02' }],
      libraryRemove: [{ type: 'movie', tmdbId: 2, imdbId: null }],
      progress: [],
    });
    expect(syncLocalData(db, 'p1').library.map((r) => r.tmdbId)).toEqual([3]);
    expect(db.prepare("SELECT tmdb_id FROM library_items WHERE profile_id = 'p1' AND removed = 0").all().map((r) => r.tmdb_id)).toEqual([1]);
  });
});
