// Algorithme de recommandation, côté app : signaux envoyés par lots au serveur, classement des rangées, récolte.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; body: any; timeoutMs?: number }> = [];
let rankReply: unknown = { items: [] };
let failNext = false;
vi.mock('../src/data/userApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/userApi')>()),
  call: (path: string, o: { body?: unknown; timeoutMs?: number } = {}) => {
    calls.push({ path, body: o.body, timeoutMs: o.timeoutMs });
    if (failNext) { failNext = false; return Promise.reject(new Error('réseau')); }
    return Promise.resolve(path.endsWith('/rank') ? rankReply : { accepted: 1 });
  },
}));

const { auth } = await import('../src/data/auth');
const reco = await import('../src/data/recoApi');
const { rankItems } = await import('../src/ui/recoRank');

const signIn = (id = 'p1') => {
  auth.status = 'ready';
  auth.profile = { id } as never;
};

beforeEach(() => {
  calls.length = 0;
  rankReply = { items: [] };
  signIn();
  reco.setRecoHooks({ features: () => ({ g: [28, 1.5 as never], l: 'en', y: 1999, c: ['US', 'fr'] }), device: () => 'tv', surface: () => 'home' });
});
afterEach(async () => {
  await reco.flushReco();
  auth.status = 'local';
  auth.profile = null;
});

describe('signaux', () => {
  it('rien sans compte ni pour une clé invalide', () => {
    reco.recoSignal('open', 'person:1');
    auth.status = 'local';
    reco.recoSignal('open', 'movie:1');
    expect(reco.pendingReco()).toBe(0);
  });

  it('un lot par profil, avec contexte, traits nettoyés et marque d’exploration', async () => {
    reco.markExplored(['movie:2']);
    reco.recoSignal('impression', 'movie:1');
    reco.recoSignal('open', 'movie:2', { surface: 'search' });
    reco.recoSignal('stop', 'tv:3', { value: 0.4 });
    signIn('p2');
    reco.recoSignal('like', 'movie:4', { value: 99 });
    expect(reco.pendingReco()).toBe(4);
    await reco.flushReco();
    expect(calls.map((c) => c.path)).toEqual(['/profiles/p1/reco/events', '/profiles/p2/reco/events']);
    const [imp, open, stop] = calls[0]!.body.events;
    expect(imp).toMatchObject({ k: 'impression', i: 'movie:1', s: 'home', device: 'tv' });
    expect(imp.f).toBeUndefined();
    expect(open).toMatchObject({ k: 'open', s: 'search', x: true, f: { g: [28], l: 'en', y: 1999, c: ['US'] } });
    expect(stop.v).toBe(0.4);
    expect(calls[1]!.body.events[0].v).toBe(10);
  });

  it('envoi automatique à 50 signaux, et après quelques secondes', async () => {
    vi.useFakeTimers();
    try {
      for (let i = 0; i < reco.BATCH; i++) reco.recoSignal('impression', 'movie:' + (i + 1));
      expect(reco.pendingReco()).toBe(0);
      reco.recoSignal('open', 'movie:1');
      await vi.advanceTimersByTimeAsync(9000);
      expect(reco.pendingReco()).toBe(0);
      expect(calls).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('un envoi refusé abandonne le lot sans erreur', async () => {
    failNext = true;
    reco.recoSignal('open', 'movie:1');
    await expect(reco.flushReco()).resolves.toBeUndefined();
    expect(reco.pendingReco()).toBe(0);
  });

  it('traits : rien de ce que le serveur refuserait', () => {
    expect(reco.cleanFeatures(undefined)).toBeUndefined();
    expect(reco.cleanFeatures({ g: [], l: 'eng', y: 1500, c: [] })).toBeUndefined();
    expect(reco.cleanFeatures({ g: [1, 2, 3, 4, 5, 6, 7, 8, 9], y: 2001 })).toEqual({ g: [1, 2, 3, 4, 5, 6, 7, 8], y: 2001 });
  });
});

describe('classement des rangées', () => {
  const items = [{ key: 'movie:1' }, { key: 'movie:2' }, { key: 'movie:3' }, { key: 'movie:4' }];

  it('ordre du serveur, titres rejetés retirés, exploration marquée', async () => {
    rankReply = { items: [{ item: 'movie:3', explore: false }, { item: 'movie:1', explore: true }, { item: 'movie:9', explore: false }, { item: 'movie:2', explore: false }] };
    const ranked = await rankItems(items);
    expect(ranked.map((i) => i.key)).toEqual(['movie:3', 'movie:1', 'movie:2']);
    expect(calls[0]!.body).toMatchObject({ device: 'tv', candidates: [{ i: 'movie:1', f: { g: [28] } }, { i: 'movie:2' }, { i: 'movie:3' }, { i: 'movie:4' }] });
    reco.recoSignal('open', 'movie:1');
    await reco.flushReco();
    expect(calls[1]!.body.events[0].x).toBe(true);
  });

  it('même liste sans compte, trop courte, ou si le serveur ne répond pas', async () => {
    expect(await rankItems(items.slice(0, 2))).toEqual(items.slice(0, 2));
    rankReply = { nope: 1 };
    expect(await rankItems(items)).toBe(items);
    failNext = true;
    expect(await rankItems(items)).toBe(items);
    auth.status = 'local';
    expect(await rankItems(items)).toBe(items);
    expect(await reco.rankReco(['bad'])).toBeNull();
    signIn();
    expect(await reco.rankReco(['bad'])).toBeNull();
  });
});
