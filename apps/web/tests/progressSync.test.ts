// Reprise synchronisée entre appareils : trames temps réel du profil (ownSync), cache de l'utilisateur mis à jour en direct,
// relecture du compte au retour dans l'app, et proposition de rejoindre la position d'un autre appareil quand le lecteur est en pause.
// Jsdom, aucun réseau réel : le compte lastAddon est simulé.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchOwnSync, onOwnSync, parseOwnSync, type OwnProgress } from '../src/data/ownSync';
import { applyOwnSync, createPuller, FOREGROUND_GAP_MS, REMOTE_PROGRESS_EVENT, startProgressSync, type ProgressSyncDeps } from '../src/data/progressSync';
import { createSocialLive, type LiveSocket } from '../src/data/socialLive';
import { ServerUserStore, shownInContinue } from '../src/data/serverUserStore';
import type { ProgressEntry } from '../src/data/userStore';

const T0 = Date.parse('2026-12-12T20:00:00Z');
const BASE = 'http://localhost:7000';
const PROFILE = { id: 'p', name: 'Greg' };
const SPARTACUS = { key: 'tv:46296', type: 'tv' as const, id: 46296, title: 'Spartacus', poster: '/s.jpg', backdrop: '/sb.jpg', season: 2, episode: 7, position: 300, duration: 3400 };
const remoteItem = (over: Partial<OwnProgress> = {}): OwnProgress => ({
  type: 'series', tmdbId: 46296, season: 2, episode: 7, positionSec: 1810, durationSec: 3400, updatedAt: new Date(T0).toISOString(), finished: false, ...over,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let SETTINGS_STORAGE_KEY: string;
let reloadSettings: () => void;
let reloadSession: () => void;
let setSession: (token: string, expiresAt: string, name: string) => void;

beforeAll(async () => {
  ({ SETTINGS_STORAGE_KEY, reloadSettings } = await import('../src/data/config'));
  ({ reloadSession, setSession } = await import('../src/data/session'));
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: BASE, config: 'x' }));
  reloadSettings();
  reloadSession();
  setSession('T'.repeat(30), new Date(T0 + 1e9).toISOString(), 'greg');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Compte simulé : continue vide, écritures acceptées ; compte les relectures de « continue ». */
function fakeAccount() {
  const acc = { continueReads: 0 };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (init?.method === 'PUT') return json({});
    if (u.pathname.endsWith('/continue')) { acc.continueReads += 1; return json({ items: [] }); }
    if (/\/(library|watchlater|follows|ratings|watched)/.test(u.pathname)) return json({ items: [] });
    return json({ error: 'not_found' }, 404);
  }));
  return acc;
}

describe('trames de synchro du profil (ownSync)', () => {
  it('lit une progression et un retrait ; écarte le reste', () => {
    expect(parseOwnSync(JSON.stringify({ t: 'progress', item: remoteItem() }))).toEqual({ t: 'progress', item: remoteItem() });
    expect(parseOwnSync({ t: 'continue_hidden', type: 'movie', tmdbId: 603 })).toEqual({ t: 'continue_hidden', type: 'movie', tmdbId: 603 });
    expect(parseOwnSync(JSON.stringify({ t: 'message', message: {} }))).toBeNull();
    expect(parseOwnSync('{"t":"progress"')).toBeNull();
    expect(parseOwnSync(null)).toBeNull();
    expect(parseOwnSync({ t: 'progress', item: { ...remoteItem(), tmdbId: 0 } })).toBeNull();
    expect(parseOwnSync({ t: 'progress', item: { ...remoteItem(), positionSec: -1 } })).toBeNull();
    expect(parseOwnSync({ t: 'progress', item: { ...remoteItem(), season: 1.5 } })).toBeNull();
    expect(parseOwnSync({ t: 'progress', item: { ...remoteItem(), updatedAt: 5 } })).toBeNull();
    expect(parseOwnSync({ t: 'continue_hidden', type: 'book', tmdbId: 3 })).toBeNull();
    expect(parseOwnSync({ t: 'progress', item: { ...remoteItem(), finished: 'oui' } })?.t).toBe('progress');
  });

  it('distribue aux abonnés ; un abonné qui lève ne casse pas les autres ; désinscription', () => {
    const seen: string[] = [];
    const off1 = onOwnSync(() => { throw new Error('x'); });
    const off2 = onOwnSync((ev) => seen.push(ev.t));
    expect(dispatchOwnSync({ t: 'continue_hidden', type: 'movie', tmdbId: 603 })).toBe(true);
    expect(dispatchOwnSync({ t: 'pong' })).toBe(false);
    off1();
    off2();
    dispatchOwnSync({ t: 'continue_hidden', type: 'movie', tmdbId: 603 });
    expect(seen).toEqual(['continue_hidden']);
  });

  it('WebSocket sociale : une trame de synchro va à ownSync, jamais au social', async () => {
    let sock!: LiveSocket;
    const onEvent = vi.fn();
    const got: string[] = [];
    const off = onOwnSync((ev) => got.push(ev.t));
    const live = createSocialLive({
      createTicket: async () => ({ wsPath: '/user/social/live?t=1' }),
      baseUrl: () => BASE,
      openSocket: () => (sock = { send: vi.fn(), close: vi.fn(), onopen: null, onmessage: null, onclose: null, onerror: null }),
      poll: async () => undefined,
      onEvent,
      onForeground: () => () => undefined,
    });
    live.start();
    await vi.waitFor(() => expect(sock).toBeDefined());
    sock.onopen?.();
    sock.onmessage?.({ data: JSON.stringify({ t: 'progress', item: remoteItem() }) });
    sock.onmessage?.({ data: JSON.stringify({ t: 'unfriend', pid: 'A' }) });
    live.stop();
    off();
    expect(got).toEqual(['progress']);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent.mock.calls[0]?.[0]).toEqual({ t: 'unfriend', pid: 'A' });
  });
});

