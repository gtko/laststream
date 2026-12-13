// Page Amis (#/friends) en mur de tuiles : tuiles, demandes, foyer à part, invitation (QR), ajout par Nom#TAG, clics
// (fiche de l'ami, Rejoindre, onglets de la barre). Le store, la barre latérale et les invitations sont remplacés par des faux.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const subs = new Set<(s: any) => void>();
  const st: any = {};
  return { st, subs, available: true };
});

vi.mock('../src/data/socialStore', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getState: () => h.st,
  subscribe: (fn: (s: any) => void) => { h.subs.add(fn); return () => h.subs.delete(fn); },
  refresh: vi.fn(() => Promise.resolve()),
  loadActivity: vi.fn(() => Promise.resolve([])),
  sendRequest: vi.fn(),
  accept: vi.fn(),
  decline: vi.fn(() => Promise.resolve()),
}));
vi.mock('../src/ui/socialButton', async (orig) => ({ ...(await orig<Record<string, unknown>>()), socialAvailable: () => h.available }));
vi.mock('../src/ui/socialSidebar.js', () => ({
  openFriendCard: vi.fn(), openSidebarTab: vi.fn(), watchWithFriend: vi.fn(), acceptJoin: vi.fn(() => Promise.resolve()), declineJoin: vi.fn(() => Promise.resolve()),
}));
vi.mock('../src/ui/invites.js', () => ({
  refreshInvites: vi.fn(() => Promise.resolve(null)),
  usableInvite: vi.fn(() => null),
  linkOf: (inv: { code: string }) => 'https://laststream.test/?invite=' + inv.code,
  copyInvite: vi.fn(),
}));

import * as store from '../src/data/socialStore';
import * as sidebar from '../src/ui/socialSidebar.js';
import * as invites from '../src/ui/invites.js';
import { UserApiError } from '../src/data/userApi';

let fw: typeof import('../src/ui/friendsWall');
let appState: { kind: string };

const handle = (name: string) => ({ name, tag: 'A7K2', full: name + '#A7K2' });
const friend = (pid: string, name: string, o: Record<string, unknown> = {}) => ({ pid, handle: handle(name), avatarColor: '#3b82f6', status: 'online', favorite: false, muted: false, ...o });
const watching = { type: 'series', tmdbId: 9, title: 'Severance', season: 2, episode: 3, pos: 1, paused: false, at: 0, poster: '/p.jpg' };
const BASE = { me: { pid: 'me', handle: handle('Greg'), avatarColor: '#f00', status: 'online' }, friends: [], household: [], incoming: [], outgoing: [], joinRequests: [], unread: 0, activity: [] };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const detail = () => document.getElementById('detail')!;
const $ = <T extends Element = HTMLElement>(sel: string) => detail().querySelector(sel) as T | null;

function setSocial(patch: Record<string, unknown>) {
  for (const k of Object.keys(h.st)) delete h.st[k];
  Object.assign(h.st, structuredClone({ ...BASE, ...patch }));
  h.subs.forEach((fn) => fn(h.st));
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  ({ state: appState } = (await import('../src/ui/state.js')) as any);
  fw = await import('../src/ui/friendsWall');
});

beforeEach(() => {
  vi.clearAllMocks();
  h.available = true;
  setSocial({});
});

