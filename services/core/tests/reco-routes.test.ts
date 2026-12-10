/* eslint-disable @typescript-eslint/no-explicit-any -- corps JSON de tests */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AdminRig, inviteAndRegister, type Member, request, startAdmin } from './admin-harness.js';
import { registerRecoAdminRoutes } from '../src/admin/ops-reco.js';
import { newApp } from '../src/http/app-env.js';
import { MAX_CANDIDATES, MAX_EVENTS } from '../src/user/reco/routes.js';
import type { RecoRepo } from '../src/user/repo.js';
import { UserApiError } from '../src/user/validation.js';
import { createProfileVia } from './user-harness.js';

/** Algorithme de recommandation : récolte des signaux, goût par profil, classement, suivi dans l'administration. */

let rig: AdminRig;
let owner: Member;

const base = (m: Member, profile = m.profile) => `/user/profiles/${profile}/reco`;
const post = (m: Member, path: string, body: unknown, profile?: string) =>
  request<any>(rig.app, 'POST', base(m, profile) + path, { token: m.token, body });
const scifi = { g: [878], l: 'en', y: 2014, c: ['US'], p: [1], k: [2] };
const comedy = { g: [35], l: 'fr', y: 2019 };

beforeEach(async () => {
  rig = await startAdmin();
  owner = rig.owner;
});

afterEach(async () => {
  await rig.app.close();
});

