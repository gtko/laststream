// Accueil, rangées des chaînes YouTube et Twitch : invitation sans chaîne suivie, « En direct maintenant » et « Nouvelles
// vidéos », bandeau quand un streamer suivi démarre (pas à la première lecture), relecture périodique, panne du flux.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Feed } from '../src/data/channels';

const ch = vi.hoisted(() => ({
  channels: [] as unknown[],
  feed: null as unknown,
  fail: false,
  listeners: [] as Array<() => void>,
  unsubs: 0,
}));
vi.mock('../src/data/flags', async (orig) => ({ ...(await orig<typeof import('../src/data/flags')>()), channelsOn: () => true }));
vi.mock('../src/data/channels', async (orig) => ({
  ...(await orig<typeof import('../src/data/channels')>()),
  getChannels: () => ch.channels,
  loadChannels: vi.fn(async () => undefined),
  loadFeed: vi.fn(async () => { if (ch.fail) throw new Error('hors ligne'); return ch.feed; }),
  onChannelsChange: (fn: () => void) => { ch.listeners.push(fn); return () => { ch.unsubs += 1; }; },
}));

const live = (login: string, startedAt: string): Feed['lives'][number] => ({
  platform: 'tw', login, channel: login.toUpperCase(), title: 'Partie du soir', game: 'Échecs', viewers: 120, startedAt, thumb: '',
});
const video = { platform: 'yt' as const, id: 'v1', title: 'Nouvelle vidéo', channelId: 'UC1', channel: 'Chaîne', published: '2026-12-09T10:00:00Z', thumb: '', views: 10 };
const feedOf = (lives: Feed['lives']): Feed => ({ videos: [video], lives, names: {}, twitch: true, partial: false });

let mountChannelRows: () => void;
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const slot = () => document.getElementById('chan-slot') as HTMLElement;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ mountChannelRows } = await import('../src/ui/channels/homeRows'));
});

beforeEach(() => {
  vi.useFakeTimers();
  document.getElementById('chan-slot')?.remove();
  document.querySelectorAll('.ch-toast').forEach((n) => n.remove());
  const box = document.createElement('div');
  box.id = 'chan-slot';
  document.body.appendChild(box);
  sessionStorage.clear();
  ch.channels = [{ id: 'tw:zed' }];
  ch.feed = feedOf([live('zed', '2026-12-10T18:00:00Z')]);
  ch.fail = false;
  ch.listeners = [];
});

afterEach(() => { vi.useRealTimers(); });

describe('rangées des chaînes sur l’accueil', () => {
  it('sans chaîne suivie : invitation à en ajouter', async () => {
    ch.channels = [];
    mountChannelRows();
    await settle();
    expect(slot().querySelector('a[href="#/chaines"]')).not.toBeNull();
  });

  it('lives et vidéos affichés ; un nouveau live suivi fait apparaître un bandeau, « Ignorer » le ferme', async () => {
    mountChannelRows();
    await settle();
    expect(slot().querySelector('#h-ch-live')).not.toBeNull();
    expect(slot().querySelector('#h-ch-new')).not.toBeNull();
    expect(document.querySelector('.ch-toast')).toBeNull();
    ch.feed = feedOf([live('zed', '2026-12-10T18:00:00Z'), live('amy', '2026-12-10T19:00:00Z')]);
    ch.listeners.at(-1)!();
    await settle();
    const toast = document.querySelector('.ch-toast') as HTMLElement;
    expect(toast.textContent).toContain('AMY est en direct');
    (toast.querySelector('[data-ch-toast-close]') as HTMLElement).click();
    expect(document.querySelector('.ch-toast')).toBeNull();
  });

  it('relecture toutes les deux minutes ; plus d’emplacement : la minuterie s’arrête', async () => {
    const { loadFeed } = await import('../src/data/channels');
    mountChannelRows();
    await settle();
    const before = vi.mocked(loadFeed).mock.calls.length;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await vi.advanceTimersByTimeAsync(2 * 60e3);
    expect(vi.mocked(loadFeed).mock.calls.length).toBeGreaterThan(before);
    const unsubs = ch.unsubs;
    slot().remove();
    await vi.advanceTimersByTimeAsync(2 * 60e3);
    expect(ch.unsubs).toBe(unsubs + 1);
  });

  it('flux en panne : l’emplacement reste vide', async () => {
    ch.fail = true;
    mountChannelRows();
    await settle();
    expect(slot().innerHTML).toBe('');
  });
});
