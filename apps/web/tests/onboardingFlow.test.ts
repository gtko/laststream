// Parcours d'accueil « Premiers pas » côté app : état retenu, envois au serveur (relais PostHog), carte de l'accueil,
// fenêtre du guide (vidéos, étapes, « Plus tard »), « Montre-moi où » et suivi des étapes (source, premier film).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; body: any }> = [];
let failCall = false;
vi.mock('../src/data/userApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/userApi')>()),
  call: (p: string, o: { body?: unknown } = {}) => {
    if (p === '/onboarding/event') calls.push({ path: p, body: o.body });
    return failCall ? Promise.reject(new Error('réseau')) : Promise.resolve(undefined);
  },
}));
let decoded: Record<string, unknown> | null = { sources: [] };
vi.mock('../src/data/configApi', async (orig) => ({
  ...(await orig<typeof import('../src/data/configApi')>()),
  decodeConfig: vi.fn(async () => decoded),
}));
const picker = vi.fn(() => {
  const b = document.createElement('button');
  b.setAttribute('data-pf-add', '');
  document.body.appendChild(b);
});
vi.mock('../src/ui/auth-ui.js', () => ({ openPicker: picker }));

let ob: typeof import('../src/data/onboarding');
let ui: typeof import('../src/ui/onboarding');
let spot: typeof import('../src/ui/onboardingSpot');
let track: typeof import('../src/ui/onboardingTrack');
let steps: typeof import('../src/ui/onboardingSteps');
let auth: typeof import('../src/data/auth')['auth'];
let cfg: typeof import('../src/data/config');
let us: typeof import('../src/data/userStore');
let ms: typeof import('../src/mediaServers/store');
let events: typeof import('../src/data/events');

const today = new Date().toISOString();
const flush = () => new Promise((r) => setTimeout(r, 0));

function signIn(profiles = 1, extra: Record<string, unknown> = {}) {
  auth.status = 'ready';
  auth.accountId = 'acc1';
  auth.username = 'alex';
  auth.profiles = Array.from({ length: profiles }, (_, i) => ({ id: 'p' + i, name: 'P' + i, isMainProfile: i === 0, createdAt: today }));
  auth.profile = { ...auth.profiles[0]!, ...extra };
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  Element.prototype.scrollIntoView = () => undefined;
  // jsdom ne calcule aucune mise en page : chaque élément a une taille.
  Element.prototype.getBoundingClientRect = function () { return { x: 10, y: 600, left: 10, top: 600, width: 120, height: 40, right: 130, bottom: 640, toJSON: () => ({}) } as DOMRect; };
  ({ auth } = await import('../src/data/auth'));
  cfg = await import('../src/data/config');
  us = await import('../src/data/userStore');
  ms = await import('../src/mediaServers/store');
  events = await import('../src/data/events');
  ob = await import('../src/data/onboarding');
  ui = await import('../src/ui/onboarding');
  spot = await import('../src/ui/onboardingSpot');
  track = await import('../src/ui/onboardingTrack');
  steps = await import('../src/ui/onboardingSteps');
});

beforeEach(() => {
  calls.length = 0;
  failCall = false;
  decoded = { sources: [] };
  localStorage.clear();
  ob.resetOnboardingSession();
  track.resetOnboardingTrack();
  us.setUserStore(new us.LocalUserStore());
  ms.setMediaStorage({ getItem: () => null, setItem: () => undefined });
  ob.setOnboardingHooks({ tv: () => false, mediaServers: () => 0 });
  signIn();
  document.getElementById('onb-slot')?.remove();
  if (!document.getElementById('cont-slot')) {
    const c = document.createElement('div');
    c.id = 'cont-slot';
    document.body.appendChild(c);
  }
});
afterEach(() => {
  spot.closeSpot();
  auth.status = 'local';
  auth.profile = null;
  auth.profiles = [];
});