describe('récolte des signaux', () => {
  it('enregistre un lot et forme le goût du profil', async () => {
    const res = await post(owner, '/events', {
      events: [
        { k: 'impression', i: 'movie:1', s: 'home', device: 'tv', hour: 21 },
        { k: 'finish', i: 'movie:157336', f: scifi, device: 'tv', hour: 21 },
        { k: 'hide', i: 'movie:2', f: comedy },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.accepted).toBe(3);
    const taste = await request<any>(rig.app, 'GET', base(owner) + '/taste', { token: owner.token });
    expect(taste.body.signals).toBe(2);
    expect(taste.body.liked.map((f: any) => f.key)).toContain('g:878');
    expect(taste.body.disliked.map((f: any) => f.key)).toContain('g:35');
  });

  it('refuse un lot invalide ou un profil d’un autre compte', async () => {
    expect((await post(owner, '/events', { events: [] })).status).toBe(400);
    const many = Array.from({ length: MAX_EVENTS + 1 }, () => ({ k: 'open', i: 'movie:1' }));
    expect((await post(owner, '/events', { events: many })).status).toBe(400);
    const tooMany = Array.from({ length: MAX_CANDIDATES + 1 }, (_, n) => ({ i: `movie:${n + 1}` }));
    expect((await post(owner, '/rank', { candidates: tooMany })).status).toBe(400);
    expect((await post(owner, '/events', { events: [{ k: 'boom', i: 'movie:1' }] })).status).toBe(400);
    expect((await post(owner, '/events', { events: [{ k: 'open', i: 'movie:1', f: { z: 1 } }] })).status).toBe(400);
    const bob = await inviteAndRegister(rig.app, owner, 'bob');
    expect((await post(bob, '/events', { events: [{ k: 'open', i: 'movie:1' }] }, owner.profile)).status).toBe(404);
  });

  it('goût vide au départ', async () => {
    const taste = await request<any>(rig.app, 'GET', base(owner) + '/taste', { token: owner.token });
    expect(taste.body).toEqual({ signals: 0, liked: [], disliked: [] });
  });
});

describe('classement', () => {
  it('fait remonter ce que le profil aime et retire ce qu’il a rejeté', async () => {
    const watched = Array.from({ length: 29 }, (_, n) => ({ k: 'finish', i: `movie:${100 + n}`, f: scifi }));
    await post(owner, '/events', { events: [...watched, { k: 'hide', i: 'movie:3', f: comedy }] });
    const res = await post(owner, '/rank', {
      candidates: [{ i: 'movie:1', f: comedy }, { i: 'movie:2', f: { g: [878], l: 'en' } }, { i: 'movie:3', f: comedy }],
      explore: false,
      hour: 22,
      device: 'tv',
    });
    expect(res.status).toBe(200);
    expect(res.body.items.map((r: any) => r.item)).toEqual(['movie:2', 'movie:1']);
    expect(res.body.items[0].why).toEqual({ kind: 'feature', key: 'g:878' });
    expect(res.body.signals).toBe(30);
  });

  it('« les gens comme toi » : ce qu’un profil proche a aimé remonte', async () => {
    const bob = await inviteAndRegister(rig.app, owner, 'bob');
    await post(bob, '/events', { events: [{ k: 'like', i: 'movie:10' }, { k: 'like', i: 'movie:20' }] });
    await post(owner, '/events', { events: [{ k: 'finish', i: 'movie:10' }] });
    const res = await post(owner, '/rank', { candidates: [{ i: 'movie:30' }, { i: 'movie:20' }], explore: false });
    expect(res.body.items.map((r: any) => r.item)).toEqual(['movie:20', 'movie:30']);
  });

  it('soirée à plusieurs : goûts mélangés des profils du compte, profil inconnu refusé', async () => {
    const lea = (await createProfileVia(rig.app, owner.token, { name: 'Léa' })).body.id;
    await post(owner, '/events', { events: [{ k: 'finish', i: 'movie:10', f: scifi }] }, lea);
    const res = await post(owner, '/rank', { candidates: [{ i: 'movie:1', f: comedy }, { i: 'movie:2', f: scifi }], with: [lea], explore: false });
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    expect((await post(owner, '/rank', { candidates: [{ i: 'movie:1' }], with: ['inconnu'] })).status).toBe(404);
  });
});

describe('administration', () => {
  it('tableau de bord, profils, signaux et goût d’un profil', async () => {
    await post(owner, '/events', {
      events: [
        { k: 'impression', i: 'movie:1', s: 'home', device: 'desktop', x: true },
        { k: 'open', i: 'movie:1', s: 'home', device: 'desktop', x: true },
        { k: 'play', i: 'movie:1', f: scifi },
        { k: 'stop', i: 'movie:1', v: 0.05, f: scifi },
      ],
    });
    const overview = await rig.call('GET', '/admin/reco');
    expect(overview.status).toBe(200);
    expect(overview.body.total).toBe(4);
    expect(overview.body.kinds7d).toMatchObject({ impression: 1, open: 1, play: 1, stop: 1 });
    expect(overview.body.arms).toEqual([
      { explore: false, impressions: 0, opens: 0, plays: 1 },
      { explore: true, impressions: 1, opens: 1, plays: 0 },
    ]);
    expect(overview.body.stops).toEqual({ total: 1, abandons: 1 });
    expect(overview.body.profiles).toMatchObject({ withTaste: 1, active7d: 1 });
    expect(overview.body.bySurface.home).toBe(2);

    const events = await rig.call('GET', '/admin/reco/events?limit=2');
    expect(events.body.events).toHaveLength(2);
    expect(events.body.events[0]).toMatchObject({ kind: 'stop', profile: 'alice', value: 0.05 });

    const profiles = await rig.call('GET', '/admin/reco/profiles');
    expect(profiles.body.profiles[0]).toMatchObject({ profileId: owner.profile, account: 'alice', events7d: 4, isKid: false });

    const one = await rig.call('GET', `/admin/reco/profiles/${owner.profile}`);
    expect(one.body.events).toHaveLength(4);
    expect(one.body.signals).toBe(3);
    expect((await rig.call('GET', '/admin/reco/profiles/inconnu')).status).toBe(404);
  });

  it('réservé au profil administrateur', async () => {
    const bob = await inviteAndRegister(rig.app, owner, 'bob');
    const res = await request(rig.app, 'GET', '/admin/reco', { token: bob.token, headers: { 'x-profile-id': bob.profile } });
    expect(res.status).toBe(403);
  });
});

describe('routes d’administration seules', () => {
  it('le garde du propriétaire passe avant toute lecture', async () => {
    const router = newApp();
    let reads = 0;
    const reco = new Proxy({}, { get: () => () => { reads += 1; return Promise.resolve([]); } }) as unknown as RecoRepo;
    registerRecoAdminRoutes(router, { owner: () => Promise.reject(new UserApiError(403, 'owner_only')), reco: () => reco });
    router.onError((err) => new Response(null, { status: err instanceof UserApiError ? err.status : 500 }));
    for (const path of ['/reco', '/reco/events', '/reco/profiles', '/reco/profiles/p1']) {
      expect((await router.request(path)).status).toBe(403);
    }
    expect(reads).toBe(0);
  });
});
