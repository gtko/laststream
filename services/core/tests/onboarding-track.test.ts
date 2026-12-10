/* eslint-disable @typescript-eslint/no-explicit-any -- corps JSON de tests */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetFlagsForTests } from '../src/flags/flags.js';
import { afterOnboardingResponse } from '../src/user/onboarding/routes.js';
import { captureOnboarding, onboardingDistinctId } from '../src/user/onboarding/track.js';
import { startApp, type RunningApp } from './lt-harness.js';
import { bootstrapOwner } from './social-harness.js';
import { createProfileVia, loginAs, request } from './user-harness.js';

/** Parcours d'accueil : événements relayés à PostHog au nom d'un identifiant pseudonyme du compte. */

const KEY = 'phc_CdUtwtpNQWprmURfmQJRsJRMyeUiqTyUyfaWsRFX7v5a';

interface Sent {
  event: string;
  distinct_id: string;
  properties: Record<string, unknown>;
}

let sent: Sent[];
let app: RunningApp | undefined;

const realFetch = globalThis.fetch;

/** Faux PostHog : flags vides, événements notés ; les autres requêtes (l'app de test elle-même) passent. */
function fakePosthog() {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (!href.startsWith('https://eu.i.posthog.com/')) return realFetch(url, init);
    if (href.includes('/i/v0/e/')) sent.push(JSON.parse(String(init?.body)) as Sent);
    return new Response(JSON.stringify(href.includes('/flags') ? { flags: {} } : { status: 'Ok' }), { status: 200 });
  });
}