describe('état et envois', () => {
  it('compte connecté, profil principal adulte seulement', () => {
    expect(ob.onboardingEligible()).toBe(true);
    auth.profile = { ...auth.profile!, isKid: true, kidMaxAge: 12 };
    expect(ob.onboardingEligible()).toBe(false);
    signIn(2);
    auth.profile = auth.profiles[1]!;
    expect(ob.onboardingEligible()).toBe(false);
    auth.status = 'local';
    expect(ob.onboardingEligible()).toBe(false);
  });

  it('une étape part une fois par compte, un geste une fois par session, avec plateforme et étape', async () => {
    expect(await ob.trackOnboarding('film_lance', { etape: 'film' })).toBe(true);
    expect(await ob.trackOnboarding('film_lance', { etape: 'film' })).toBe(false);
    expect(await ob.trackOnboarding('etape_ouverte', { etape: 'sources' })).toBe(true);
    expect(await ob.trackOnboarding('etape_ouverte', { etape: 'sources' })).toBe(false);
    expect(await ob.trackOnboarding('etape_ouverte', { etape: 'membres' })).toBe(true);
    expect(calls.map((c) => c.path)).toEqual(['/onboarding/event', '/onboarding/event', '/onboarding/event']);
    expect(calls[0]!.body).toMatchObject({ event: 'film_lance', etape: 'film', plateforme: 'web' });
    expect(ob.readSaved().sent).toEqual(['film_lance:film']);
    ob.setOnboardingHooks({ tv: () => true, mediaServers: () => 0 });
    await ob.trackOnboarding('guide_ouvert');
    expect(calls.at(-1)!.body.plateforme).toBe('tv');
  });

  it('serveur injoignable : faux, sans lever ; hors compte : rien ne part', async () => {
    failCall = true;
    expect(await ob.trackOnboarding('guide_ouvert')).toBe(false);
    auth.status = 'local';
    expect(await ob.trackOnboarding('guide_ferme')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('faits : profils, médiathèques, extensions activées de la configuration, lecture', async () => {
    signIn(2);
    ob.setOnboardingHooks({ tv: () => false, mediaServers: () => 1 });
    expect(ob.currentFacts()).toEqual({ profiles: 2, sources: 1, played: false });
    cfg.saveSettings({ base: 'http://localhost:7000', config: 'CFG1' });
    decoded = { sources: [{ type: 'upstream', url: 'https://a/manifest.json' }, { type: 'upstream', url: '' }, { type: 'upstream', url: 'https://b', enabled: false }] };
    expect(await ob.refreshAddonCount()).toBe(1);
    expect(await ob.refreshAddonCount()).toBe(1);
    expect(ob.knownAddonCount()).toBe(1);
    us.userStore.setProgress({ key: 'movie:1', type: 'movie', id: 1, title: 'Film', poster: '', position: 30, duration: 600 });
    expect(ob.currentFacts()).toEqual({ profiles: 2, sources: 2, played: true });
    cfg.saveSettings({ config: '' });
    expect(await ob.refreshAddonCount()).toBe(0);
  });

  it('date du compte : celle du plus ancien profil ; vue de l’accueil', () => {
    auth.profiles = [{ id: 'a', name: 'A', createdAt: '2026-12-09T00:00:00Z' }, { id: 'b', name: 'B', createdAt: '2026-12-01T00:00:00Z' }, { id: 'c', name: 'C' }];
    expect(ob.accountCreatedAt()).toBe('2026-12-01T00:00:00Z');
    signIn();
    expect(ob.onboardingState(Date.now()).view).toBe('steps');
    auth.status = 'local';
    expect(ob.onboardingState(Date.now()).view).toBe('none');
  });

  it('stockage plein : l’état revient aux valeurs par défaut, sans planter', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('plein'); });
    ob.writeSaved({ ...ob.readSaved(), dismissed: true });
    spy.mockRestore();
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('refusé'); });
    expect(ob.readSaved().dismissed).toBe(false);
    get.mockRestore();
  });
});

