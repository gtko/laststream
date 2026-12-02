import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type RunningApp, startApp } from './lt-harness.js';
import { inviteAndRegister, type Member } from './social-harness.js';
import { type ErrorBody, createProfileVia, loginAs, PASSWORD, request } from './user-harness.js';

interface PickBody {
  session: null | {
    id: string;
    deck: Array<{ k: string; n: string }>;
    members: Array<{ id: string; name: string; voted: number }>;
    joined: boolean;
    mine: Record<string, 0 | 1>;
    matches: string[];
    near: string[];
  };
}

let app: RunningApp;
let token: string;
let greg: string;
let lea: string;
let tom: string;

const deck = [
  { k: 'movie:1', n: 'Un' },
  { k: 'movie:2', n: 'Deux', p: '/deux.jpg', y: '2024' },
  { k: 'movie:3', n: 'Trois' },
];
const path = (profile: string, rest = '') => `/user/profiles/${profile}/pick${rest}`;

beforeEach(async () => {
  app = await startApp({});
  await request(app, 'POST', '/user/register', { body: { username: 'alice', password: PASSWORD } });
  token = await loginAs(app, 'alice');
  greg = (await createProfileVia(app, token, { name: 'Greg' })).body.id;
  lea = (await createProfileVia(app, token, { name: 'Léa' })).body.id;
  tom = (await createProfileVia(app, token, { name: 'Tom' })).body.id;
});

afterEach(async () => {
  await app.close();
});

describe('choisir à plusieurs (séance de swipe du foyer)', () => {
  it('aucune séance au départ', async () => {
    const res = await request<PickBody>(app, 'GET', path(greg), { token });
    expect(res.status).toBe(200);
    expect(res.body.session).toBeNull();
  });

  it('match quand tous les participants gardent le même titre', async () => {
    const open = await request<PickBody>(app, 'POST', path(greg), { token, body: { filters: { media: 'movie', mood: 'leger' }, deck } });
    expect(open.status).toBe(201);
    const sid = open.body.session!.id;
    expect(open.body.session!.members.map((m) => m.name)).toEqual(['Greg']);

    // Léa voit la séance et la rejoint.
    const seen = await request<PickBody>(app, 'GET', path(lea), { token });
    expect(seen.body.session?.id).toBe(sid);
    expect(seen.body.session?.joined).toBe(false);
    await request(app, 'POST', path(lea, `/${sid}/join`), { token });

    await request(app, 'POST', path(greg, `/${sid}/votes`), { token, body: { votes: [{ k: 'movie:1', v: 1 }, { k: 'movie:2', v: 1 }] } });
    const after = await request<PickBody>(app, 'POST', path(lea, `/${sid}/votes`), { token, body: { votes: [{ k: 'movie:1', v: 0 }, { k: 'movie:2', v: 1 }] } });
    expect(after.body.session?.matches).toEqual(['movie:2']);
    expect(after.body.session?.mine).toEqual({ 'movie:1': 0, 'movie:2': 1 });
    expect(after.body.session?.members.map((m) => m.voted)).toEqual([2, 2]);

    // Un troisième participant (qui vote sans rejoindre) : plus de match tant qu'il n'a pas gardé, mais un « presque ».
    const three = await request<PickBody>(app, 'POST', path(tom, `/${sid}/votes`), { token, body: { votes: [{ k: 'movie:2', v: 0 }] } });
    expect(three.body.session?.matches).toEqual([]);
    expect(three.body.session?.near).toEqual(['movie:2']);
  });

  it('seul, jamais de match ; les titres hors pile sont ignorés', async () => {
    const sid = (await request<PickBody>(app, 'POST', path(greg), { token, body: { filters: { media: 'movie' }, deck } })).body.session!.id;
    const res = await request<PickBody>(app, 'POST', path(greg, `/${sid}/votes`), { token, body: { votes: [{ k: 'movie:1', v: 1 }, { k: 'movie:99', v: 1 }] } });
    expect(res.body.session?.matches).toEqual([]);
    expect(res.body.session?.mine).toEqual({ 'movie:1': 1 });
  });

  it('une nouvelle séance ferme la précédente ; une séance fermée renvoie 404', async () => {
    const first = (await request<PickBody>(app, 'POST', path(greg), { token, body: { filters: { media: 'movie' }, deck } })).body.session!.id;
    const second = (await request<PickBody>(app, 'POST', path(lea), { token, body: { filters: { media: 'tv' }, deck: [{ k: 'tv:5', n: 'Cinq' }, { k: 'tv:6', n: 'Six' }] } })).body.session!.id;
    const stale = await request<ErrorBody>(app, 'POST', path(greg, `/${first}/join`), { token });
    expect(stale.status).toBe(404);
    expect((await request<PickBody>(app, 'GET', path(greg), { token })).body.session?.id).toBe(second);
    expect((await request(app, 'DELETE', path(greg, `/${second}`), { token })).status).toBe(204);
    expect((await request<PickBody>(app, 'GET', path(greg), { token })).body.session).toBeNull();
  });

  it('refuse une pile invalide et une séance d’un autre compte', async () => {
    const bad = await request<ErrorBody>(app, 'POST', path(greg), { token, body: { filters: { media: 'movie' }, deck: [{ k: 'film:1', n: 'x' }, { k: 'movie:2', n: 'y' }] } });
    expect(bad.status).toBe(400);
    const sid = (await request<PickBody>(app, 'POST', path(greg), { token, body: { filters: { media: 'movie' }, deck } })).body.session!.id;
    const bob = await inviteAndRegister(app, { token } as Member, 'bob');
    const other = await request<ErrorBody>(app, 'POST', path(bob.profile, `/${sid}/votes`), { token: bob.token, body: { votes: [{ k: 'movie:1', v: 1 }] } });
    expect(other.status).toBe(404);
  });
});
