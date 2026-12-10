// Tableau des fonctions (#/fonctions) côté app : déblocage (une fois, jamais pour un enfant), relais au serveur,
// synchro avec les réglages du profil, badges constatés d'après l'état, annonce « Badge débloqué », page ouverte par le
// routeur (résumé, filtres, « Essayer »), entrée du menu du profil.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '../src/data/featuresCore';

const calls: Array<{ path: string; body: any }> = [];
let failCall = false;
vi.mock('../src/data/userApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/userApi')>()),
  call: (p: string, o: { body?: unknown } = {}) => {
    calls.push({ path: p, body: o.body });
    return failCall ? Promise.reject(new Error('réseau')) : Promise.resolve(undefined);
  },
}));

let features: typeof import('../src/data/features');
let store: typeof import('../src/data/badgesStore');
let prefsSync: typeof import('../src/data/prefsSync');
let checks: typeof import('../src/ui/featureChecks');
let track: typeof import('../src/ui/featureTrack');
let toastMod: typeof import('../src/ui/featureToast');
let home: typeof import('../src/ui/featureHome');
let page: typeof import('../src/ui/featuresPage');
let router: typeof import('../src/ui/router.js');
let topnav: typeof import('../src/ui/topnav');
let catalog: typeof import('../src/ui/featureCatalog');
let auth: typeof import('../src/data/auth')['auth'];
let us: typeof import('../src/data/userStore');
let ms: typeof import('../src/mediaServers/store');

const detail = () => document.getElementById('detail') as HTMLElement;
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setTimeout(r, 0)); };

function signIn(profiles = 1, kid = false) {
  auth.status = 'ready';
  auth.accountId = 'acc1';
  auth.username = 'alex';
  auth.profiles = Array.from({ length: profiles }, (_, i) => ({ id: 'p' + i, name: 'P' + i, isMainProfile: i === 0, createdAt: '2026-12-01T00:00:00Z' }));
  auth.profile = { ...auth.profiles[0]!, ...(kid ? { isKid: true, kidMaxAge: 12 } : {}) };
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  window.scrollTo = () => undefined;
  ({ auth } = await import('../src/data/auth'));
  us = await import('../src/data/userStore');
  ms = await import('../src/mediaServers/store');
  features = await import('../src/data/features');
  store = await import('../src/data/badgesStore');
  prefsSync = await import('../src/data/prefsSync');
  checks = await import('../src/ui/featureChecks');
  track = await import('../src/ui/featureTrack');
  toastMod = await import('../src/ui/featureToast');
  home = await import('../src/ui/featureHome');
  page = await import('../src/ui/featuresPage');
  topnav = await import('../src/ui/topnav');
  catalog = await import('../src/ui/featureCatalog');
  router = await import('../src/ui/router.js');
});

beforeEach(() => {
  calls.length = 0;
  failCall = false;
  localStorage.clear();
  us.setUserStore(new us.LocalUserStore());
  ms.setMediaStorage({ getItem: () => null, setItem: () => undefined });
  page.resetFeaturesPage();
  signIn();
});
afterEach(() => {
  vi.useRealTimers();
  auth.status = 'local';
  auth.profile = null;
  auth.profiles = [];
  document.querySelectorAll('.feat-toast').forEach((e) => e.remove());
});

describe('déblocage', () => {
  it('une fois par profil, annoncé aux abonnés et relayé au serveur', async () => {
    const seen: unknown[] = [];
    const off = features.onFeatureUnlocked((u) => seen.push(u));
    expect(features.unlockFeature('clip', { now: Date.parse('2026-12-10T10:00:00Z') })).toBe(true);
    expect(features.unlockFeature('clip')).toBe(false);
    off();
    expect(features.unlockFeature('forum', { silent: true })).toBe(true);
    expect(seen).toEqual([{ id: 'clip', silent: false }]);
    expect(store.readBadges().clip).toBe('2026-12-10');
    await settle();
    const ev = calls.filter((c) => c.path === '/onboarding/event').map((c) => c.body);
    expect(ev[0]).toMatchObject({ event: 'fonction_debloquee', fonction: 'clip', plateforme: 'web' });
  });

  it('jamais pour un profil enfant ; rien ne part sans compte ; un échec réseau est sans gravité', async () => {
    signIn(1, true);
    expect(features.unlockFeature('clip')).toBe(false);
    signIn();
    auth.status = 'local';
    expect(await features.trackFeature('fonctions_ouvert')).toBe(false);
    auth.status = 'ready';
    failCall = true;
    expect(await features.trackFeature('fonctions_ouvert')).toBe(false);
    failCall = false;
    expect(await features.trackFeature('fonction_essayee', 'forum')).toBe(true);
  });

  it('recherche par description avec des résultats : badge', async () => {
    const { describeHtml } = await import('../src/ui/searchExplore');
    expect(describeHtml([])).toContain('srch-ai');
    expect(store.readBadges()['recherche-ia']).toBeTruthy();
  });

  it('page ouverte : la visite compte pour Ce soir ?, Calendrier…', () => {
    expect(features.unlockRoute({ kind: 'calendar' })).toBe(true);
    expect(features.unlockRoute({ kind: 'stats' })).toBe(false);
    expect(features.unlockRoute(null)).toBe(false);
    expect(store.readBadges().calendrier).toBeTruthy();
  });

  it('stockage illisible ou plein : vide, sans lever', () => {
    localStorage.setItem(store.BADGES_KEY, 'pas du json');
    expect(store.readBadges()).toEqual({});
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('plein'); });
    expect(() => store.writeBadges({ clip: '2026-12-01' })).not.toThrow();
    spy.mockRestore();
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('refusé'); });
    expect(store.readBadges()).toEqual({});
    get.mockRestore();
  });
});

