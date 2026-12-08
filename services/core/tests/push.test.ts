import { generateKeyPairSync, type webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '../src/deps.js';
import { newApp } from '../src/http/app-env.js';
import { openUserDb } from '../src/platform/node/user-db.js';
import { parseServiceAccount, resetFcmTokenCache, sendFcm, serviceAccountAssertion } from '../src/user/push/fcm.js';
import { recapMessage, recapPushPeriod, runPushJobs, runRecapPush } from '../src/user/push/jobs.js';
import type { PushConfig } from '../src/user/push/send.js';
import { registerPushRoutes } from '../src/user/push/routes.js';
import { PushStore, pushSubscriptionId } from '../src/user/push/store.js';
import { encryptPayload, fromB64url, isAllowedPushEndpoint, toB64url, vapidToken } from '../src/user/push/webpush.js';
import { asyncRepo, type UserBackend } from '../src/user/repo.js';
import { type ProgressWrite, UserStore } from '../src/user/store.js';
import { type RunningApp, startApp } from './lt-harness.js';
import { createProfileVia, loginAs, PASSWORD, request } from './user-harness.js';

/** Notifications push (LAST-1701) : chiffrement Web Push, VAPID, FCM, abonnements par profil, job du récap mensuel. */

const subtle = crypto.subtle;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: string | Uint8Array, length: number): Promise<Uint8Array> {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const infoBytes = typeof info === 'string' ? new TextEncoder().encode(info) : info;
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: infoBytes }, key, length * 8));
}

/** Côté navigateur : déchiffre un corps aes128gcm (un seul enregistrement). */
async function decrypt(body: Uint8Array, uaPrivate: webcrypto.CryptoKey, uaPublic: Uint8Array, auth: Uint8Array): Promise<string> {
  const salt = body.slice(0, 16);
  const idlen = body[20]!;
  const asPublic = body.slice(21, 21 + idlen);
  const asKey = await subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, uaPrivate, 256));
  const info = new Uint8Array([...new TextEncoder().encode('WebPush: info\0'), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(auth, ecdh, info, 32);
  const cek = await hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = await hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12);
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + idlen)));
  expect(plain[plain.length - 1]).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

async function browserSubscription() {
  const pair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as webcrypto.CryptoKeyPair;
  const uaPublic = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { privateKey: pair.privateKey, uaPublic, auth, p256dh: toB64url(uaPublic), authB64: toB64url(auth) };
}

async function vapidKeys() {
  const pair = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as webcrypto.CryptoKeyPair;
  const publicKey = toB64url(new Uint8Array(await subtle.exportKey('raw', pair.publicKey)));
  const { d } = await subtle.exportKey('jwk', pair.privateKey);
  return { publicKey, privateKey: d!, subject: 'https://laststream.app', verifyKey: pair.publicKey };
}


afterEach(() => vi.restoreAllMocks());
describe('chiffrement Web Push (RFC 8291)', () => {
  it('reproduit l’exemple de la RFC 8291', async () => {
    const body = await encryptPayload(
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      'BTBZMqHH6r4Tts7J_aSIgg',
      {
        salt: fromB64url('DGv6ra1nlYgDCS1FRnbzlw'),
        ephemeral: {
          publicKey: fromB64url('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'),
          privateKey: fromB64url('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
        },
      },
    );
    expect(toB64url(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('un message chiffré se déchiffre côté navigateur', async () => {
    const sub = await browserSubscription();
    const body = await encryptPayload(new TextEncoder().encode('{"title":"Récap"}'), sub.p256dh, sub.authB64);
    expect(await decrypt(body, sub.privateKey, sub.uaPublic, sub.auth)).toBe('{"title":"Récap"}');
  });

  it('le jeton VAPID est signé par la clé privée et vise l’origine du service', async () => {
    const keys = await vapidKeys();
    const jwt = await vapidToken('https://fcm.googleapis.com', keys, 1_000);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(new TextDecoder().decode(fromB64url(c!)))).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_000 + 12 * 3600, sub: 'https://laststream.app' });
    const ok = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, keys.verifyKey, fromB64url(s!), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });

  it('n’accepte que les services de push des navigateurs', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/QH1')).toBe(true);
    expect(isAllowedPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://evil.example/fcm.googleapis.com')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.example/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://127.0.0.1/x')).toBe(false);
  });
});

function serviceAccount() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    account: { projectId: 'laststream-test', clientEmail: 'push@laststream-test.iam.gserviceaccount.com', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() },
    publicKey,
  };
}

