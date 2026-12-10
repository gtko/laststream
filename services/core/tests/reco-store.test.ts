import { describe, expect, it } from 'vitest';
import { openUserDb } from '../src/platform/node/user-db.js';
import { RECO_MIGRATION } from '../src/user/reco/migration.js';
import { RETENTION_DAYS, RecoStore } from '../src/user/reco/store.js';

/** Store des recommandations : séries enchaînées, purge, rejet puis retour en grâce, goût effacé avec le temps. */

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 10, 20);

function seeded() {
  const db = openUserDb(':memory:');
  db.exec("INSERT INTO accounts (id, username, password_hash, is_owner, created_at) VALUES ('a1', 'alice', 'h', 1, '2026-01-01')");
  db.exec(
    `INSERT INTO profiles (id, account_id, name, avatar_color, is_kid, kid_max_age, allowed_catalogs, created_at)
     VALUES ('p1', 'a1', 'Alice', '#ff0000', 0, NULL, '[]', '2026-01-02T00:00:00.000Z'),
            ('p2', 'a1', 'Zoé', '#00ff00', 1, 10, '[]', '2026-01-02T00:00:00.000Z')`,
  );
  return { db, store: new RecoStore(db) };
}

describe('RecoStore', () => {
  it('migration 47', () => {
    expect(RECO_MIGRATION.version).toBe(47);
  });

  it('un épisode fini peu après un autre de la même série pèse moins', () => {
    const { store } = seeded();
    store.recordRecoEvents('p1', [{ kind: 'finish', item: 'tv:1', features: { g: [18] } }], NOW);
    const first = store.getRecoTaste('p1')!.vector['g:18']!;
    store.recordRecoEvents('p1', [{ kind: 'finish', item: 'tv:1', features: { g: [18] } }], NOW + 1000);
    const second = store.getRecoTaste('p1')!.vector['g:18']! - first;
    expect(second).toBeCloseTo(first * 0.3, 3);
  });

  it('les goûts s’effacent avec le temps et les vieux signaux sont purgés', () => {
    const { db, store } = seeded();
    store.recordRecoEvents('p1', [{ kind: 'like', item: 'movie:1', features: { g: [28] } }], NOW - (RETENTION_DAYS + 1) * DAY);
    const before = store.getRecoTaste('p1')!.vector['g:28']!;
    store.recordRecoEvents('p1', [{ kind: 'impression', item: 'movie:2' }], NOW);
    expect(store.getRecoTaste('p1')!.vector['g:28']!).toBeLessThan(before / 4);
    expect(Number(db.prepare('SELECT COUNT(*) AS n FROM reco_events').get()!.n)).toBe(1);
  });

  it('un titre rejeté puis aimé de nouveau revient ; lassitude seulement sans clic', () => {
    const { store } = seeded();
    store.recordRecoEvents('p1', [{ kind: 'hide', item: 'movie:1' }, { kind: 'impression', item: 'movie:2' }, { kind: 'impression', item: 'movie:3' }], NOW);
    store.recordRecoEvents('p1', [{ kind: 'open', item: 'movie:3' }], NOW + 10);
    let inputs = store.getRankingInputs(['p1'], ['movie:1', 'movie:2', 'movie:3'], NOW + 20);
    expect([...inputs.rejected]).toEqual(['movie:1']);
    expect(inputs.fatigue).toEqual({ 'movie:2': 1 });
    store.recordRecoEvents('p1', [{ kind: 'like', item: 'movie:1' }], NOW + 30);
    inputs = store.getRankingInputs(['p1'], ['movie:1'], NOW + 40);
    expect(inputs.rejected.size).toBe(0);
    expect(inputs.pop).toEqual({ 'movie:1': 1 });
  });

  it('groupe : confiance nulle si un profil n’a aucun goût', () => {
    const { store } = seeded();
    store.recordRecoEvents('p1', [{ kind: 'like', item: 'movie:1', features: { g: [28] } }], NOW);
    expect(store.getRankingInputs(['p1', 'p2'], ['movie:9'], NOW).signals).toBe(0);
    expect(store.getRankingInputs(['p1'], ['movie:9'], NOW).signals).toBe(1);
    expect(store.getRankingInputs(['p2'], ['movie:9'], NOW).cf).toEqual({});
  });

  it('tableau de bord vide', () => {
    const { store } = seeded();
    const o = store.getRecoOverview(NOW);
    expect(o).toMatchObject({ total: 0, byDay: [], arms: [], stops: { total: 0, abandons: 0 }, topLiked: [], profiles: { withTaste: 0, active7d: 0, avgSignals: 0 } });
    expect(store.listRecoProfiles(NOW, 10)).toEqual([]);
    expect(store.listRecoEvents(10, 'p1')).toEqual([]);
  });

  it('goût corrompu lu comme vide', () => {
    const { db, store } = seeded();
    db.exec("INSERT INTO reco_taste (profile_id, vector, signals, updated_at) VALUES ('p1', 'pas du json', 3, 0), ('p2', 'null', 1, 0)");
    expect(store.getRecoTaste('p1')!.vector).toEqual({});
    expect(store.getRecoTaste('p2')!.vector).toEqual({});
    expect(store.getRecoOverview(NOW).topLiked).toEqual([]);
  });
});