describe('synchro avec le profil', () => {
  it('les badges partent avec les réglages et reviennent ; sans valeur, aucun', () => {
    store.writeBadges({ clip: '2026-12-01' });
    expect(prefsSync.snapshotPrefs().badges).toEqual({ clip: '2026-12-01' });
    prefsSync.applyPrefs({ badges: { forum: '2026-11-30', inconnue: '2026-11-30' } });
    expect(store.readBadges()).toEqual({ forum: '2026-11-30' });
    prefsSync.applyPrefs({});
    expect(store.readBadges()).toEqual({});
    expect(localStorage.getItem(store.BADGES_KEY)).toBeNull();
  });
});

describe('badges constatés', () => {
  it('foyer, ambiance, liste, médiathèque, réglages… sans annonce', async () => {
    const seen: unknown[] = [];
    const off = features.onFeatureUnlocked((u) => seen.push(u));
    expect(checks.runFeatureChecks()).toEqual([]);
    signIn(2);
    localStorage.setItem('laststream.player.night', '1');
    const { setHideSpoilers } = await import('../src/data/prefs');
    setHideSpoilers(true);
    us.userStore.toggleLater({ type: 'movie', id: '603', name: 'Matrix', poster: '' } as never);
    ms.setMediaStorage({ getItem: () => JSON.stringify([{ id: 'ms-1', kind: 'jellyfin', name: 'NAS', url: 'http://nas' }]), setItem: () => undefined });
    const got = checks.runFeatureChecks();
    off();
    expect(got).toEqual(expect.arrayContaining(['famille', 'zero-spoiler', 'plus-tard']));
    expect(seen.every((u) => (u as { silent: boolean }).silent)).toBe(true);
    expect(checks.runFeatureChecks(false)).toEqual([]);
  });
});

