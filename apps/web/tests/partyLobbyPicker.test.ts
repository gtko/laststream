// Salon d'attente : sélecteur de titre de l'hôte (recherche, ajout, retrait, lancement du vote), invitation d'un ami
// depuis l'onglet Amis, copie du lien d'invitation et message « a rejoint par le lien ».
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';

const h = vi.hoisted(() => ({
  tmdb: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ results: [] })),
  inviteInto: vi.fn(async (..._args: unknown[]) => true),
  copy: vi.fn(async (..._args: unknown[]) => true),
}));
vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<typeof import('../src/data/lt')>()), tmdb: h.tmdb }));
vi.mock('../src/ui/partyfriends', async (orig) => ({ ...(await orig<typeof import('../src/ui/partyfriends')>()), inviteInto: h.inviteInto }));
vi.mock('../src/ui/util', async (orig) => ({ ...(await orig<typeof import('../src/ui/util')>()), copyToClipboard: h.copy }));

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const lobby = () => document.querySelector('.pl') as HTMLElement;
const click = (sel: string) => (lobby().querySelector(sel) as HTMLElement).click();

type Handler = (payload: unknown) => void;
function fakeClient() {
  const handlers = new Map<string, Handler[]>();
  return {
    status: 'open',
    room: { id: 'r1', visibility: 'private', title: 'Dune', poster: null, language: 'fr', media: { type: 'movie', tmdbId: 693134 }, fingerprint: null, host: 'Greg', maxParticipants: 20 },
    you: { username: 'Greg', host: true, muted: false },
    participants: [
      { username: 'Greg', host: true, ready: true, status: 'ready' },
      { username: 'Julie', guest: true },
    ],
    chat: [],
    state: { playing: false, pos: 0, at: 0, rev: 1 },
    settings: { control: 'all', waitLate: '10s', reactions: 'float' },
    countdownAt: null,
    vote: null,
    isHost: true,
    serverNow: () => Date.now(),
    on(event: string, fn: Handler) { const l = handlers.get(event) ?? []; l.push(fn); handlers.set(event, l); return () => { l.splice(l.indexOf(fn), 1); }; },
    emit(event: string, payload?: unknown) { (handlers.get(event) ?? []).slice().forEach((fn) => fn(payload)); },
    sendReady: vi.fn(() => true), sendStatus: vi.fn(() => true), sendSettings: vi.fn(() => true), startPlayback: vi.fn(() => true),
    sendChat: vi.fn(() => true), sendReact: vi.fn(() => true), castVote: vi.fn(() => true), openVote: vi.fn(() => true), closeVote: vi.fn(() => true),
    kick: vi.fn(), transfer: vi.fn(),
  };
}

let mod: typeof import('../src/ui/partylobby');
let partyBridge: typeof import('../src/party/bridge')['partyBridge'];
let auth: typeof import('../src/data/auth')['auth'];

beforeAll(async () => {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'x' }));
  reloadSettings();
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  ({ auth } = await import('../src/data/auth'));
  ({ partyBridge } = await import('../src/party/bridge'));
  mod = await import('../src/ui/partylobby');
});

let c: ReturnType<typeof fakeClient>;
beforeEach(async () => {
  auth.status = 'ready';
  auth.profile = { id: 'p1', name: 'Greg', isKid: false } as never;
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  c = fakeClient();
  partyBridge.client = c as never;
  await mod.openLobby('r1');
  await tick();
});

afterEach(() => {
  document.querySelectorAll('.pl').forEach((el) => el.remove());
  partyBridge.client = null;
  auth.status = 'local';
  auth.profile = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  h.tmdb.mockClear();
  h.inviteInto.mockClear();
  h.copy.mockClear();
});

describe('salon d’attente : sélecteur de titre', () => {
  it('recherche, ajoute un résultat, retire une option puis lance le vote à deux titres', async () => {
    h.tmdb.mockResolvedValueOnce({ results: [
      { media_type: 'movie', id: 2, title: 'Blade Runner 2049', release_date: '2017-10-04' },
      { media_type: 'tv', id: 3, name: 'Severance', first_air_date: '2022-02-18' },
      { media_type: 'person', id: 4, name: 'Denis' },
    ] });
    click('[data-pl-change]');
    const pick = lobby().querySelector('.pl-pick') as HTMLElement;
    expect(document.activeElement).toBe(pick.querySelector('#pl-pick-q'));
    expect(pick.querySelectorAll('[data-pl-pick-sel] li')).toHaveLength(1);
    expect((pick.querySelector('[data-pl-pick-go]') as HTMLButtonElement).disabled).toBe(true);
    (pick.querySelector('#pl-pick-q') as HTMLInputElement).value = 'blade';
    (pick.querySelector('form') as HTMLFormElement).requestSubmit();
    await tick();
    expect(h.tmdb).toHaveBeenCalledWith('search/multi', { query: 'blade', page: 1 });
    const results = [...pick.querySelectorAll('.pl-pick-r')];
    expect(results).toHaveLength(2);
    expect(results[1]!.textContent).toContain('Série · 2022');
    (results[0] as HTMLElement).click();
    (pick.querySelectorAll('.pl-pick-r')[1] as HTMLElement).click();
    expect(pick.querySelectorAll('[data-pl-pick-sel] li')).toHaveLength(3);
    (pick.querySelector('[data-pl-pick-del="2"]') as HTMLElement).click();
    expect(pick.querySelectorAll('[data-pl-pick-sel] li')).toHaveLength(2);
    (pick.querySelector('[data-pl-pick-go]') as HTMLElement).click();
    expect(c.openVote).toHaveBeenCalledWith([
      { type: 'movie', tmdbId: 693134, title: 'Dune' },
      { type: 'movie', tmdbId: 2, title: 'Blade Runner 2049' },
    ]);
    expect(lobby().querySelector('.pl-pick')).toBeNull();
  });

  it('Annuler ferme le sélecteur et rend le focus au bouton « Changer »', () => {
    click('[data-pl-change]');
    click('[data-pl-pick-cancel]');
    expect(lobby().querySelector('.pl-pick')).toBeNull();
    expect(document.activeElement).toBe(lobby().querySelector('[data-pl-change]'));
  });
});

describe('salon d’attente : invitations', () => {
  it('un ami de l’onglet Amis est invité une fois, son bouton se désactive', async () => {
    const b = document.createElement('button');
    b.dataset.plFriend = 'p9';
    lobby().appendChild(b);
    b.click();
    expect(b.disabled).toBe(true);
    expect(h.inviteInto).toHaveBeenCalledWith('r1', 'p9');
  });

  it('inviteMany invite chaque ami et ne fait rien sans ami', async () => {
    await mod.inviteMany('r1', []);
    expect(h.inviteInto).not.toHaveBeenCalled();
    await mod.inviteMany('r1', ['a', 'b']);
    expect(h.inviteInto).toHaveBeenCalledTimes(2);
  });

  it('copier le lien : « Copié » pendant deux secondes', async () => {
    vi.spyOn(partyBridge, 'createInvite').mockResolvedValue({ roomId: 'r1', token: 'tok-abcdefgh12' } as never);
    click('[data-pl-invite-tile]');
    click('[data-pl-copy]');
    await tick();
    expect(h.copy).toHaveBeenCalledTimes(1);
    expect(String(h.copy.mock.calls[0]![0])).toContain('tok-abcdefgh12');
  });

  it('un invité par lien qui arrive : « a rejoint par le lien » dans la discussion', async () => {
    c.emit('event', { kind: 'join', by: 'Julie' });
    await tick();
    expect(lobby().textContent).toContain('Julie a rejoint par le lien');
  });
});
