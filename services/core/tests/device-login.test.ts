import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type RunningApp, startApp } from './lt-harness.js';
import { bootstrapOwner, type Member } from './social-harness.js';
import { type ErrorBody, createProfileVia, request } from './user-harness.js';

interface Started {
  code: string;
  poll: string;
  expiresAt: string;
  interval: number;
}

interface PollBody {
  status: 'pending' | 'approved';
  token?: string;
  expiresAt?: string;
  profileId?: string | null;
}

interface MeBody {
  account: { id: string; username: string };
  lockedProfileId: string | null;
}

const MINUTE = 60_000;
const TV_UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/94.0 Safari/537.36';

let app: RunningApp;
let alice: Member;

beforeEach(async () => {
  vi.stubEnv('LASTADDON_ALLOW_SIGNUP', '1');
  app = await startApp({});
  alice = await bootstrapOwner(app);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await app.close();
});

const start = async (body: unknown = {}) =>
  await request<Started & ErrorBody>(app, 'POST', '/user/device-login', { body, headers: { 'user-agent': TV_UA } });
const poll = async (secret: string) => await request<PollBody & ErrorBody>(app, 'POST', '/user/device-login/poll', { body: { poll: secret } });
const approve = async (code: string, token = alice.token) =>
  await request<ErrorBody>(app, 'POST', '/user/device-login/approve', { token, body: { code } });
const lookup = async (code: string, token = alice.token) =>
  await request<{ device: string; state: string; expiresAt: string } & ErrorBody>(app, 'GET', `/user/device-login/code/${encodeURIComponent(code)}`, { token });

describe('connexion d’un appareil par QR code', () => {
  it('la TV affiche un code, le téléphone valide, la TV reçoit sa propre session une seule fois', async () => {
    const started = await start({ name: 'TV du salon' });
    expect(started.status).toBe(201);
    expect(started.body.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(started.body.interval).toBe(2);
    expect(Date.parse(started.body.expiresAt) - Date.now()).toBeGreaterThan(9 * MINUTE);

    expect((await poll(started.body.poll)).body).toEqual({ status: 'pending' });

    const seen = await lookup(started.body.code.toLowerCase());
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({ device: 'TV du salon', state: 'pending' });

    expect((await approve(started.body.code)).status).toBe(204);
    expect((await lookup(started.body.code)).body.state).toBe('approved');

    const done = await poll(started.body.poll);
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('approved');
    expect(done.body.profileId).toBeNull();
    const me = await request<MeBody>(app, 'GET', '/user/me', { token: done.body.token });
    expect(me.status).toBe(200);
    expect(me.body.account.username).toBe('alice');
    expect(me.body.lockedProfileId).toBeNull();
    // La session du téléphone reste valable, et la demande est consommée.
    expect((await request(app, 'GET', '/user/me', { token: alice.token })).status).toBe(200);
    expect((await poll(started.body.poll)).body).toEqual({ error: 'code_invalid' });
  });

  it('sans nom donné, l’appareil est décrit par son navigateur', async () => {
    const started = await start();
    expect((await lookup(started.body.code)).body.device).toBe('Linux · Chrome');
  });

  it('valider ou lire un code exige une session', async () => {
    const started = await start();
    expect((await request(app, 'GET', `/user/device-login/code/${started.body.code}`)).status).toBe(401);
    expect((await request(app, 'POST', '/user/device-login/approve', { body: { code: started.body.code } })).status).toBe(401);
    expect((await poll(started.body.poll)).body.status).toBe('pending');
  });

  it('un code inconnu ou mal formé est refusé', async () => {
    expect((await lookup('ABCD-EFGH')).body).toEqual({ error: 'code_invalid' });
    expect((await lookup('ABCD-EFG0')).status).toBe(404);
    expect((await approve('ZZZZ-ZZZZ')).body).toEqual({ error: 'code_invalid' });
    expect((await poll('a'.repeat(43))).status).toBe(404);
    expect((await poll('court')).status).toBe(400);
  });

  it('un code validé ne se valide pas deux fois', async () => {
    const started = await start();
    await approve(started.body.code);
    expect((await approve(started.body.code)).body).toEqual({ error: 'code_used' });
  });

  it('refusé par le téléphone : la demande disparaît', async () => {
    const started = await start();
    const denied = await request(app, 'POST', '/user/device-login/deny', { token: alice.token, body: { code: started.body.code } });
    expect(denied.status).toBe(204);
    expect((await poll(started.body.poll)).status).toBe(404);
    expect((await lookup(started.body.code)).status).toBe(404);
  });

  it('abandonnée par l’appareil : le code ne vaut plus rien', async () => {
    const started = await start();
    expect((await request(app, 'POST', '/user/device-login/cancel', { body: { poll: started.body.poll } })).status).toBe(204);
    expect((await approve(started.body.code)).status).toBe(404);
  });

  it('échue après 10 minutes, validée ou non', async () => {
    const pending = await start();
    const approved = await start();
    await approve(approved.body.code);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    expect((await lookup(pending.body.code)).body).toEqual({ error: 'code_expired' });
    expect((await approve(pending.body.code)).body).toEqual({ error: 'code_expired' });
    expect((await poll(pending.body.poll)).body).toEqual({ error: 'code_expired' });
    expect((await poll(approved.body.poll)).body).toEqual({ error: 'code_expired' });
  });

  it('validée depuis une session verrouillée sur un profil invité : la TV l’est aussi', async () => {
    const marie = (await createProfileVia<{ id: string }>(app, alice.token, { name: 'Marie' })).body.id;
    const link = await request<{ token: string }>(app, 'POST', `/user/profiles/${marie}/household-invite`, {
      token: alice.token,
      headers: { 'x-profile-id': alice.profile },
      body: {},
    });
    const redeemed = await request<{ token: string }>(app, 'POST', '/user/household-invites/redeem', {
      body: { token: link.body.token, login: 'marie.hub', password: 'mot-de-passe-marie' },
    });
    const started = await start();
    expect((await approve(started.body.code, redeemed.body.token)).status).toBe(204);
    const done = await poll(started.body.poll);
    expect(done.body.profileId).toBe(marie);
    const me = await request<MeBody>(app, 'GET', '/user/me', { token: done.body.token });
    expect(me.body.lockedProfileId).toBe(marie);
  });

  it('limite les essais sur les codes (10 par minute et par IP)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await lookup('ABCD-EFGH')).status);
    expect(statuses.slice(0, 10).every((s) => s === 404)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
