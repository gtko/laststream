import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ipPrefix, resetGuardCaches } from '../src/beta/guard.js';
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
  ttlHours: number;
  accessMonths: number;
  siteKey: string | null;
}

let app: RunningApp;
let owner: Member;
let sent: MailMessage[];
let captchaCalls: URLSearchParams[];
let mailFails: boolean;
/** Réponses du DNS public (DNS over HTTPS) par domaine, et sorties Tor publiées. */
let dns: Record<string, { Status: number; Answer?: { type: number; data: string }[] }>;
let torExits: string[];

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

async function start(mailer = true) {
  sent = [];
  dns = {};
  torExits = [];
  resetGuardCaches();
  captchaCalls = [];
  mailFails = false;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host === 'cloudflare-dns.com') {
      const answer = dns[url.searchParams.get('name') ?? ''];
      return answer === undefined ? new Response('{}', { status: 503 }) : Response.json(answer);
    }
    if (url.host === 'check.torproject.org') return new Response(torExits.join('\n'));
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
  request<{ sent?: boolean; waitlisted?: boolean; remaining?: number; error?: string }>(app, 'POST', '/user/beta/keys', { body: { email, ...extra } });
const admin = <T>(method: string, body?: unknown) => request<T>(app, method, '/admin/settings', { token: owner.token, headers: { 'x-profile-id': owner.profile }, body });
const status = async () => (await request<Status>(app, 'GET', '/user/beta/keys')).body;
const keyOf = (m: MailMessage | undefined) => /LS(-[2-9A-Z]{4}){3}/.exec(m?.text ?? '')?.[0];

