// Fil d'une discussion (createThread) : menu du plein écran mobile au clavier, sondage, regarder avec, groupe
// (renommer, membres), cartes titre et moment, appui long, messages précédents, emojis.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ st: {} as any, watch: vi.fn(), playAt: vi.fn() }));

vi.mock('../src/data/socialStore', () => ({
  MESSAGE_MAX: 1000,
  getState: () => h.st,
  loadThread: vi.fn((conv: string) => Promise.resolve(h.st.threads[conv] || [])),
  loadMessages: vi.fn(() => Promise.resolve([])),
  sendToConv: vi.fn(() => Promise.resolve({})),
  markConvRead: vi.fn(() => Promise.resolve()),
  react: vi.fn(() => Promise.resolve([])),
  vote: vi.fn(() => Promise.resolve({})),
  notifyTyping: vi.fn(),
  typingPids: () => [],
  leaveGroup: vi.fn(() => Promise.resolve()),
  updateGroup: vi.fn(() => Promise.resolve()),
}));
vi.mock('../src/data/watchWith', () => ({ createWatchWithHandler: () => h.watch, playAt: h.playAt }));
vi.mock('../src/data/userStore', () => ({ userStore: { inLibrary: vi.fn(() => false), toggleLibrary: vi.fn(() => true) } }));

import * as store from '../src/data/socialStore';
import { createThread } from '../src/ui/socialConvThread';

const flush = () => new Promise((r) => setTimeout(r, 0));
const fr = (pid: string, name: string, extra: any = {}) =>
  ({ pid, handle: { name, tag: 'AB23', full: name + '#AB23' }, avatarColor: '#7b5cff', household: false, status: 'online', ...extra });
const msg = (id: string, from: string, createdAt: number, extra: any = {}) =>
  ({ id, from, to: from === 'me' ? 'p1' : 'me', body: 'Message ' + id, createdAt, conv: 'dm:p1', kind: 'text', reactions: [], ...extra });
const deps = () => ({ launch: vi.fn(), toast: vi.fn() });

function setStore(threads: Record<string, any[]>) {
  Object.assign(h.st, {
    me: { pid: 'me', handle: { name: 'Moi', tag: 'ZZ22', full: 'Moi#ZZ22' }, avatarColor: '#ff5a36' },
    friends: [fr('p1', 'Léa', { watching: { type: 'movie', tmdbId: 5, title: 'Dune', pos: 100, paused: true, at: 1 } }), fr('p2', 'Hugo'), fr('p4', 'Zoé')],
    household: [],
    conversations: [{ pid: 'p1', handle: fr('p1', 'Léa').handle, avatarColor: '#7b5cff', unread: 0, last: null }],
    groups: [{
      conv: 'g:1', pid: '', unread: 0, handle: { name: '', tag: '', full: '' }, avatarColor: '#000', last: null,
      group: { id: '1', name: 'Ciné', ownerPid: 'me', members: [fr('p1', 'Léa'), fr('p2', 'Hugo')] },
    }],
    threads, messages: {}, typing: {},
  });
}

const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const byText = (text: string, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === text)!;
const dialogOk = () => q<HTMLButtonElement>('.cvd .cvm-btn.is-accent');

let threads: { destroy(): void }[] = [];
const open = (conv: string, mode: 'window' | 'sheet', d = deps()) => {
  const t = createThread({ conv, mode, deps: d, onClose: vi.fn() });
  document.body.append(t.el);
  threads.push(t);
  return { t, d };
};

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  threads.forEach((t) => t.destroy());
  threads = [];
  vi.useRealTimers();
});

