import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flags, isBeta, isOpenSignup, loadFlags, onFlags, resetFlagsForTests, showPrices } from '../src/data/flags';
import { saveSettings } from '../src/data/config';
import { routeUrl, scrubProperties } from '../src/observability/posthog';

const KEY = 'phc_CdUtwtpNQWprmURfmQJRsJRMyeUiqTyUyfaWsRFX7v5a';
const json = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  localStorage.clear();
  resetFlagsForTests();
  saveSettings({ base: 'https://app.example' });
});
afterEach(() => resetFlagsForTests());

describe('flags (GET /flags)', () => {
  it('lit les flags et la clé PostHog, prévient les écouteurs, garde la réponse sur l appareil', async () => {
    const seen: unknown[] = [];
    onFlags((f) => seen.push(f));
    const f = json({ beta: true, tarifs: true, inscriptionLibre: false, posthog: { key: KEY, host: 'https://eu.i.posthog.com' } });
    await loadFlags(f);
    expect(f).toHaveBeenCalledWith('https://app.example/flags', expect.objectContaining({ credentials: 'omit' }));
    expect(isBeta()).toBe(true);
    expect(isOpenSignup()).toBe(false);
    expect(showPrices()).toBe(false); // bêta : jamais de prix
    expect(flags().posthog).toEqual({ key: KEY, host: 'https://eu.i.posthog.com' });
    expect(seen).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('laststream.flags') ?? '{}').beta).toBe(true);
  });

  it('prix visibles : tarifs actif hors bêta', async () => {
    await loadFlags(json({ beta: false, tarifs: true }));
    expect(showPrices()).toBe(true);
  });

  it('serveur sans flags (404) : tout coupé ; hors ligne : dernière valeur gardée', async () => {
    await loadFlags(json({ beta: true }));
    await loadFlags(vi.fn(async () => { throw new Error('hors ligne'); }));
    expect(isBeta()).toBe(true);
    await loadFlags(json({ error: 'not_found' }, 404));
    expect(isBeta()).toBe(false);
  });

  it('clé ou hôte PostHog douteux : ignorés', async () => {
    await loadFlags(json({ posthog: { key: 'x', host: 'https://eu.i.posthog.com' } }));
    expect(flags().posthog).toBeNull();
    await loadFlags(json({ posthog: { key: KEY, host: 'javascript:alert(1)' } }));
    expect(flags().posthog).toBeNull();
  });
});

describe('mesure d audience : adresses réduites à la route', () => {
  it('routeUrl garde l origine et le premier segment de la route', () => {
    expect(routeUrl('https://app.laststream.app/?invite=abc#/join/CODE123')).toBe('https://app.laststream.app/#/join');
    expect(routeUrl('https://app.laststream.app/#/title/movie/603?t=1')).toBe('https://app.laststream.app/#/title');
    expect(routeUrl('http://tauri.localhost/')).toBe('http://tauri.localhost/');
  });

  it('scrubProperties retire adresses complètes, référent et propriétés de personne', () => {
    const out = scrubProperties({
      $current_url: 'https://app.laststream.app/?token=x#/settings/compte',
      $referrer: 'https://exemple.fr/page?q=1',
      $pathname: '/secret',
      $set: { email: 'a@b.c' },
      environnement: 'web',
    });
    expect(out).toEqual({ $current_url: 'https://app.laststream.app/#/settings', $referrer: '$direct', $pathname: '/', environnement: 'web' });
  });
});