beforeEach(async () => {
  vi.stubEnv('LASTADDON_BETA_KEYS', '3');
  vi.stubEnv('LASTADDON_PUBLIC_URL', 'https://app.example');
  // Tous les tests passent par la même IP locale : les garde-fous « une clé par personne » ont leur propre bloc.
  vi.stubEnv('LASTADDON_BETA_GUARDS', 'off');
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

  it('ramène chaque adresse à sa boîte réelle : alias de domaine, règles Proton, Yahoo ; refuse jetables et relais d alias', () => {
    expect(normalizeEmail('Jean.Dupont@proton.me')?.key).toBe('jeandupont@protonmail.com');
    expect(normalizeEmail('jean_dupont@pm.me')?.key).toBe('jeandupont@protonmail.com');
    expect(normalizeEmail('lea-films@yahoo.fr')?.key).toBe('lea@yahoo.fr');
    expect(normalizeEmail('lea@me.com')?.key).toBe('lea@icloud.com');
    expect(normalizeEmail('lea.martin@outlook.fr')?.key).toBe('lea.martin@outlook.fr');
    for (const bad of ['x@duck.com', 'x@mozmail.com', 'x@abc.anonaddy.com', 'x@sub.yopmail.com', 'x@privaterelay.appleid.com', 'x@guerrillamail.info']) {
      expect(normalizeEmail(bad), bad).toBeUndefined();
    }
  });

  it('préfixe réseau : IPv4 entière, IPv6 ramenée à son /64', () => {
    expect(ipPrefix('203.0.113.7')).toBe('203.0.113.7');
    expect(ipPrefix('2001:db8:0:12:abcd::1')).toBe('2001:db8:0:12::/64');
    expect(ipPrefix('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipPrefix('pas une ip')).toBeUndefined();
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
    expect(await status()).toEqual({ open: true, total: 3, remaining: 3, ttlHours: 72, accessMonths: 12, siteKey: null });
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

  it('stock épuisé : liste d attente, aucun e-mail, et le compteur reste à zéro', async () => {
    for (const name of ['a', 'b', 'c']) expect((await ask(`${name}@exemple.fr`)).body).toMatchObject({ sent: true });
    const late = await ask('d@exemple.fr');
    expect(late.status).toBe(200);
    expect(late.body).toEqual({ sent: false, waitlisted: true, remaining: 0 });
    // Redemander ne change rien (une seule place dans la liste, y compris sous une autre écriture de la même boîte).
    expect((await ask('D+bis@exemple.fr')).body).toEqual({ sent: false, waitlisted: true, remaining: 0 });
    expect(sent).toHaveLength(3);
    expect(await status()).toMatchObject({ open: true, remaining: 0 });
  });

  it('réouverture : la liste d attente reçoit ses clés dans l ordre d arrivée, avant les nouveaux venus', async () => {
    for (const name of ['a', 'b', 'c']) await ask(`${name}@exemple.fr`);
    await ask('d@exemple.fr', { lang: 'en' });
    await ask('e@exemple.fr');
    await ask('f@exemple.fr');
    expect(sent).toHaveLength(3);

    // Deux clés de plus : d et e sont servis, f attend encore, un nouveau venu passe derrière f.
    await admin('PUT', { betaKeyStock: 5 });
    await vi.waitFor(() => expect(sent).toHaveLength(5));
    expect(sent[3]?.to).toBe('d@exemple.fr');
    expect(sent[3]?.subject).toBe('Your Laststream beta access key');
    expect(sent[4]?.to).toBe('e@exemple.fr');
    expect((await ask('g@exemple.fr')).body).toEqual({ sent: false, waitlisted: true, remaining: 0 });
    expect(await status()).toMatchObject({ total: 5, remaining: 0 });

    // La clé reçue crée bien un compte.
    const reg = await request<{ token: string }>(app, 'POST', '/user/register', { body: { username: 'dora', password: PASSWORD, invite: keyOf(sent[3]) } });
    expect(reg.status).toBe(201);

    // Une place de plus : c'est f qui la reçoit, pas g ; le compteur public reste à zéro tant que g attend.
    await admin('PUT', { betaKeyStock: 6 });
    await vi.waitFor(() => expect(sent).toHaveLength(6));
    expect(sent[5]?.to).toBe('f@exemple.fr');
    expect((await status()).remaining).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(6);
  });

  it('e-mail en panne à la réouverture : la clé repart à la lecture suivante du compteur', async () => {
    for (const name of ['a', 'b', 'c', 'd']) await ask(`${name}@exemple.fr`);
    mailFails = true;
    await admin('PUT', { betaKeyStock: 4 });
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(3);
    mailFails = false;
    await status();
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(sent[3]?.to).toBe('d@exemple.fr');
    await status();
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(4);
  });

  it('demandes simultanées : jamais plus de clés que le stock', async () => {
    const replies = await Promise.all(Array.from({ length: 8 }, (_, i) => ask(`p${i}@exemple.fr`)));
    expect(replies.filter((r) => r.body.sent === true)).toHaveLength(3);
    expect(replies.filter((r) => r.body.waitlisted === true)).toHaveLength(5);
    expect(sent).toHaveLength(3);
  });

  it('clé non activée après 72 h : elle retourne dans le stock et ne sert plus', async () => {
    await ask('camille@exemple.fr');
    const key = keyOf(sent[0]);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 71 * 3600_000 });
    expect((await status()).remaining).toBe(2);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 3600_000 });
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
    expect((await ask('x@duck.com')).status).toBe(400);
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

describe('accès donné par la clé', () => {
  it('une clé activée donne un an d accès offert', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake');
    vi.stubEnv('STRIPE_PRICE_ID', 'price_test');
    vi.stubEnv('LASTADDON_BILLING_FREE_UNTIL', '');
    await ask('camille@exemple.fr');
    expect((await request(app, 'POST', '/user/register', { body: { username: 'camille', password: PASSWORD, invite: keyOf(sent[0]) } })).status).toBe(201);
    const token = await loginAs(app, 'camille');
    const profile = (await request<{ id: string }>(app, 'POST', '/user/profiles', { token, body: { name: 'Camille' } })).body.id;
    const billing = await request<{ reason: string; compUntil: string }>(app, 'GET', '/user/billing', { token, headers: { 'x-profile-id': profile } });
    expect(billing.body.reason).toBe('comp');
    const days = (Date.parse(billing.body.compUntil) - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(364);
    expect(days).toBeLessThan(367);
  });
});

describe('une clé par personne (LAST-1745)', () => {
  const EDGE = 'secret-de-test-du-relais-0123456789';
  /** Demande vue par le relais Cloudflare : IP, opérateur et pays du client, identifiant d'appareil et empreinte. */
  const from = (email: string, net: { ip?: string; asn?: number; org?: string; country?: string } = {}, extra: Record<string, unknown> = {}) =>
    request<{ sent?: boolean; waitlisted?: boolean; error?: string }>(app, 'POST', '/user/beta/keys', {
      body: { email, ...extra },
      headers: {
        'x-laststream-edge': EDGE,
        'x-laststream-client-ip': net.ip ?? '198.51.100.1',
        'x-laststream-client-asn': String(net.asn ?? 3215),
        'x-laststream-client-asorg': encodeURIComponent(net.org ?? 'Orange'),
        'x-laststream-client-country': net.country ?? 'FR',
      },
    });

  beforeEach(() => {
    vi.stubEnv('LASTADDON_BETA_GUARDS', '');
    vi.stubEnv('LASTADDON_EDGE_SECRET', EDGE);
    vi.stubEnv('LASTADDON_BETA_KEYS', '10');
  });

  it('une seule adresse par connexion ; sa propre clé se redemande de partout', async () => {
    expect((await from('a@exemple.fr')).body.sent).toBe(true);
    const second = await from('b@exemple.fr');
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('beta_already_claimed');
    // Même /64 en IPv6 : même connexion.
    expect((await from('c@exemple.fr', { ip: '2001:db8:1:2::10' })).body.sent).toBe(true);
    expect((await from('d@exemple.fr', { ip: '2001:db8:1:2::99' })).status).toBe(409);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
    expect((await from('a@exemple.fr', { ip: '203.0.113.50' })).body.sent).toBe(true);
    expect(sent.map((m) => m.to)).toEqual(['a@exemple.fr', 'c@exemple.fr', 'a@exemple.fr']);
  });

  it('une seule adresse par appareil (cookie et localStorage de la page), même en changeant de connexion', async () => {
    const device = 'appareil-0123456789abcdef';
    expect((await from('a@exemple.fr', { ip: '198.51.100.1' }, { device })).body.sent).toBe(true);
    expect((await from('b@exemple.fr', { ip: '198.51.100.2' }, { device })).body.error).toBe('beta_already_claimed');
    expect((await from('b@exemple.fr', { ip: '198.51.100.3' }, { device: 'autre-appareil-0123456789' })).body.sent).toBe(true);
  });

  it('l administration efface une clé et ses traces : place rendue au stock, l appareil peut redemander', async () => {
    const device = 'appareil-0123456789abcdef';
    expect((await from('a@exemple.fr', { ip: '198.51.100.1' }, { device })).body.sent).toBe(true);
    expect((await from('b@exemple.fr', { ip: '198.51.100.2' }, { device })).body.error).toBe('beta_already_claimed');
    expect((await status()).remaining).toBe(9);
    const headers = { 'x-profile-id': owner.profile };
    const list = await request<{ keys: { emailKey: string; status: string; guards: number }[]; waiting: number }>(app, 'GET', '/admin/beta/keys', { token: owner.token, headers });
    expect(list.body).toMatchObject({ waiting: 0, keys: [{ emailKey: 'a@exemple.fr', status: 'active', guards: 2 }] });
    expect(JSON.stringify(list.body)).not.toMatch(/LS-/);

    const path = '/admin/beta/keys/' + encodeURIComponent('a@exemple.fr');
    expect((await request(app, 'DELETE', path, { token: owner.token, headers })).status).toBe(403);
    const elevation = (await request<{ token: string }>(app, 'POST', '/admin/elevate', { token: owner.token, headers, body: { password: PASSWORD } })).body.token;
    const del = await request(app, 'DELETE', path, { token: owner.token, headers: { ...headers, 'x-admin-elevation': elevation } });
    expect(del.status).toBe(204);
    expect((await request(app, 'DELETE', path, { token: owner.token, headers: { ...headers, 'x-admin-elevation': elevation } })).status).toBe(404);
    expect((await status()).remaining).toBe(10);
    expect((await request<{ keys: unknown[] }>(app, 'GET', '/admin/beta/keys', { token: owner.token, headers })).body.keys).toEqual([]);
    // Plus aucune trace : même appareil, même connexion, une autre adresse passe.
    expect((await from('b@exemple.fr', { ip: '198.51.100.1' }, { device })).body.sent).toBe(true);
  });

  it('empreinte du navigateur : refusée chez le même opérateur, acceptée chez un autre (téléphones identiques)', async () => {
    const fp = 'ab'.repeat(16);
    expect((await from('a@exemple.fr', { ip: '198.51.100.1' }, { fp })).body.sent).toBe(true);
    expect((await from('b@exemple.fr', { ip: '198.51.100.2' }, { fp })).body.error).toBe('beta_already_claimed');
    expect((await from('b@exemple.fr', { ip: '192.0.2.9', asn: 12322, org: 'Free SAS' }, { fp })).body.sent).toBe(true);
  });

  it('la liste d attente suit la même règle', async () => {
    vi.stubEnv('LASTADDON_BETA_KEYS', '1');
    expect((await from('a@exemple.fr', { ip: '198.51.100.1' })).body.sent).toBe(true);
    expect((await from('b@exemple.fr', { ip: '198.51.100.2' })).body.waitlisted).toBe(true);
    expect((await from('c@exemple.fr', { ip: '198.51.100.2' })).body.error).toBe('beta_already_claimed');
  });

  it('refuse VPN, hébergeurs et Tor', async () => {
    torExits = ['198.51.100.66'];
    expect((await from('a@exemple.fr', { asn: 16276, org: 'OVH SAS' })).body.error).toBe('beta_vpn');
    expect((await from('a@exemple.fr', { asn: 64500, org: 'Super VPN Ltd' })).body.error).toBe('beta_vpn');
    expect((await from('a@exemple.fr', { asn: 13335, org: 'Cloudflare' })).body.error).toBe('beta_vpn');
    expect((await from('a@exemple.fr', { country: 'T1' })).body.error).toBe('beta_tor');
    expect((await from('a@exemple.fr', { ip: '198.51.100.66' })).body.error).toBe('beta_tor');
    expect(sent).toHaveLength(0);
    expect((await from('a@exemple.fr')).body.sent).toBe(true);
  });

  it('domaine sans boîte aux lettres ou posé sur un service jetable : refusé ; DNS en panne : accepté', async () => {
    dns['inexistant-xyz.fr'] = { Status: 3 };
    dns['jetable-neuf.fr'] = { Status: 0, Answer: [{ type: 15, data: '10 mx.mailinator.com.' }] };
    dns['exemple.fr'] = { Status: 0, Answer: [{ type: 15, data: '10 mx.exemple.fr.' }] };
    expect((await from('a@inexistant-xyz.fr')).body.error).toBe('invalid_email');
    expect((await from('a@jetable-neuf.fr')).body.error).toBe('invalid_email');
    expect((await from('a@exemple.fr')).body.sent).toBe(true);
    expect((await from('b@sans-reponse.fr', { ip: '198.51.100.9' })).body.sent).toBe(true);
  });

  it('LASTADDON_BETA_GUARDS=off coupe les garde-fous', async () => {
    vi.stubEnv('LASTADDON_BETA_GUARDS', 'off');
    expect((await from('a@exemple.fr', { asn: 16276, org: 'OVH SAS' })).body.sent).toBe(true);
    expect((await from('b@exemple.fr', { asn: 16276, org: 'OVH SAS' })).body.sent).toBe(true);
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
