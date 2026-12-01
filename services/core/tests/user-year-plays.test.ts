import { describe, expect, it } from 'vitest';
import { openUserDb } from '../src/platform/node/user-db.js';
import { type ProgressWrite, UserStore } from '../src/user/store.js';

/** Rétrospective de l'année (LAST-1691) : lectures réelles de l'année, sans marquage manuel ni lecture de quelques secondes. */

function seeded() {
  const db = openUserDb(':memory:');
  db.exec("INSERT INTO accounts (id, username, password_hash, is_owner, created_at) VALUES ('a1', 'alice', 'h', 1, '2026-01-01')");
  db.exec(
    `INSERT INTO profiles (id, account_id, name, avatar_color, is_kid, kid_max_age, allowed_catalogs, created_at)
     VALUES ('p1', 'a1', 'Alice', '#ff0000', 0, NULL, '[]', '2026-01-02T00:00:00.000Z'),
            ('p2', 'a1', 'Léo', '#00ff00', 0, NULL, '[]', '2026-01-02T00:00:00.000Z')`,
  );
  return new UserStore(db);
}

const play = (over: Partial<ProgressWrite>): ProgressWrite => ({
  profileId: 'p1',
  type: 'movie',
  tmdbId: 603,
  imdbId: null,
  season: 0,
  episode: 0,
  positionSec: 7000,
  durationSec: 7200,
  updatedAt: '2026-03-14T20:00:00.000Z',
  finished: true,
  ...over,
});

describe('yearPlays', () => {
  it('rend les lectures de la période, dans l’ordre, avec le temps regardé', () => {
    const users = seeded();
    users.upsertProgress(play({ tmdbId: 1, updatedAt: '2026-06-01T21:00:00.000Z' }));
    users.upsertProgress(play({ type: 'series', tmdbId: 1399, season: 1, episode: 2, positionSec: 2500, durationSec: 3300, updatedAt: '2026-02-01T22:00:00.000Z' }));
    users.upsertProgress(play({ tmdbId: 2, positionSec: 1800, finished: false, updatedAt: '2026-04-01T20:00:00.000Z' }));
    const items = users.yearPlays('p1', '2025-12-31', '2027-01-02');
    expect(items).toEqual([
      { type: 'series', tmdbId: 1399, season: 1, episode: 2, watchedSec: 3300, durationSec: 3300, finished: true, at: '2026-02-01T22:00:00.000Z' },
      { type: 'movie', tmdbId: 2, season: 0, episode: 0, watchedSec: 1800, durationSec: 7200, finished: false, at: '2026-04-01T20:00:00.000Z' },
      { type: 'movie', tmdbId: 1, season: 0, episode: 0, watchedSec: 7200, durationSec: 7200, finished: true, at: '2026-06-01T21:00:00.000Z' },
    ]);
  });

  it('écarte les autres années, les autres profils, les marquages manuels et les lectures de moins de 5 minutes', () => {
    const users = seeded();
    users.upsertProgress(play({ tmdbId: 1, updatedAt: '2025-06-01T21:00:00.000Z' }));
    users.upsertProgress(play({ tmdbId: 2, updatedAt: '2027-01-05T21:00:00.000Z' }));
    users.upsertProgress(play({ tmdbId: 3, profileId: 'p2' }));
    users.upsertProgress(play({ tmdbId: 4, positionSec: 120, finished: false }));
    users.setWatched({ profileId: 'p1', type: 'series', tmdbId: 1399, imdbId: null, episodes: [{ season: 1, episode: 1 }, { season: 1, episode: 2 }], watched: true, updatedAt: '2026-05-01T10:00:00.000Z' });
    users.upsertProgress(play({ tmdbId: 5 }));
    expect(users.yearPlays('p1', '2025-12-31', '2027-01-02').map((p) => p.tmdbId)).toEqual([5]);
  });

  it('écarte les progressions reprises d’un autre service, même réécrites ensuite par un import (LAST-1698)', () => {
    const users = seeded();
    users.upsertProgress(play({ tmdbId: 1, imported: true }));
    users.upsertProgress(play({ tmdbId: 2 }));
    users.upsertProgress(play({ tmdbId: 2, imported: true, updatedAt: '2026-03-15T20:00:00.000Z' }));
    users.upsertProgress(play({ tmdbId: 3, imported: true }));
    users.upsertProgress(play({ tmdbId: 3, updatedAt: '2026-03-16T20:00:00.000Z' }));
    expect(users.yearPlays('p1', '2025-12-31', '2027-01-02').map((p) => p.tmdbId)).toEqual([3]);
  });
});