describe('FCM', () => {
  beforeEach(() => resetFcmTokenCache());

  it('signe l’assertion du compte de service', async () => {
    const { account, publicKey } = serviceAccount();
    const jwt = await serviceAccountAssertion(account, 100);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(new TextDecoder().decode(fromB64url(c!)))).toMatchObject({ iss: account.clientEmail, aud: 'https://oauth2.googleapis.com/token', iat: 100, exp: 3700 });
    const key = await subtle.importKey('spki', publicKey.export({ type: 'spki', format: 'der' }), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    expect(await subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(s!), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });

  it('envoie un message data, garde le jeton OAuth, reconnaît un appareil désinscrit', async () => {
    const { account } = serviceAccount();
    const calls: Array<{ url: string; body: string }> = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body) });
      if (url.startsWith('https://oauth2')) return Response.json({ access_token: 'ya29.x', expires_in: 3600 });
      if (calls.length === 2) return Response.json({ name: 'projects/x/messages/1' });
      return Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
    }) as typeof fetch;
    expect(await sendFcm('tok-1', { title: 'T' }, account, fake)).toBe('ok');
    expect(await sendFcm('tok-2', { title: 'T' }, account, fake)).toBe('gone');
    expect(calls.map((c) => c.url)).toEqual([
      'https://oauth2.googleapis.com/token',
      'https://fcm.googleapis.com/v1/projects/laststream-test/messages:send',
      'https://fcm.googleapis.com/v1/projects/laststream-test/messages:send',
    ]);
    expect(JSON.parse(calls[1]!.body)).toEqual({ message: { token: 'tok-1', data: { title: 'T' }, android: { priority: 'normal', ttl: '86400s' } } });
  });

  it('lit la clé du compte de service, et ignore une clé absente ou incomplète', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n';
    const json = { project_id: 'p', client_email: 'e@p.iam.gserviceaccount.com', private_key: pem };
    expect(parseServiceAccount(JSON.stringify(json))).toEqual({ projectId: 'p', clientEmail: 'e@p.iam.gserviceaccount.com', privateKey: pem });
    expect(parseServiceAccount(undefined)).toBeUndefined();
    expect(parseServiceAccount('{pas du json')).toBeUndefined();
    expect(parseServiceAccount(JSON.stringify({ ...json, client_email: 1 }))).toBeUndefined();
    expect(parseServiceAccount(JSON.stringify({ ...json, private_key: 'secret' }))).toBeUndefined();
  });

  it('jeton OAuth refusé : envoi en erreur, sans toucher FCM', async () => {
    const { account } = serviceAccount();
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      return new Response('non', { status: 400 });
    }) as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await sendFcm('tok-1', { title: 'T' }, account, fake)).toBe('error');
    expect(urls).toEqual(['https://oauth2.googleapis.com/token']);
  });
});

describe('texte et fenêtre du récap', () => {
  it('fenêtre : du 1er à 17 h UTC à la fin du 2, pour le mois précédent', () => {
    expect(recapPushPeriod(Date.UTC(2026, 11, 1, 16, 59))).toBeUndefined();
    expect(recapPushPeriod(Date.UTC(2026, 11, 1, 17, 41))).toEqual({ year: 2026, month: 11 });
    expect(recapPushPeriod(Date.UTC(2027, 0, 2, 23, 41))).toEqual({ year: 2026, month: 12 });
    expect(recapPushPeriod(Date.UTC(2026, 11, 3, 0, 41))).toBeUndefined();
  });

  it('français avec élision, anglais, adresse du récap', () => {
    const job = { name: 'Léa', titles: 8, seconds: 12 * 3600 };
    expect(recapMessage(job, { year: 2026, month: 11 }, 'fr')).toEqual({
      title: 'Léa, ton récap de novembre est prêt',
      body: '12 h devant l’écran, 8 titres. Viens voir ton mois.',
      url: '#/retro/2026-11',
      tag: 'laststream-recap-2026-11',
    });
    expect(recapMessage(job, { year: 2026, month: 4 }, 'fr').title).toBe('Léa, ton récap d’avril est prêt');
    expect(recapMessage({ ...job, titles: 1, seconds: 1200 }, { year: 2026, month: 8 }, 'de').body).toBe('1 titre ce mois-ci. Viens voir ton mois.');
    expect(recapMessage(job, { year: 2026, month: 11 }, 'en').title).toBe('Léa, your November recap is ready');
  });
});