describe('carte de l’accueil et guide', () => {
  it('première arrivée : la carte et la bienvenue s’ouvrent, avec la vidéo de l’étape', () => {
    ui.mountOnboarding();
    const card = document.querySelector('#onb-slot .onb-card')!;
    expect(card.querySelector('.onb-card-t')!.textContent).toBe('Ajoute les membres de ton foyer');
    expect(card.querySelectorAll('.onb-chip')).toHaveLength(4);
    expect(document.querySelector('[data-onb-dialog] #modal-title')!.textContent).toBe('Bienvenue sur Laststream !');
    expect(document.querySelector<HTMLVideoElement>('.onb-video')!.getAttribute('src')).toBe('/onboarding/fr/membres.mp4');
    expect(ob.readSaved().welcomed).toBe(true);
    expect(calls.map((c) => c.body.event)).toEqual(['guide_affiche', 'guide_ouvert', 'etape_ouverte']);
  });

  it('navigue entre les étapes, compte la vidéo vue, passe une étape', () => {
    ob.updateSaved((s) => ({ ...s, welcomed: true }));
    ui.mountOnboarding();
    (document.querySelector('[data-onb-open]') as HTMLElement).click();
    (document.querySelector('[data-onb-step="compte"]') as HTMLElement).click();
    expect(document.querySelector('.onb-devices')).not.toBeNull();
    expect(document.querySelector('[data-onb-skip]')).toBeNull();
    (document.querySelector('[data-onb-step="sources"]') as HTMLElement).click();
    const v = document.querySelector<HTMLVideoElement>('.onb-video')!;
    Object.defineProperty(v, 'duration', { value: 20 });
    v.currentTime = 16;
    v.dispatchEvent(new Event('timeupdate'));
    expect(calls.some((c) => c.body.event === 'video_vue' && c.body.etape === 'sources')).toBe(true);
    v.dispatchEvent(new Event('error'));
    expect(v.closest('.onb-media')!.classList.contains('is-missing')).toBe(true);
    (document.querySelector('[data-onb-skip="sources"]') as HTMLElement).click();
    expect(ob.readSaved().skipped).toEqual(['sources']);
    expect(document.querySelector('.onb-step.is-active')!.getAttribute('data-onb-step')).toBe('membres');
    expect(document.querySelector('[data-onb-step="sources"] .onb-step-s')!.textContent).toBe('Plus tard');
  });

  it('dernière étape passée : la fenêtre se ferme ; une étape faite propose la suivante', () => {
    ob.updateSaved((s) => ({ ...s, welcomed: true, skipped: ['membres', 'sources'] }));
    ui.openGuide('film');
    (document.querySelector('[data-onb-skip="film"]') as HTMLElement).click();
    expect((document.getElementById('modal') as HTMLElement).hidden).toBe(true);
    ob.updateSaved((s) => ({ ...s, skipped: [] }));
    signIn(2);
    ui.openGuide('membres');
    expect(document.querySelector('.onb-done-pill')).not.toBeNull();
    expect(document.querySelector('.onb-pane-act [data-onb-step="sources"]')).not.toBeNull();
  });

  it('« Masquer » ferme le guide pour de bon ; tout fait : la fête, une fois', () => {
    ob.updateSaved((s) => ({ ...s, welcomed: true }));
    ui.mountOnboarding();
    (document.querySelector('[data-onb-dismiss]') as HTMLElement).click();
    expect(document.getElementById('onb-slot')).toBeNull();
    expect(ob.readSaved().dismissed).toBe(true);
    ob.updateSaved((s) => ({ ...s, dismissed: false, skipped: ['membres', 'sources', 'film'] }));
    ui.mountOnboarding();
    expect(document.querySelector('.onb-card-done')).not.toBeNull();
    (document.querySelector('[data-onb-celebrated]') as HTMLElement).click();
    expect(ob.readSaved().celebrated).toBe(true);
    ui.mountOnboarding();
    expect(document.getElementById('onb-slot')).toBeNull();
  });

  it('sans emplacement sur la page : rien n’est posé', () => {
    document.getElementById('cont-slot')!.remove();
    ui.mountOnboarding();
    expect(document.getElementById('onb-slot')).toBeNull();
  });
});