describe('page Amis', () => {
  it('tuiles : en direct d’abord avec « Rejoindre », hors ligne ensuite, foyer à part, sous-titre', async () => {
    setSocial({
      friends: [friend('f1', 'Zoé', { status: 'offline', lastSeen: Date.now() - 3 * 86400000 }), friend('f2', 'Léa', { watching }), friend('f3', 'Tom', { status: 'away' })],
      household: [friend('h1', 'Papa', { status: 'offline' })],
    });
    fw.showFriendsWall();
    expect(appState.kind).toBe('friends');
    expect($('#fw-sub')!.textContent).toBe('2 en ligne sur 3');
    expect([...detail().querySelectorAll('#fw-h-here ~ .fw-grid [data-fw-open]')].map((b) => b.getAttribute('data-fw-open'))).toEqual(['f2', 'f3']);
    expect($('[data-fw-join="f2"]')!.textContent).toContain('Rejoindre Léa');
    expect($('.fw-tile.is-live .fw-card')!.getAttribute('aria-label')).toBe('Léa · Severance · S2E3'.replace('S2E3', $('.fw-tile.is-live .fw-txt span')!.textContent!.split(' · ')[1]!));
    expect($('.fw-tile.is-away .fw-txt span')!.textContent).toBe('Absent');
    expect($('.fw-tile.is-offline .fw-txt span')!.textContent).toMatch(/^Hors ligne · /);
    expect($('#fw-home [data-fw-open="h1"] > span:last-child')!.textContent).toBe('Papa');
    await tick();
    expect(store.loadActivity).toHaveBeenCalledWith({ limit: 40 });
  });

  it('le store repeint la page en direct ; sans ami : invitation à en ajouter', () => {
    fw.showFriendsWall();
    expect($('.fw-empty')).not.toBeNull();
    expect($('#fw-sub')!.textContent).toBe('Ajoute tes amis pour regarder ensemble.');
    setSocial({ friends: [friend('f1', 'Ana', { status: 'offline' })], unread: 120 });
    expect($('#fw-sub')!.textContent).toBe('1 amis, personne en ligne pour le moment');
    expect($('#fw-unread')!.textContent).toBe('99+');
    expect($('.fw-empty')).toBeNull();
  });

  it('demandes : rejoindre mon salon, reçues, envoyées ; actions vers le store et la barre', async () => {
    vi.mocked(store.accept).mockResolvedValue(friend('r1', 'Eve') as never);
    setSocial({ joinRequests: [friend('j1', 'Max')], incoming: [friend('r1', 'Eve')], outgoing: [friend('o1', 'Bob')] });
    fw.showFriendsWall();
    expect($('#fw-h-req')!.textContent).toContain('3');
    $<HTMLElement>('[data-fw-act="accept:r1"]')!.click();
    await tick();
    expect(store.accept).toHaveBeenCalledWith('r1');
    expect(document.getElementById('toast')!.textContent).toContain('Eve#A7K2 est maintenant ton ami.');
    $<HTMLElement>('[data-fw-act="cancel:o1"]')!.click();
    await tick();
    expect(store.decline).toHaveBeenCalledWith('o1');
    expect(document.getElementById('toast')!.textContent).toContain('Demande annulée');
    await fw.runRequest('decline:r1');
    expect(document.getElementById('toast')!.textContent).toContain('Demande refusée');
    $<HTMLElement>('[data-fw-act="join-accept:j1"]')!.click();
    await tick();
    expect(sidebar.acceptJoin).toHaveBeenCalledWith('j1');
    await fw.runRequest('join-decline:j1');
    expect(sidebar.declineJoin).toHaveBeenCalledWith('j1');
    vi.mocked(store.decline).mockRejectedValueOnce(new UserApiError(500, 'boom'));
    await fw.runRequest('decline:r1');
    expect(document.getElementById('toast')!.textContent).toContain('boom');
  });

  it('tuile → fiche de l’ami ; Rejoindre ; Messages / Activité ouvrent la barre sur l’onglet', async () => {
    setSocial({ friends: [friend('f2', 'Léa', { watching })] });
    fw.showFriendsWall();
    $<HTMLElement>('[data-fw-open="f2"]')!.click();
    await vi.waitFor(() => expect(sidebar.openFriendCard).toHaveBeenCalledWith('f2'));
    $<HTMLElement>('[data-fw-join="f2"]')!.click();
    await vi.waitFor(() => expect(sidebar.watchWithFriend).toHaveBeenCalledWith('f2'));
    $<HTMLElement>('[data-fw-tab="activity"]')!.click();
    await vi.waitFor(() => expect(sidebar.openSidebarTab).toHaveBeenCalledWith('activity'));
  });

  it('ajout par Nom#TAG : vide, invalide, envoyé, déjà ami, erreur', async () => {
    fw.showFriendsWall();
    const form = $<HTMLFormElement>('[data-fw-add]')!;
    const input = $<HTMLInputElement>('#fw-add-in')!;
    const msg = () => $('#fw-add-msg')!.textContent;
    await fw.addFriend(form);
    expect(store.sendRequest).not.toHaveBeenCalled();
    input.value = 'pas un pseudo';
    await fw.addFriend(form);
    expect(msg()).not.toBe('');
    expect(store.sendRequest).not.toHaveBeenCalled();
    vi.mocked(store.sendRequest).mockResolvedValueOnce({ request: friend('x', 'Eve') } as never);
    input.value = 'Eve#B2C3';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    expect(store.sendRequest).toHaveBeenCalledWith('Eve#B2C3');
    expect(msg()).toBe('Demande envoyée à Eve#B2C3.');
    expect(input.value).toBe('');
    vi.mocked(store.sendRequest).mockResolvedValueOnce({ friend: friend('x', 'Eve') } as never);
    input.value = 'Eve#B2C3';
    await fw.addFriend(form);
    expect(msg()).toBe('Eve#B2C3 est maintenant ton ami.');
    vi.mocked(store.sendRequest).mockRejectedValueOnce(new UserApiError(404, 'handle_not_found'));
    input.value = 'Eve#B2C3';
    await fw.addFriend(form);
    expect(msg()).toBe('Aucun profil avec ce pseudo exact.');
  });

  it('invitation : QR code + copier quand un lien est libre, sinon le pseudo', async () => {
    vi.mocked(invites.usableInvite).mockReturnValue({ id: 'i1', code: 'ABC' } as never);
    fw.showFriendsWall();
    await vi.waitFor(() => expect($('#fw-invite [data-fw-copy="i1"]')).not.toBeNull());
    expect($('#fw-invite svg')).not.toBeNull();
    expect($('#fw-invite .fw-me')!.textContent).toBe('Ton pseudo : Greg#A7K2');
    $<HTMLElement>('[data-fw-copy="i1"]')!.click();
    expect(invites.copyInvite).toHaveBeenCalledWith('i1');
    const box = document.createElement('section');
    fw.paintInvite(box, '', '', '');
    expect(box.querySelector('[data-fw-qr]')).toBeNull();
    expect(box.textContent).toContain('Plus de lien d’invitation libre');
  });

  it('sans compte social : un message, pas de mur', () => {
    h.available = false;
    fw.showFriendsWall();
    expect($('#fw-main')).toBeNull();
    expect($('.row-msg')!.textContent).toContain('Connecte-toi');
  });

  it('hors de la page : les clics et le repeint ne font rien', () => {
    fw.showFriendsWall();
    appState.kind = 'home';
    $<HTMLElement>('[data-fw-tab="messages"]')!.click();
    fw.paintWall();
    expect(sidebar.openSidebarTab).not.toHaveBeenCalled();
  });
});