describe('place dans « Reprendre la lecture »', () => {
  const at = (position: number, type: 'movie' | 'tv' = 'movie'): ProgressEntry => ({ ...SPARTACUS, key: type + ':1', type, position, duration: 1000, updatedAt: 1 });
  it('en cours entre 2 % et 95 %, épisode terminé gardé, film terminé ou à peine commencé retiré', () => {
    expect(shownInContinue(at(500))?.finished).toBeUndefined();
    expect(shownInContinue(at(10))).toBeNull();
    expect(shownInContinue(at(990))).toBeNull();
    expect(shownInContinue(at(990, 'tv'))?.finished).toBe(true);
    expect(shownInContinue(at(500), true)).toBeNull();
    expect(shownInContinue(at(500, 'tv'), true)?.finished).toBe(true);
    expect(shownInContinue({ ...at(0), duration: 0 })).toBeNull();
  });
});

describe('cache du compte : reprise reçue d’un autre appareil', () => {
  it('titre déjà dans la rangée : position et épisode à jour aussitôt, titre en tête', async () => {
    fakeAccount();
    const s = new ServerUserStore([PROFILE], PROFILE);
    await s.hydrate();
    s.setProgress(SPARTACUS);
    s.setProgress({ ...SPARTACUS, key: 'movie:603', type: 'movie', id: 603, title: 'Matrix', season: undefined, episode: undefined, position: 600, duration: 8000 });
    expect(s.applyRemoteProgress(remoteItem({ episode: 8, positionSec: 400 }))).toBe(true);
    const first = s.continueWatching()[0]!;
    expect(first).toMatchObject({ key: 'tv:46296', title: 'Spartacus', poster: '/s.jpg', season: 2, episode: 8, position: 400, updatedAt: T0 });
    expect(s.getProgress('tv:46296', 2, 8)?.position).toBe(400);
    expect(s.continueWatching()).toHaveLength(2);
  });

  it('écho de sa propre écriture : ignoré', async () => {
    fakeAccount();
    const s = new ServerUserStore([PROFILE], PROFILE);
    await s.hydrate();
    s.setProgress(SPARTACUS);
    expect(s.applyRemoteProgress(remoteItem({ positionSec: 300 }))).toBe(false);
  });

  it('film terminé ailleurs : il quitte la rangée', async () => {
    fakeAccount();
    const s = new ServerUserStore([PROFILE], PROFILE);
    await s.hydrate();
    s.setProgress({ ...SPARTACUS, key: 'movie:603', type: 'movie', id: 603, season: undefined, episode: undefined, position: 600, duration: 8000 });
    expect(s.applyRemoteProgress(remoteItem({ type: 'movie', tmdbId: 603, season: null, episode: null, positionSec: 7900, durationSec: 8000, finished: true }))).toBe(true);
    expect(s.continueWatching()).toEqual([]);
  });

  it('titre inconnu de cet appareil : le compte est relu (nom et affiche)', async () => {
    const acc = fakeAccount();
    const s = new ServerUserStore([PROFILE], PROFILE);
    await s.hydrate();
    const before = acc.continueReads;
    expect(s.applyRemoteProgress(remoteItem({ tmdbId: 999 }))).toBe(false);
    await vi.waitFor(() => expect(acc.continueReads).toBe(before + 1));
  });

  it('retrait sur un autre appareil : retiré ici ; déjà absent : rien', async () => {
    fakeAccount();
    const s = new ServerUserStore([PROFILE], PROFILE);
    await s.hydrate();
    s.setProgress(SPARTACUS);
    expect(s.hideRemoteContinue('tv:46296')).toBe(true);
    expect(s.continueWatching()).toEqual([]);
    expect(s.hideRemoteContinue('tv:46296')).toBe(false);
  });
});