describe('job du récap mensuel', () => {
  function seeded() {
    const db = openUserDb(':memory:');
    db.exec("INSERT INTO accounts (id, username, password_hash, is_owner, created_at) VALUES ('a1', 'alice', 'h', 1, '2026-01-01')");
    db.exec(
      `INSERT INTO profiles (id, account_id, name, avatar_color, is_kid, kid_max_age, allowed_catalogs, created_at)
       VALUES ('p1', 'a1', 'Alice', '#ff0000', 0, NULL, '[]', '2026-01-02T00:00:00.000Z'),
              ('p2', 'a1', 'Léo', '#00ff00', 0, NULL, '[]', '2026-01-02T00:00:00.000Z'),
              ('p3', 'a1', 'Zoé', '#0000ff', 1, 10, '[]', '2026-01-02T00:00:00.000Z')`,
    );
    return { store: new UserStore(db), push: new PushStore(db) };
  }
  const play = (over: Partial<ProgressWrite>): ProgressWrite => ({
    profileId: 'p1', type: 'movie', tmdbId: 603, imdbId: null, season: 0, episode: 0, positionSec: 7000, durationSec: 7200,
    updatedAt: '2026-11-14T20:00:00.000Z', finished: true, ...over,
  });

  it('prévient une fois les profils adultes abonnés qui ont regardé quelque chose, et oublie les appareils morts', async () => {
    const { store, push } = seeded();
    const users = asyncRepo(push);
    const fcmSub = (pid: string, token: string) =>
      pushSubscriptionId(pid, token).then((id) => push.savePushSubscription(id, { profileId: pid, kind: 'fcm', endpoint: token, topics: ['recap'], lang: pid === 'p2' ? 'en' : 'fr', now: 1 }));
    await fcmSub('p1', 'token-alice-phone');
    await fcmSub('p1', 'token-alice-old');
    await fcmSub('p2', 'token-leo');
    await fcmSub('p3', 'token-zoe');
    store.upsertProgress(play({}));
    store.upsertProgress(play({ tmdbId: 604, profileId: 'p3' }));
    store.upsertProgress(play({ tmdbId: 605, profileId: 'p2', updatedAt: '2026-10-30T20:00:00.000Z' }));
    // Film seulement ouvert 7 min en novembre : ne compte pas (LAST-1702).
    store.upsertProgress(play({ tmdbId: 606, profileId: 'p2', positionSec: 420, finished: false }));

    const { account } = serviceAccount();
    const config: PushConfig = { fcm: account, fcmClient: { projectId: 'laststream-test', appId: 'a', apiKey: 'k', senderId: 's' } };
    resetFcmTokenCache();
    const sent: Array<{ token: string; title: string }> = [];
    const fake = (async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://oauth2')) return Response.json({ access_token: 'ya29.x', expires_in: 3600 });
      const { message } = JSON.parse(String(init?.body)) as { message: { token: string; data: { title: string } } };
      if (message.token === 'token-alice-old') return Response.json({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
      sent.push({ token: message.token, title: message.data.title });
      return Response.json({});
    }) as typeof fetch;

    const now = Date.UTC(2026, 11, 1, 17, 41);
    expect(await runRecapPush(users, now, config, fake)).toBe(1);
    // Léo n'a fait qu'ouvrir un film en novembre, Zoé est un profil enfant.
    expect(sent).toEqual([{ token: 'token-alice-phone', title: 'Alice, ton récap de novembre est prêt' }]);
    expect(push.pushTarget(await pushSubscriptionId('p1', 'token-alice-old'), 'p1')).toBeUndefined();
    // Relancé : rien de plus.
    expect(await runRecapPush(users, now + 3_600_000, config, fake)).toBe(0);
    // Hors fenêtre : le job ne lit même pas la base.
    await runPushJobs(users, Date.UTC(2026, 11, 5), config, fake);
    expect(sent).toHaveLength(1);
  });

  it('un abonnement sans sujet est retiré, et un job en panne ne fait pas tomber le cron', async () => {
    const { push } = seeded();
    const id = await pushSubscriptionId('p1', 'token-alice');
    push.savePushSubscription(id, { profileId: 'p1', kind: 'fcm', endpoint: 'token-alice', topics: ['recap'], lang: 'fr', now: 1 });
    expect(push.pushSubscriptionTopics(id, 'p1')).toEqual(['recap']);
    push.savePushSubscription(id, { profileId: 'p1', kind: 'fcm', endpoint: 'token-alice', topics: [], lang: 'fr', now: 2 });
    expect(push.pushSubscriptionTopics(id, 'p1')).toBeNull();

    const broken = { ...asyncRepo(push), claimRecapPush: () => Promise.reject(new Error('base indisponible')) };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const config: PushConfig = { fcm: serviceAccount().account };
    await expect(runPushJobs(broken, Date.UTC(2026, 11, 1, 17, 41), config)).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledWith('[push] récap échoué', 'Error');
  });
});

describe('routes /user/profiles/:id/push', () => {
  let app: RunningApp;
  let token: string;
  let profile: string;
  let pushed: Array<{ url: string; body: Uint8Array }>;
  let keys: Awaited<ReturnType<typeof vapidKeys>>;

  beforeEach(async () => {
    keys = await vapidKeys();
    vi.stubEnv('VAPID_PUBLIC_KEY', keys.publicKey);
    vi.stubEnv('VAPID_PRIVATE_KEY', keys.privateKey);
    pushed = [];
    const fake = (async (url: string, init?: RequestInit) => {
      pushed.push({ url, body: new Uint8Array(init?.body as ArrayBuffer) });
      return new Response(null, { status: url.endsWith('/dead') ? 410 : 201 });
    }) as typeof fetch;
    app = await startApp({ fetch: fake });
    await request(app, 'POST', '/user/register', { body: { username: 'alice', password: PASSWORD } });
    token = await loginAs(app, 'alice');
    profile = (await createProfileVia(app, token, { name: 'Alice' })).body.id;
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  const path = (rest = '') => `/user/profiles/${profile}/push${rest}`;

  it('déclare les routes des appareils d’un profil', () => {
    const router = newApp();
    registerPushRoutes(router, {} as AppDeps, {} as UserBackend);
    expect(router.routes.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /profiles/:id/push',
      'POST /profiles/:id/push/lookup',
      'PUT /profiles/:id/push',
      'POST /profiles/:id/push/remove',
      'POST /profiles/:id/push/test',
    ]);
  });

  it('annonce les voies disponibles', async () => {
    const res = await request<{ web: { publicKey: string } | null; fcm: unknown }>(app, 'GET', path(), { token });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ web: { publicKey: keys.publicKey }, fcm: null });
  });

  it('abonne, retrouve, envoie un essai déchiffrable, puis désabonne', async () => {
    const sub = await browserSubscription();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    expect((await request(app, 'POST', path('/lookup'), { token, body: { endpoint } })).body).toEqual({ topics: null });
    const put = await request(app, 'PUT', path(), { token, body: { kind: 'web', endpoint, keys: { p256dh: sub.p256dh, auth: sub.authB64 }, topics: ['recap'], lang: 'fr-FR' } });
    expect(put.status).toBe(200);
    expect((await request(app, 'POST', path('/lookup'), { token, body: { endpoint } })).body).toEqual({ topics: ['recap'] });

    const test = await request<{ result: string }>(app, 'POST', path('/test'), { token, body: { endpoint } });
    expect(test.body.result).toBe('ok');
    expect(pushed[0]?.url).toBe(endpoint);
    const message = JSON.parse(await decrypt(pushed[0]!.body, sub.privateKey, sub.uaPublic, sub.auth)) as { title: string; url: string };
    expect(message).toMatchObject({ title: 'Les notifications sont activées', url: '#/settings' });

    await request(app, 'POST', path('/remove'), { token, body: { endpoint } });
    expect((await request(app, 'POST', path('/lookup'), { token, body: { endpoint } })).body).toEqual({ topics: null });
  });

  it('refuse un service de push inconnu et la voie FCM non configurée', async () => {
    const sub = await browserSubscription();
    const bad = await request<{ error: string }>(app, 'PUT', path(), { token, body: { kind: 'web', endpoint: 'https://evil.example/x', keys: { p256dh: sub.p256dh, auth: sub.authB64 }, topics: ['recap'] } });
    expect(bad.status).toBe(400);
    const fcm = await request(app, 'PUT', path(), { token, body: { kind: 'fcm', endpoint: 'f'.repeat(40), topics: ['recap'] } });
    expect(fcm.status).toBe(404);
  });

  it('un appareil mort est oublié dès l’essai', async () => {
    const sub = await browserSubscription();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/dead';
    await request(app, 'PUT', path(), { token, body: { kind: 'web', endpoint, keys: { p256dh: sub.p256dh, auth: sub.authB64 }, topics: ['recap'] } });
    expect((await request<{ result: string }>(app, 'POST', path('/test'), { token, body: { endpoint } })).body.result).toBe('gone');
    expect((await request(app, 'POST', path('/lookup'), { token, body: { endpoint } })).body).toEqual({ topics: null });
  });
});