describe('fil d’une discussion', () => {
  it('mobile : regarder avec, menu « Plus d’actions » au clavier, puis sondage envoyé', async () => {
    setStore({ 'dm:p1': [msg('a', 'p1', 1)] });
    const { t } = open('dm:p1', 'sheet');
    await flush();
    q<HTMLElement>('[aria-label="Regarder avec Léa"]', t.el).click();
    expect(h.watch).toHaveBeenCalled();
    q<HTMLElement>('[aria-label="Plus d’actions"]', t.el).click();
    const menu = q('.cvw-menu', t.el);
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button')];
    expect(document.activeElement).toBe(items[0]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(items[0]);
    byText('Créer un sondage', menu).click();
    const inputs = [...document.querySelectorAll<HTMLInputElement>('.cvd input')];
    const type = (el: HTMLInputElement, v: string) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    type(inputs[0]!, 'Film de dimanche');
    type(inputs[1]!, 'Dune');
    type(inputs[2]!, 'Alien');
    dialogOk().click();
    await flush();
    expect(store.sendToConv).toHaveBeenCalledWith('dm:p1', { kind: 'poll', poll: { question: 'Film de dimanche', options: ['Dune', 'Alien'] } });
  });

  it('groupe dont on est propriétaire : renommer puis gérer les membres', async () => {
    setStore({ 'g:1': [] });
    const { t } = open('g:1', 'window');
    await flush();
    q<HTMLElement>('[aria-label="Actions du groupe"]', t.el).click();
    byText('Renommer le groupe', q('.cvw-menu', t.el)).click();
    const name = q<HTMLInputElement>('.cvd input');
    expect(dialogOk().disabled).toBe(true);
    name.value = 'Ciné du soir';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    dialogOk().click();
    await flush();
    expect(store.updateGroup).toHaveBeenCalledWith('1', { name: 'Ciné du soir' });
    q<HTMLElement>('[aria-label="Actions du groupe"]', t.el).click();
    byText('Gérer les membres', q('.cvw-menu', t.el)).click();
    const boxes = [...document.querySelectorAll<HTMLInputElement>('.cvd input[type="checkbox"]')];
    expect(boxes).toHaveLength(3);
    boxes[2]!.checked = true;
    boxes[2]!.dispatchEvent(new Event('change', { bubbles: true }));
    dialogOk().click();
    await flush();
    expect(store.updateGroup).toHaveBeenLastCalledWith('1', { add: ['p4'] });
  });

  it('cartes : lire un film recommandé, ouvrir un moment, appui long pour les réactions', async () => {
    setStore({
      'dm:p1': [
        msg('t', 'p1', 1, { kind: 'title', title: { type: 'movie', tmdbId: 7, title: 'Alien', year: 1979 } }),
        msg('m', 'p1', 2, { kind: 'moment', moment: { type: 'movie', tmdbId: 5, title: 'Dune', pos: 60, end: 90 } }),
        msg('x', 'p1', 3),
      ],
    });
    const { t } = open('dm:p1', 'sheet');
    await flush();
    byText('Lire', t.el).click();
    expect(h.playAt).toHaveBeenCalledWith(expect.anything(), { type: 'movie', tmdbId: 7, title: 'Alien' }, 0, expect.anything());
    q<HTMLElement>('.cvm-moment-link', t.el).click();
    expect(h.playAt).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tmdbId: 5 }), 60, expect.anything(), 90);
    vi.useFakeTimers();
    const rows = [...t.el.querySelectorAll<HTMLElement>('.cvw-log > *')].filter((r) => r.textContent!.includes('Message x'));
    const row = rows[rows.length - 1]!;
    q<HTMLElement>('.cvw-more', t.el).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    row.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    vi.advanceTimersByTime(500);
    expect(t.el.querySelector('.cvm-bar')).not.toBeNull();
  });

  it('messages précédents, puis panneau d’emojis', async () => {
    setStore({ 'dm:p1': Array.from({ length: 30 }, (_, i) => msg('n' + i, i % 2 ? 'me' : 'p1', 1000 + i)) });
    const { t } = open('dm:p1', 'window');
    await flush();
    const more = q<HTMLButtonElement>('.cvw-more', t.el);
    expect(more.hidden).toBe(false);
    more.click();
    await flush();
    expect(store.loadThread).toHaveBeenLastCalledWith('dm:p1', { before: 1000, limit: 30 });
    q<HTMLElement>('[aria-label="Emojis"]', t.el).click();
    expect(q('.cvw-emoji-host', t.el).hidden).toBe(false);
    const tabs = t.el.querySelectorAll<HTMLElement>('.cvw-etab');
    tabs[1]!.click();
    q<HTMLElement>('.cvw-eit', t.el).click();
    expect(q<HTMLInputElement>('.cvw-input', t.el).value).not.toBe('');
  });
});
