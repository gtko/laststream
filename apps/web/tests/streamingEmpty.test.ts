// Espace Streaming : pages vides illustrées, lives populaires dans En direct, onglet En direct masqué sans Twitch.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  detail: null as unknown as HTMLElement,
  channels: [] as { p: 'yt' | 'tw'; id: string; n: string }[],
  later: [] as { id: string; t?: string; c?: string }[],
  feed: { videos: [], lives: [], names: {}, twitch: true, partial: false } as any,
  browse: { hits: [] as any[], twitch: true },
  follow: vi.fn((_c: unknown) => Promise.resolve(true)),
  listeners: new Set<() => void>(),
}));

vi.mock('../src/ui/dom.js', () => {
  const el = document.createElement('div');
  h.detail = el;
  return { detailEl: el, toast: vi.fn() };
});
vi.mock('../src/ui/fragments.js', () => ({ topBar: (_b: boolean, tabs: string) => '<header>' + tabs + '</header>' }));
vi.mock('../src/data/flags', () => ({ channelsOn: () => true }));
vi.mock('../src/data/auth', () => ({ isKidProfile: () => false, isServerMode: () => false, auth: { profile: { id: 'p' } } }));
vi.mock('../src/ui/channels/cards.js', () => ({
  avatarHTML: (_id: string, name: string) => '<span class="ch-ava">' + name.slice(0, 2) + '</span>',
  laterCardHTML: (v: { id: string }) => '<div class="ch-card" data-later="' + v.id + '"></div>',
  liveCardHTML: (l: { login: string }) => '<a class="ch-card is-live" data-live="' + l.login + '"></a>',
  videoCardHTML: (v: { id: string }) => '<div class="ch-card" data-video="' + v.id + '"></div>',
  paintAvatars: vi.fn(),
}));
vi.mock('../src/data/channels', () => ({
  MAX_CHANNELS: 50,
  getChannels: () => h.channels,
  getLaterVideos: () => h.later,
  loadChannels: () => Promise.resolve(),
  loadAvatars: () => Promise.resolve(false),
  loadFeed: () => Promise.resolve(h.feed),
  loadUpcoming: () => Promise.resolve([]),
  browseChannels: () => Promise.resolve(h.browse),
  followChannel: (c: unknown) => h.follow(c),
  onChannelsChange: (fn: () => void) => { h.listeners.add(fn); return () => h.listeners.delete(fn); },
}));

vi.mock('../src/ui/channels/moreVideos', () => ({
  VideoPager: class { constructor(readonly videos: unknown[]) {} },
  MoreVideos: class { constructor(readonly pager: { videos: unknown[] }) {} get videos() { return this.pager.videos; } attach() {} stop() {} },
}));

import { showStreaming } from '../src/ui/channels/streaming.js';

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
const hit = (id: string) => ({ platform: 'tw', id, name: id.toUpperCase(), avatar: null, meta: 'Just Chatting', live: true });
const open = async (tab: string) => {
  const stop = showStreaming(tab, () => []);
  await flush();
  return stop;
};
const tabs = () => [...h.detail.querySelectorAll('.hub-tab')].map((a) => a.textContent);

beforeEach(() => {
  h.detail.innerHTML = '';
  h.channels = [];
  h.later = [];
  h.feed = { videos: [], lives: [], names: {}, twitch: true, partial: false };
  h.browse = { hits: [hit('zerator'), hit('domingo')], twitch: true };
  h.follow.mockClear();
  h.listeners.clear();
});