describe('applyOwnSync', () => {
  it('progression appliquée : événement de fenêtre pour le lecteur ; écho : rien', () => {
    const heard = vi.fn();
    window.addEventListener(REMOTE_PROGRESS_EVENT, heard);
    const store = { applyRemoteProgress: vi.fn(() => true), hideRemoteContinue: vi.fn(() => true) };
    expect(applyOwnSync({ t: 'progress', item: remoteItem() }, store)).toBe(true);
    store.applyRemoteProgress.mockReturnValueOnce(false);
    expect(applyOwnSync({ t: 'progress', item: remoteItem() }, store)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(applyOwnSync({ t: 'continue_hidden', type: 'series', tmdbId: 46296 }, store)).toBe(true);
    expect(store.hideRemoteContinue).toHaveBeenCalledWith('tv:46296');
    expect(applyOwnSync({ t: 'continue_hidden', type: 'movie', tmdbId: 1 }, {})).toBe(false);
    expect(applyOwnSync({ t: 'progress', item: remoteItem() }, {})).toBe(false);
    window.removeEventListener(REMOTE_PROGRESS_EVENT, heard);
  });
});

describe('relecture du compte au retour dans l’app', () => {
  const deps = (over: Partial<ProgressSyncDeps> = {}) => {
    let now = T0;
    const d = {
      now: () => now, visible: () => true, liveOpen: () => true, serverMode: () => true,
      pull: vi.fn(async () => undefined), every: vi.fn(), ...over,
    };
    return { d, advance: (ms: number) => { now += ms; } };
  };

  it('retour : relecture, au plus une toutes les 3 s ; erreur réseau silencieuse', async () => {
    const { d, advance } = deps({ pull: vi.fn(async () => { throw new Error('offline'); }) });
    const p = createPuller(d);
    p.foreground();
    p.foreground();
    advance(FOREGROUND_GAP_MS);
    p.foreground();
    expect(d.pull).toHaveBeenCalledTimes(2);
  });

  it('repli périodique seulement sans canal temps réel ; app cachée ou hors mode serveur : rien', () => {
    const live = { open: true };
    const { d, advance } = deps({ liveOpen: () => live.open });
    const p = createPuller(d);
    p.tick();
    expect(d.pull).not.toHaveBeenCalled();
    live.open = false;
    p.tick();
    expect(d.pull).toHaveBeenCalledTimes(1);
    advance(FOREGROUND_GAP_MS);
    const hidden = createPuller({ ...d, visible: () => false });
    hidden.foreground();
    const local = createPuller({ ...d, serverMode: () => false });
    local.foreground();
    expect(d.pull).toHaveBeenCalledTimes(1);
  });

  it('startProgressSync : trames appliquées, retour (resume, focus, visibilité) relu, repli programmé, une seule fois', async () => {
    const every = vi.fn<(fn: () => void, ms: number) => void>();
    const { d, advance } = deps({ liveOpen: () => false, every });
    startProgressSync(d);
    startProgressSync(d);
    expect(every).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('resume'));
    expect(d.pull).toHaveBeenCalledTimes(1);
    advance(FOREGROUND_GAP_MS);
    window.dispatchEvent(new Event('focus'));
    advance(FOREGROUND_GAP_MS);
    document.dispatchEvent(new Event('visibilitychange'));
    advance(FOREGROUND_GAP_MS);
    every.mock.calls[0]![0]();
    expect(d.pull).toHaveBeenCalledTimes(4);
    // Trame reçue : passe par le store actif (local ici, sans applyRemoteProgress) sans erreur.
    expect(dispatchOwnSync({ t: 'progress', item: remoteItem() })).toBe(true);
  });
});