/** Les envois partent après la réponse : on attend qu'ils soient tous arrivés. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const names = () => sent.map((s) => s.event);

beforeEach(() => {
  sent = [];
  resetFlagsForTests();
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetFlagsForTests();
});

describe('identifiant du compte', () => {
  it('stable, pseudonyme, propre à la clé serveur', () => {
    const a = onboardingDistinctId('compte-1', 'cle');
    expect(a).toMatch(/^acct_[0-9a-f]{32}$/);
    expect(onboardingDistinctId('compte-1', 'cle')).toBe(a);
    expect(onboardingDistinctId('compte-2', 'cle')).not.toBe(a);
    expect(onboardingDistinctId('compte-1', 'autre')).not.toBe(a);
    expect(a).not.toContain('compte-1');
  });
});

describe('envoi à PostHog', () => {
  it('sans clé PostHog : rien ne part', async () => {
    const fetchFn = vi.fn();
    expect(await captureOnboarding({ accountId: 'a', secret: 's', event: 'connecte' }, fetchFn)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('événement préfixé, sans profil de personne, à l’heure donnée', async () => {
    vi.stubEnv('POSTHOG_KEY', KEY);
    const fetchFn = vi.fn(async () => new Response('{}', { status: 200 }));
    const ok = await captureOnboarding({ accountId: 'a', secret: 's', event: 'film_lance', props: { etape: 'film' }, now: 0 }, fetchFn);
    expect(ok).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://eu.i.posthog.com/i/v0/e/');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ api_key: KEY, event: 'onboarding_film_lance', distinct_id: onboardingDistinctId('a', 's'), timestamp: '1970-01-01T00:00:00.000Z' });
    expect(body.properties).toEqual({ etape: 'film', $process_person_profile: false, $lib: 'laststream-server' });
  });

  it('PostHog en panne : faux, sans lever', async () => {
    vi.stubEnv('POSTHOG_KEY', KEY);
    expect(await captureOnboarding({ accountId: 'a', secret: 's', event: 'connecte' }, vi.fn(async () => { throw new Error('réseau'); }))).toBe(false);
    expect(await captureOnboarding({ accountId: 'a', secret: 's', event: 'connecte' }, vi.fn(async () => new Response('', { status: 500 })))).toBe(false);
  });
});

describe('événements constatés par le serveur et signalés par l’app', () => {
  it('inscription, connexion, premier profil, membre ajouté, puis gestes de l’app', async () => {
    vi.stubEnv('POSTHOG_KEY', KEY);
    vi.stubGlobal('fetch', fakePosthog());
    app = await startApp({});
    const owner = await bootstrapOwner(app);
    await createProfileVia(app, owner.token, { name: 'Léa', isKid: true });
    await settle();
    expect(names()).toEqual(['onboarding_compte_cree', 'onboarding_connecte', 'onboarding_profil_cree', 'onboarding_membre_ajoute']);
    const ids = new Set(sent.map((s) => s.distinct_id));
    expect(ids.size).toBe(1);
    expect(sent[3]!.properties).toMatchObject({ profils: 2, enfant: true });

    const res = await request(app, 'POST', '/user/onboarding/event', { token: owner.token, body: { event: 'film_lance', etape: 'film', plateforme: 'web', version: '1.0.208' } });
    expect(res.status).toBe(204);
    await settle();
    expect(sent.at(-1)).toMatchObject({ event: 'onboarding_film_lance', properties: { etape: 'film', plateforme: 'web', version: '1.0.208', role: 'titulaire' } });
    expect(ids.has(sent.at(-1)!.distinct_id)).toBe(true);

    // Tableau des fonctions : badge obtenu, avec l'identifiant de la fonction.
    const badge = await request(app, 'POST', '/user/onboarding/event', { token: owner.token, body: { event: 'fonction_debloquee', fonction: 'qui-ecran', plateforme: 'windows' } });
    expect(badge.status).toBe(204);
    await settle();
    expect(sent.at(-1)).toMatchObject({ event: 'onboarding_fonction_debloquee', properties: { fonction: 'qui-ecran', plateforme: 'windows', role: 'titulaire' } });

    // Widget « À découvrir » de l'accueil : fonction proposée touchée.
    const widget = await request(app, 'POST', '/user/onboarding/event', { token: owner.token, body: { event: 'fonction_widget_essayee', fonction: 'karaoke', plateforme: 'web' } });
    expect(widget.status).toBe(204);
    await settle();
    expect(sent.at(-1)).toMatchObject({ event: 'onboarding_fonction_widget_essayee', properties: { fonction: 'karaoke' } });
  });

  it('refuse un événement inconnu, un texte libre ou une session absente', async () => {
    vi.stubEnv('POSTHOG_KEY', KEY);
    vi.stubGlobal('fetch', fakePosthog());
    app = await startApp({});
    const owner = await bootstrapOwner(app);
    const post = (body: unknown) => request(app!, 'POST', '/user/onboarding/event', { token: owner.token, body });
    expect((await post({ event: 'boom' })).status).toBe(400);
    expect((await post({ event: 'film_lance', titre: 'Mon film' })).status).toBe(400);
    expect((await post({ event: 'film_lance', version: 'abc' })).status).toBe(400);
    expect((await post({ event: 'fonction_debloquee', fonction: 'Mon film préféré' })).status).toBe(400);
    expect((await request(app, 'POST', '/user/onboarding/event', { body: { event: 'film_lance' } })).status).toBe(401);
    expect(await loginAs(app, 'alice')).toBeTruthy();
  });
});

describe('afterOnboardingResponse', () => {
  it('confie la tâche à waitUntil sous Workers, sans jamais lever', async () => {
    const waited: Promise<unknown>[] = [];
    const ctx = { executionCtx: { waitUntil: (p: Promise<unknown>) => waited.push(p) } } as any;
    afterOnboardingResponse(ctx, Promise.reject(new Error('réseau')));
    expect(waited).toHaveLength(1);
    await expect(waited[0]).resolves.toBeUndefined();
  });

  it('détache la tâche quand il n’y a pas de contexte Workers (Node)', () => {
    const ctx = {
      get executionCtx(): never {
        throw new Error('pas de contexte');
      },
    } as any;
    expect(() => afterOnboardingResponse(ctx, Promise.reject(new Error('x')))).not.toThrow();
  });
});
