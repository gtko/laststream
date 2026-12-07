/* eslint-disable @typescript-eslint/no-explicit-any -- corps JSON de tests */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessReason, EMPTY_BILLING } from '../src/billing/access.js';
import { currentFlags, ensureFlags, fetchFlags, posthogSettings, publicFlags, resetFlagsForTests } from '../src/flags/flags.js';
import { startApp, type RunningApp } from './lt-harness.js';
import { bootstrapOwner } from './social-harness.js';
import { PASSWORD, request } from './user-harness.js';

/** Flags PostHog (bêta, tarifs) : lecture, cache, repli, et effet de « beta » sur l'inscription et l'accès. */

const KEY = 'phc_CdUtwtpNQWprmURfmQJRsJRMyeUiqTyUyfaWsRFX7v5a';
const SETTINGS = { key: KEY, host: 'https://eu.i.posthog.com' };
const OFF = { beta: false, tarifs: false, inscriptionLibre: false, chaines: false };

const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

beforeEach(() => resetFlagsForTests());
afterEach(() => {
  vi.unstubAllEnvs();
  resetFlagsForTests();
});

describe('réglages PostHog', () => {
  it('clé phc_ exigée, hôte https, EU par défaut', () => {
    expect(posthogSettings()).toBeUndefined();
    vi.stubEnv('POSTHOG_KEY', 'pas-une-cle');
    expect(posthogSettings()).toBeUndefined();
    vi.stubEnv('POSTHOG_KEY', KEY);
    expect(posthogSettings()).toEqual(SETTINGS);
    vi.stubEnv('POSTHOG_HOST', 'http://posthog.local');
    expect(posthogSettings()).toBeUndefined();
  });
});

describe('fetchFlags', () => {
  it('lit le format v2 et envoie la clé avec l identifiant du serveur', async () => {
    const f = reply({ flags: { beta: { key: 'beta', enabled: true }, tarifs: { key: 'tarifs', enabled: false }, 'inscription-libre': { enabled: true } } });
    expect(await fetchFlags(SETTINGS, OFF, f)).toEqual({ beta: true, tarifs: false, inscriptionLibre: true, chaines: false });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://eu.i.posthog.com/flags/?v=2');
    expect(JSON.parse(String(init.body))).toEqual({ api_key: KEY, distinct_id: 'laststream-server' });
  });

  it('lit l ancien format (featureFlags), variante = actif', async () => {
    expect(await fetchFlags(SETTINGS, OFF, reply({ featureFlags: { beta: 'ouverte', tarifs: true } }))).toEqual({ beta: true, tarifs: true, inscriptionLibre: false, chaines: false });
  });

  it('flag absent : coupé, sauf erreur de calcul chez PostHog (valeur précédente gardée)', async () => {
    const on = { beta: true, tarifs: true, inscriptionLibre: true, chaines: true };
    expect(await fetchFlags(SETTINGS, on, reply({ flags: {} }))).toEqual(OFF);
    expect(await fetchFlags(SETTINGS, on, reply({ flags: {}, errorsWhileComputingFlags: true }))).toEqual(on);
  });

  it('erreur HTTP : lève', async () => {
    await expect(fetchFlags(SETTINGS, OFF, reply({}, 500))).rejects.toThrow();
  });
});

describe('ensureFlags : cache et repli', () => {
  it('sans clé : variables de repli, aucun appel', async () => {
    const f = reply({});
    vi.stubEnv('LASTADDON_BETA', '1');
    expect(await ensureFlags(f)).toEqual({ ...OFF, beta: true });
    expect(f).not.toHaveBeenCalled();
  });

  it('une lecture par minute ; renouvellement en arrière-plan ; PostHog en panne : dernière valeur gardée', async () => {
    vi.stubEnv('POSTHOG_KEY', KEY);
    let now = 1_000_000;
    const clock = () => now;
    const on = reply({ flags: { beta: { enabled: true } } });
    expect(await ensureFlags(on, clock)).toEqual({ ...OFF, beta: true });
    expect(await ensureFlags(on, clock)).toEqual({ ...OFF, beta: true });
    expect(on).toHaveBeenCalledTimes(1);

    now += 61_000;
    const down = vi.fn(async () => { throw new Error('réseau'); });
    // Lecture périmée : la valeur en cache répond tout de suite, le renouvellement part en arrière-plan et échoue.
    expect(await ensureFlags(down, clock)).toEqual({ ...OFF, beta: true });
    await vi.waitFor(() => expect(down).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(currentFlags()).toEqual({ ...OFF, beta: true });
  });

  it('PostHog en panne dès la première lecture : repli', async () => {
    vi.stubEnv('POSTHOG_KEY', KEY);
    expect(await ensureFlags(vi.fn(async () => { throw new Error('réseau'); }))).toEqual(OFF);
  });

  it('réponse publique : flags et clé de l app', () => {
    vi.stubEnv('POSTHOG_KEY', KEY);
    expect(publicFlags()).toEqual({ ...OFF, posthog: SETTINGS });
  });
});

describe('beta : accès sans abonnement', () => {
  const config = { secretKey: 'sk', priceId: 'p', webhookSecret: undefined, referralCouponId: undefined, freeUntil: undefined, referralRewardMonths: 6, automaticTax: false, publicUrl: undefined, trialPriceId: undefined, trialDays: 2, portalConfigurationId: undefined };
  const now = Date.parse('2027-01-01T00:00:00Z');

  it('compte sans abonnement : beta ; abonné et propriétaire gardent leur raison', () => {
    vi.stubEnv('LASTADDON_BETA', '1');
    expect(accessReason(config, false, EMPTY_BILLING, now)).toBe('beta');
    expect(accessReason(config, true, EMPTY_BILLING, now)).toBe('owner');
    expect(accessReason(config, false, { ...EMPTY_BILLING, status: 'active', paidUntil: '2027-06-01T00:00:00.000Z' }, now)).toBe('paid');
    expect(accessReason(undefined, false, EMPTY_BILLING, now)).toBe('disabled');
  });
});

describe('inscription-libre : inscription sans billet (HTTP)', () => {
  let app: RunningApp | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('bêta seule : billet toujours exigé ; inscription-libre : inscription ouverte, signup-info et /flags le disent', async () => {
    app = await startApp({});
    await bootstrapOwner(app);
    const refused = await request<any>(app, 'POST', '/user/register', { body: { username: 'camille', password: PASSWORD } });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('signup_disabled');
    vi.stubEnv('LASTADDON_BETA', '1');
    expect((await request<any>(app, 'POST', '/user/register', { body: { username: 'camille', password: PASSWORD } })).status).toBe(403);

    vi.stubEnv('LASTADDON_OPEN_SIGNUP', '1');
    expect((await request<any>(app, 'GET', '/user/signup-info')).body.inviteOnly).toBe(false);
    const flags = await request<any>(app, 'GET', '/flags');
    expect(flags.status).toBe(200);
    expect(flags.headers.get('access-control-allow-origin')).toBe('*');
    expect(flags.body).toEqual({ beta: true, tarifs: false, inscriptionLibre: true, chaines: false, posthog: null });
    const created = await request<any>(app, 'POST', '/user/register', { body: { username: 'camille', password: PASSWORD } });
    expect(created.status).toBe(201);
    expect(created.body.account.username).toBe('camille');
  });
});