describe('À regarder plus tard vide', () => {
  it('sans chaîne : illustration et bouton pour en ajouter', async () => {
    (await open('plus-tard'))();
    const v = h.detail.querySelector('.st-void')!;
    expect(v.querySelector('.st-void-art')).not.toBeNull();
    expect(v.querySelector('h2')!.textContent).toBe('Rien de côté pour l’instant');
    expect([...v.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#/chaines']);
  });

  it('avec des chaînes : vers les nouvelles vidéos et Mes chaînes ; sinon la grille', async () => {
    h.channels = [{ p: 'yt', id: 'UCx', n: 'X' }];
    (await open('plus-tard'))();
    expect([...h.detail.querySelectorAll('.st-void a')].map((a) => a.getAttribute('href'))).toEqual(['#/streaming/videos', '#/chaines']);
    h.later = [{ id: 'abcdefghijk' }];
    (await open('plus-tard'))();
    expect(h.detail.querySelector('.st-void')).toBeNull();
    expect(h.detail.querySelector('[data-later="abcdefghijk"]')).not.toBeNull();
  });
});

describe('En direct', () => {
  it('aucune chaîne suivie : invitation compacte + lives populaires', async () => {
    (await open('live'))();
    expect(h.detail.querySelector('.st-void.is-compact h2')!.textContent).toBe('Suis tes streamers préférés');
    const pops = h.detail.querySelectorAll('.st-pop');
    expect(pops).toHaveLength(2);
    expect(pops[0]!.querySelector('a')!.getAttribute('href')).toBe('#/live/tw/zerator');
  });

  it('chaînes Twitch hors ligne : bandeau, lives populaires, Suivre suit la chaîne', async () => {
    h.channels = [{ p: 'tw', id: 'domingo', n: 'Domingo' }];
    const stop = await open('live');
    expect(h.detail.querySelector('.st-void h2')!.textContent).toBe('Aucune de tes chaînes n’est en direct pour le moment.');
    expect(h.detail.querySelector('[data-st-follow="domingo"]')).toBeNull();
    expect(h.detail.textContent).toContain('Suivie');
    const b = h.detail.querySelector<HTMLButtonElement>('[data-st-follow="zerator"]')!;
    b.click();
    expect(b.disabled).toBe(true);
    expect(h.follow).toHaveBeenCalledWith({ p: 'tw', id: 'zerator', n: 'ZERATOR' });
    stop();
  });

  it('liste pleine : le bouton le dit et redevient cliquable', async () => {
    h.channels = [{ p: 'tw', id: 'domingo', n: 'Domingo' }];
    h.follow.mockResolvedValueOnce(false);
    const stop = await open('live');
    const b = h.detail.querySelector<HTMLButtonElement>('[data-st-follow="zerator"]')!;
    b.click();
    await flush();
    expect(b.disabled).toBe(false);
    expect(b.textContent).toContain('50');
    stop();
  });

  it('avec des lives : la grille, sans lives populaires', async () => {
    h.channels = [{ p: 'tw', id: 'domingo', n: 'Domingo' }];
    h.feed.lives = [{ login: 'domingo', channel: 'Domingo', title: 'T', viewers: 10, game: '', startedAt: '', thumb: '' }];
    (await open('live'))();
    expect(h.detail.querySelector('[data-live="domingo"]')).not.toBeNull();
    expect(h.detail.querySelector('.st-pop')).toBeNull();
  });

  it('serveur sans Twitch : message « bientôt » et onglet En direct masqué ailleurs', async () => {
    h.channels = [{ p: 'yt', id: 'UCx', n: 'X' }];
    h.feed.twitch = false;
    (await open('live'))();
    expect(h.detail.querySelector('.st-void h2')!.textContent).toBe('Les lives arrivent bientôt');
    (await open('videos'))();
    expect(tabs()).not.toContain('En direct');
  });
});

describe('Vidéos et Pour toi vides', () => {
  it('Vidéos sans nouveauté : état vide illustré', async () => {
    h.channels = [{ p: 'yt', id: 'UCx', n: 'X' }];
    (await open('videos'))();
    expect(h.detail.querySelector('.st-void h2')!.textContent).toBe('Pas de nouvelle vidéo pour le moment.');
  });

  it('Pour toi sans chaîne puis sans nouveauté', async () => {
    (await open('pour-toi'))();
    expect(h.detail.querySelector('.st-void h2')!.textContent).toBe('Suis tes créateurs préférés');
    h.channels = [{ p: 'yt', id: 'UCx', n: 'X' }];
    (await open('pour-toi'))();
    expect(h.detail.querySelector('.st-void.is-compact h2')!.textContent).toBe('Rien de neuf pour le moment');
  });
});