describe('« Montre-moi où »', () => {
  it('membres : ouvre le choix des profils et met « Ajouter un profil » en lumière', async () => {
    expect(await ui.showMe('membres')).toBe(true);
    expect(picker).toHaveBeenCalled();
    expect(document.querySelector('.onb-spot-bubble')!.textContent).toContain('créer le profil');
    (document.querySelector('[data-pf-add]') as HTMLElement).click();
    expect(document.querySelector('.onb-spot')).toBeNull();
    document.querySelectorAll('[data-pf-add]').forEach((x) => x.remove());
  });

  it('sources : Réglages, catégorie Sources, puis « Ajouter une source »', async () => {
    const cat = document.createElement('button');
    cat.setAttribute('data-set-cat', 'sources');
    const clicked = vi.fn();
    cat.addEventListener('click', clicked);
    const add = document.createElement('button');
    add.setAttribute('data-src-add', '');
    document.body.append(cat, add);
    expect(await ui.showMe('sources')).toBe(true);
    expect(location.hash).toBe('#/settings/sources');
    expect(clicked).toHaveBeenCalled();
    (document.querySelector('[data-onb-spot-ok]') as HTMLElement).click();
    expect(document.querySelector('.onb-spot')).toBeNull();
    cat.remove();
    add.remove();
  });

  it('film : retour à l’accueil, une affiche en lumière ; compte : rien à montrer', async () => {
    location.hash = '#/settings';
    const tile = document.createElement('div');
    tile.setAttribute('data-tile', 'movie:1');
    const main = document.createElement('main');
    main.id = 'main';
    main.appendChild(tile);
    document.body.appendChild(main);
    expect(await ui.showMe('film')).toBe(true);
    expect(location.hash).toBe('#/');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.onb-spot')).toBeNull();
    expect(await ui.showMe('compte')).toBe(false);
    main.remove();
  });

  it('élément introuvable : abandon ; élément retiré : la lumière s’éteint', async () => {
    vi.useFakeTimers();
    const waiting = spot.waitForTarget(['[data-introuvable]'], 300);
    await vi.advanceTimersByTimeAsync(400);
    expect(await waiting).toBeNull();
    vi.useRealTimers();
    const el = document.createElement('button');
    document.body.appendChild(el);
    const done = vi.fn();
    spot.showSpot(el, 'Ici', done);
    el.remove();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    await new Promise((r) => setTimeout(r, 30));
    expect(done).toHaveBeenCalledWith(false);
  });

  it('bulle sous l’élément, ou au-dessus s’il est en bas de l’écran ; changement de page : fermée', () => {
    const ring = document.createElement('div');
    const bubble = document.createElement('div');
    spot.placeSpot(ring, bubble, { left: 10, top: 100, width: 50, height: 20, bottom: 120, right: 60 } as DOMRect, 800);
    expect(bubble.dataset.side).toBe('below');
    spot.placeSpot(ring, bubble, { left: 10, top: 700, width: 50, height: 20, bottom: 720, right: 60 } as DOMRect, 800);
    expect(bubble.dataset.side).toBe('above');
    expect(bubble.style.bottom).not.toBe('');
    const el = document.createElement('button');
    document.body.appendChild(el);
    spot.showSpot(el, 'Ici');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(document.querySelector('.onb-spot')).toBeNull();
    el.remove();
  });
});

describe('suivi des étapes', () => {
  it('premier film : lancé puis regardé (cinq minutes), une fois chacun', async () => {
    track.startOnboardingTrack();
    us.userStore.setProgress({ key: 'movie:1', type: 'movie', id: 1, title: 'Film', poster: '', position: 12, duration: 600 });
    await flush();
    us.userStore.setProgress({ key: 'movie:1', type: 'movie', id: 1, title: 'Film', poster: '', position: 320, duration: 600 });
    await flush();
    us.userStore.setProgress({ key: 'movie:1', type: 'movie', id: 1, title: 'Film', poster: '', position: 400, duration: 600 });
    await flush();
    expect(calls.map((c) => c.body.event)).toEqual(['film_lance', 'film_regarde']);
    track.onPlayProgress('movie:2');
    expect(calls).toHaveLength(2);
  });

  it('lecture à zéro ou titre inconnu : rien ; hors compte : rien', () => {
    track.onPlayProgress('movie:404');
    us.userStore.setProgress({ key: 'movie:3', type: 'movie', id: 3, title: 'F', poster: '', position: 0, duration: 600 });
    track.onPlayProgress('movie:3');
    auth.status = 'local';
    track.onPlayProgress('movie:3');
    expect(calls).toHaveLength(0);
  });

  it('médiathèque ajoutée, extension activée : source ajoutée ; la carte se met à jour', async () => {
    ob.updateSaved((s) => ({ ...s, welcomed: true }));
    ui.mountOnboarding();
    const servers = [{ id: 'ms1', kind: 'jellyfin', name: 'Salon', url: 'http://j', token: 't' }];
    ms.setMediaStorage({ getItem: () => JSON.stringify(servers), setItem: () => undefined });
    track.onMediaServers();
    await flush();
    expect(calls.at(-1)!.body).toMatchObject({ event: 'source_ajoutee', type: 'mediatheque' });
    cfg.saveSettings({ base: 'http://localhost:7000', config: 'CFG2' });
    decoded = { sources: [{ type: 'upstream', url: 'https://a/manifest.json' }] };
    await track.onConfigChange();
    expect(calls.filter((c) => c.body.event === 'source_ajoutee')).toHaveLength(1);
    track.onOnboardingData({ kind: 'player' });
    events.emitDataEvent({ kind: 'progress' });
    auth.status = 'local';
    await track.onConfigChange();
  });
});

describe('contenu des étapes', () => {
  it('vidéos en français pour le français, en anglais sinon', () => {
    expect(steps.videoLang('fr-CA')).toBe('fr');
    expect(steps.videoLang('de')).toBe('en');
    expect(steps.videoUrl('film', 'en')).toEqual({ src: '/onboarding/en/film.mp4', poster: '/onboarding/en/film.jpg' });
    expect(steps.stepContents().map((c) => c.id)).toEqual(['compte', 'membres', 'sources', 'film']);
  });
});