describe('annonce « Badge débloqué »', () => {
  it('une à la fois, puis la suivante ; un clic mène au tableau', async () => {
    vi.useFakeTimers();
    toastMod.showBadgeToast('clip');
    toastMod.showBadgeToast('forum');
    const shown = () => [...document.querySelectorAll('.feat-toast')].map((e) => e.textContent);
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toContain('Badge débloqué');
    expect(shown()[0]).toContain('Clip de 15 s');
    expect((document.querySelector('.feat-toast') as HTMLAnchorElement).getAttribute('href')).toBe('#/fonctions');
    // Petit feu d'artifice (décoratif) et avancement du tableau.
    expect(document.querySelectorAll('.feat-toast .feat-fw-b')).toHaveLength(3);
    expect(document.querySelector('.feat-fw')!.getAttribute('aria-hidden')).toBe('true');
    expect(shown()[0]).toMatch(/\d+ sur \d+ · Voir mes badges/);
    await vi.advanceTimersByTimeAsync(toastMod.TOAST_MS + 450);
    expect(shown()).toEqual([expect.stringContaining('Forum')]);
    await vi.advanceTimersByTimeAsync(toastMod.TOAST_MS + 450);
    expect(shown()).toEqual([]);
  });

  it('suivi démarré : annonce au déblocage (pas pour les badges constatés), relecture aux réglages', async () => {
    vi.useFakeTimers();
    track.startFeatureTrack();
    track.startFeatureTrack();
    features.unlockFeature('forum', { silent: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(document.querySelector('.feat-toast')).toBeNull();
    features.unlockFeature('clip');
    await vi.waitFor(() => { if (!document.querySelector('.feat-toast')) throw new Error('pas encore'); });
    // Réglages : un changement relit l'état et annonce le badge.
    signIn(2);
    location.hash = '#/settings';
    document.body.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(track.SETTINGS_DEBOUNCE_MS + 10);
    await vi.waitFor(() => { if (!store.readBadges().famille) throw new Error('pas encore'); });
    location.hash = '';
    track.onSettingsInput();
    await vi.advanceTimersByTimeAsync(track.CHECK_DELAY_MS + 10);
  });
});

describe('page #/fonctions', () => {
  async function openPage() {
    detail().innerHTML = '';
    location.hash = '#/fonctions';
    router.route();
    await vi.waitFor(() => { if (!detail().querySelector('.feat-page .feat-card')) throw new Error('page pas encore affichée'); }, { timeout: 5000 });
  }

  it('résumé, groupes, jour du déblocage et « Essayer » relayé', async () => {
    store.writeBadges({ 'qui-ecran': '2026-12-01' });
    await openPage();
    // La visite de la page elle-même ne débloque rien ; le badge « Qui est à l'écran ? » est affiché avec sa date.
    expect(detail().querySelector('.feat-count')?.textContent).toMatch(/^1 \/ \d+$/);
    expect(detail().querySelector('[data-feat="qui-ecran"]')?.classList.contains('is-on')).toBe(true);
    expect(detail().querySelector('[data-feat="qui-ecran"] .feat-when')?.textContent).toContain('2026');
    expect(detail().querySelectorAll('.feat-group').length).toBe(4);
    // Forum : service en ligne seulement (absent ici).
    expect(detail().querySelector('[data-feat="forum"]')).toBeNull();
    expect(detail().querySelector('.feat-recent')?.textContent).toContain('Qui est à l’écran ?');
    await settle();
    expect(calls.some((c) => c.body?.event === 'fonctions_ouvert')).toBe(true);
    const tryBtn = detail().querySelector('[data-feat-try="scenes"]') as HTMLAnchorElement;
    tryBtn.addEventListener('click', (e) => e.preventDefault(), { once: true });
    tryBtn.click();
    await settle();
    expect(calls.some((c) => c.body?.event === 'fonction_essayee' && c.body?.fonction === 'scenes')).toBe(true);
  });

  it('filtres : débloquées, à découvrir ; mise à jour au déblocage', async () => {
    await openPage();
    (detail().querySelector('[data-feat-filter="done"]') as HTMLElement).click();
    expect(detail().querySelector('.feat-none')?.textContent).toContain('Aucun badge');
    features.unlockFeature('clip');
    expect(detail().querySelectorAll('.feat-card').length).toBe(1);
    (detail().querySelector('[data-feat-filter="todo"]') as HTMLElement).click();
    expect(detail().querySelector('[data-feat="clip"]')).toBeNull();
    expect(detail().querySelector('[data-feat-filter="todo"]')?.getAttribute('aria-pressed')).toBe('true');
    (detail().querySelector('[data-feat-filter="all"]') as HTMLElement).click();
    expect(detail().querySelector('[data-feat="clip"]')).not.toBeNull();
    page.teardownFeatures();
    features.unlockFeature('karaoke');
    expect(detail().querySelector('[data-feat="karaoke"]')?.classList.contains('is-on')).toBe(false);
  });

  it('tout débloqué : bravo ; profil enfant : pas de page', async () => {
    const { FEATURE_IDS } = await import('../src/data/featuresCore');
    store.writeBadges(Object.fromEntries(FEATURE_IDS.map((id) => [id, '2026-12-01'])));
    await openPage();
    expect(detail().querySelector('.feat-sum-t')?.textContent).toContain('Bravo');
    (detail().querySelector('[data-feat-filter="todo"]') as HTMLElement).click();
    expect(detail().querySelector('.feat-none')?.textContent).toContain('tout essayé');
    detail().innerHTML = '';
    signIn(1, true);
    page.showFeatures();
    expect(detail().querySelector('.feat-page')).toBeNull();
    page.renderFeatures();
  });

  it('menu du profil : entrée « Fonctions et badges », pas pour un enfant', () => {
    expect(topnav.topActionsHTML({})).toContain('#/fonctions');
    expect(topnav.topActionsHTML({ kid: true })).not.toContain('#/fonctions');
  });
});

describe('catalogue des textes', () => {
  it('chaque fonction a un titre, une phrase, un mode d’emploi et une icône ; liens internes seulement', async () => {
    const { FEATURE_IDS, FEATURE_GROUPS } = await import('../src/data/featuresCore');
    for (const id of FEATURE_IDS) {
      const f = catalog.featureInfo(id);
      expect(f.title && f.desc && f.how).toBeTruthy();
      expect(f.icon).toContain('<svg');
      if (f.go) expect(f.go).toMatch(/^#\//);
    }
    for (const g of FEATURE_GROUPS) expect(catalog.groupTitle(g)).toBeTruthy();
  });

  it('forum avec le service en ligne ; foyer, télécommande et synchro avec un compte', () => {
    auth.status = 'local';
    expect(catalog.featureAvailable('famille')).toBe(false);
    expect(catalog.featureAvailable('clip')).toBe(true);
    auth.status = 'ready';
    expect(catalog.featureAvailable('trakt')).toBe(true);
    expect(typeof catalog.featureAvailable('forum')).toBe('boolean');
  });
});

describe('widget « À découvrir » de l\'accueil', () => {
  const NOW = Date.parse('2026-12-10T10:00:00Z');
  const slot = () => document.getElementById('feat-home-slot');
  beforeEach(() => {
    document.getElementById('feat-home-slot')?.remove();
    document.getElementById('cont-slot')?.remove();
    const cont = document.createElement('div');
    cont.id = 'cont-slot';
    document.body.appendChild(cont);
  });

  it('trois fonctions jamais essayées sous « Reprendre », avec l\'avancement ; essai et affichage relayés', async () => {
    store.writeBadges({ clip: '2026-12-01' });
    home.mountFeatureHome(NOW);
    expect(document.getElementById('cont-slot')!.nextElementSibling).toBe(slot());
    const items = [...slot()!.querySelectorAll<HTMLAnchorElement>('[data-feat-home]')];
    expect(items).toHaveLength(home.SUGGESTED);
    expect(items.map((a) => a.dataset.featHome)).not.toContain('clip');
    expect(slot()!.textContent).toContain('badges à gagner');
    expect(slot()!.querySelector('.feat-home-n')!.textContent).toMatch(/^1 \/ \d+$/);
    items[0]!.addEventListener('click', (e) => e.preventDefault());
    items[0]!.click();
    await settle();
    const ev = calls.filter((c) => c.path === '/onboarding/event').map((c) => c.body.event);
    expect(ev).toEqual(['fonctions_widget_vu', 'fonction_widget_essayee']);
    // Un badge gagné pendant que l'accueil est affiché : le widget se redessine sans lui.
    const first = items[0]!.dataset.featHome as never;
    features.unlockFeature(first, { silent: true });
    expect([...slot()!.querySelectorAll<HTMLElement>('[data-feat-home]')].map((a) => a.dataset.featHome)).not.toContain(first);
  });

  it('plus rien à découvrir, profil enfant ou croix : pas de widget (la croix vaut une semaine)', () => {
    const all = Object.fromEntries(FEATURE_IDS.map((id) => [id, '2026-12-01']));
    store.writeBadges(all);
    home.mountFeatureHome(NOW);
    expect(slot()).toBeNull();
    expect(home.widgetHTML(all, NOW)).toBe('');
    store.writeBadges({});
    signIn(1, true);
    home.mountFeatureHome(NOW);
    expect(slot()).toBeNull();
    signIn();
    home.mountFeatureHome(NOW);
    (slot()!.querySelector('[data-feat-home-hide]') as HTMLButtonElement).click();
    expect(slot()).toBeNull();
    const day = store.readBadgesHidden();
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(home.hiddenNow(day, Date.parse(day + 'T12:00:00Z'))).toBe(true);
    expect(home.hiddenNow(day, Date.parse(day + 'T00:00:00Z') + home.HIDE_DAYS * 86_400_000)).toBe(false);
    expect(home.hiddenNow(null, NOW)).toBe(false);
    expect(home.hiddenNow('n\'importe quoi', NOW)).toBe(false);
  });

  it('sans « Reprendre » sur la page : rien ; stockage refusé : sans lever', () => {
    document.getElementById('cont-slot')!.remove();
    home.mountFeatureHome(NOW);
    expect(slot()).toBeNull();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('plein'); });
    expect(() => store.writeBadgesHidden('2026-12-10')).not.toThrow();
    set.mockRestore();
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('refusé'); });
    expect(store.readBadgesHidden()).toBeNull();
    get.mockRestore();
  });
});

