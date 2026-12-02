import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalInviteCode, generateBetaKey, normalizeEmail } from '../src/beta/keys.js';
import type { MailMessage } from '../src/billing/mail.js';
import { type RunningApp, startApp } from './lt-harness.js';
import { bootstrapOwner, type Member } from './social-harness.js';
import { loginAs, PASSWORD, request } from './user-harness.js';

/** Clés d'invitation de la bêta (LAST-1712) : stock limité, une clé par adresse, captcha, e-mail, inscription. */

interface Status {
  open: boolean;
  total: number;
  remaining: number;
  ttlDays: number;
  siteKey: string | null;
}

let app: RunningApp;
let owner: Member;
let sent: MailMessage[];
let captchaCalls: URLSearchParams[];
let mailFails: boolean;

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

async function start(mailer = true) {
  sent = [];
  captchaCalls = [];
  mailFails = false;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) !== SITEVERIFY) return new Response('{}', { status: 404 });
    const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    captchaCalls.push(form);
    return new Response(JSON.stringify({ success: form.get('response') === 'jeton-valide' }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const send = async (m: MailMessage) => {
    if (mailFails) throw new Error('service indisponible');
    sent.push(m);
  };
  app = await startApp({ fetch: fetchImpl, extra: mailer ? { mailer: { send } } : {} });
  owner = await bootstrapOwner(app, 'alice');
}

const ask = (email: unknown, extra: Record<string, unknown> = {}) =>
  request<{ sent?: boolean; remaining?: number; error?: string }>(app, 'POST', '/user/beta/keys', { body: { email, ...extra } });
const admin = <T>(method: string, body?: unknown) => request<T>(app, method, '/admin/settings', { token: owner.token, headers: { 'x-profile-id': owner.profile }, body });
const status = async () => (await request<Status>(app, 'GET', '/user/beta/keys')).body;
const keyOf = (m: MailMessage | undefined) => /LS(-[2-9A-Z]{4}){3}/.exec(m?.text ?? '')?.[0];

beforeEach(async () => {
  vi.stubEnv('LASTADDON_BETA_KEYS', '3');
  vi.stubEnv('LASTADDON_PUBLIC_URL', 'https://app.example');
  await start();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  await app.close();
});

describe('adresses et clés', () => {
  it('normalise les adresses : casse, suffixe +, points Gmail ; refuse les adresses mal formées ou jetables', () => {
    expect(normalizeEmail(' Camille.Durand+films@Gmail.com ')).toEqual({ email: 'camille.durand+films@gmail.com', key: 'camilledurand@gmail.com' });
    expect(normalizeEmail('a.b@googlemail.com')?.key).toBe('ab@gmail.com');
    expect(normalizeEmail('a.b+x@exemple.fr')?.key).toBe('a.b@exemple.fr');
    for (const bad of ['', 'pas-une-adresse', 'a@b', 'a b@c.fr', 'x@mailinator.com', 'x@yopmail.com', '+x@exemple.fr', 42, null]) {
      expect(normalizeEmail(bad)).toBeUndefined();
    }
  });

  it('tire des clés LS-XXXX-XXXX-XXXX sans caractères ambigus, toutes différentes', () => {
    const keys = new Set(Array.from({ length: 200 }, generateBetaKey));
    expect(keys.size).toBe(200);
    for (const key of keys) expect(key).toMatch(/^LS(-[2-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(canonicalInviteCode('ls-abcd-efgh-2345')).toBe('LS-ABCD-EFGH-2345');
    expect(canonicalInviteCode('aBcDeFgHiJkLmNoPqRsTuV')).toBe('aBcDeFgHiJkLmNoPqRsTuV');
  });
});

describe('stock', () => {
  it('compteur public ; une clé par adresse, envoyée par e-mail et jamais dans la réponse', async () => {
    expect(await status()).toEqual({ open: true, total: 3, remaining: 3, ttlDays: 365, siteKey: null });
    const first = await ask('Camille@Exemple.fr', { lang: 'fr' });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ sent: true, remaining: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('camille@exemple.fr');
    expect(sent[0]?.subject).toContain('bêta');
    const key = keyOf(sent[0]);
    expect(key).toBeDefined();
    expect(sent[0]?.text).toContain(`https://app.example/?invite=${key}`);
    expect(sent[0]?.html).toContain(key);

    // Même boîte écrite autrement : pas de seconde clé, et pas de second e-mail dans les dix minutes.
    expect((await ask('camille+2@exemple.fr')).body).toEqual({ sent: true, remaining: 2 });
    expect(sent).toHaveLength(1);
    expect((await status()).remaining).toBe(2);
  });

  it('e-mail en anglais pour une autre langue', async () => {
    await ask('sam@example.org', { lang: 'en' });
    expect(sent[0]?.subject).toBe('Your Laststream beta access key');
    await ask('ana@example.org', { lang: 'pt-BR' });
    expect(sent[1]?.subject).toBe('Your Laststream beta access key');
  });

  it('stock épuisé : 410, et le compteur reste à zéro', async () => {
    for (const name of ['a', 'b', 'c']) expect((await ask(`${name}@exemple.fr`)).status).toBe(200);
    const late = await ask('d@exemple.fr');
    expect(late.status).toBe(410);
    expect(late.body.error).toBe('beta_sold_out');
    expect(sent).toHaveLength(3);
    expect(await status()).toMatchObject({ open: true, remaining: 0 });
  });

  it('demandes simultanées : jamais plus de clés que le stock', async () => {
    const replies = await Promise.all(Array.from({ length: 8 }, (_, i) => ask(`p${i}@exemple.fr`)));
    expect(replies.filter((r) => r.status === 200)).toHaveLength(3);
    expect(replies.filter((r) => r.status === 410)).toHaveLength(5);
    expect(sent).toHaveLength(3);
  });

  it('clé non utilisée après 1 an : elle retourne dans le stock et ne sert plus', async () => {
    await ask('camille@exemple.fr');
    const key = keyOf(sent[0]);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 366 * 86400_000 });
    expect((await status()).remaining).toBe(3);
    const reg = await request<{ error: string }>(app, 'POST', '/user/register', { body: { username: 'camille', password: PASSWORD, invite: key } });
    expect(reg.status).toBe(410);
    // La même adresse peut en redemander une : nouvelle clé, nouvel e-mail.
    expect((await ask('camille@exemple.fr')).body).toEqual({ sent: true, remaining: 2 });
    expect(keyOf(sent[1])).not.toBe(key);
  });

  it('renvoi de la même clé après dix minutes', async () => {
    await ask('camille@exemple.fr');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
    await ask('camille@exemple.fr');
    expect(sent).toHaveLength(2);
    expect(keyOf(sent[1])).toBe(keyOf(sent[0]));
    expect((await status()).remaining).toBe(2);
  });

  it('e-mail en panne : 502, la clé reste réservée et repart à la demande suivante', async () => {
    mailFails = true;
    expect((await ask('camille@exemple.fr')).status).toBe(502);
    mailFails = false;
    expect((await ask('camille@exemple.fr')).body).toEqual({ sent: true, remaining: 2 });
    expect(sent).toHaveLength(1);
  });

  it('adresse refusée, corps invalide, champ piège rempli', async () => {
    expect((await ask('pas-une-adresse')).body.error).toBe('invalid_email');
    expect((await ask('x@mailinator.com')).status).toBe(400);
    expect((await request(app, 'POST', '/user/beta/keys', { raw: '[]' })).status).toBe(400);
    const bot = await ask('robot@exemple.fr', { website: 'https://spam.example' });
    expect(bot.body).toEqual({ sent: true, remaining: 3 });
    expect(sent).toHaveLength(0);
  });
});

describe('inscription avec une clé', () => {
  it('la clé crée le compte une seule fois, même saisie en minuscules et même invitations fermées', async () => {
    expect((await admin<{ invitesOpen: boolean }>('PUT', { invitesOpen: false })).body.invitesOpen).toBe(false);
    await ask('camille@exemple.fr');
    const key = keyOf(sent[0]) ?? '';
    const check = await request<{ valid: boolean }>(app, 'GET', `/user/invites/check?code=${key.toLowerCase()}`);
    expect(check.body.valid).toBe(true);
    const reg = await request(app, 'POST', '/user/register', { body: { username: 'camille', password: PASSWORD, invite: key.toLowerCase() } });
    expect(reg.status).toBe(201);
    await loginAs(app, 'camille');

    expect((await request(app, 'POST', '/user/register', { body: { username: 'autre', password: PASSWORD, invite: key } })).status).toBe(403);
    // La clé utilisée reste comptée, et son adresse ne peut pas en obtenir une autre.
    expect((await status()).remaining).toBe(2);
    const again = await ask('camille@exemple.fr');
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('beta_key_used');
    // Sans clé, l'inscription reste fermée.
    expect((await request(app, 'POST', '/user/register', { body: { username: 'sansclef', password: PASSWORD } })).status).toBe(403);
  });
});

describe('captcha Turnstile', () => {
  it('actif quand le secret est posé : jeton exigé et vérifié, clé de site publiée', async () => {
    vi.stubEnv('TURNSTILE_SITE_KEY', '0x4AAAAAAA-site');
    vi.stubEnv('TURNSTILE_SECRET_KEY', '0x4AAAAAAA-secret');
    expect((await status()).siteKey).toBe('0x4AAAAAAA-site');
    expect((await ask('camille@exemple.fr')).body.error).toBe('captcha_failed');
    expect((await ask('camille@exemple.fr', { token: 'mauvais' })).status).toBe(403);
    expect(sent).toHaveLength(0);
    expect((await ask('camille@exemple.fr', { token: 'jeton-valide' })).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(captchaCalls.at(-1)?.get('secret')).toBe('0x4AAAAAAA-secret');
  });
});

describe('réglage du stock', () => {
  it('l administration règle le stock ; à zéro ou sans service d e-mail, la page est fermée', async () => {
    const before = await admin<{ betaKeyStock: number }>('GET');
    expect(before.body.betaKeyStock).toBe(3);
    await ask('a@exemple.fr');
    const put = await admin<{ betaKeyStock: number }>('PUT', { betaKeyStock: 100 });
    expect(put.body.betaKeyStock).toBe(100);
    expect(await status()).toMatchObject({ open: true, total: 100, remaining: 99 });

    await admin('PUT', { betaKeyStock: 0 });
    expect(await status()).toMatchObject({ open: false, total: 0, remaining: 0 });
    expect((await ask('b@exemple.fr')).status).toBe(404);

    await app.close();
    await start(false);
    expect(await status()).toMatchObject({ open: false, remaining: 0 });
    expect((await ask('b@exemple.fr')).status).toBe(404);
  });

  it('serveur auto-hébergé (rien de réglé) : fermé', async () => {
    vi.stubEnv('LASTADDON_BETA_KEYS', '');
    expect((await status()).open).toBe(false);
  });
});
