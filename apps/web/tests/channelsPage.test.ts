// Pages des chaînes (ui/channels/page) : « Mes chaînes » (suivre, onglets, import), live Twitch avec chat masquable,
// mode TV (chaînes, enchaînement, télécommande) et vidéo YouTube dans le lecteur officiel (API IFrame simulée).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  channels: [] as { p: 'yt' | 'tw'; id: string; n: string }[],
  feed: { videos: [] as any[], lives: [] as any[], names: {}, twitch: true, partial: false },
  follow: vi.fn((_c: unknown) => Promise.resolve(true)),
  followMany: vi.fn((_l: unknown) => Promise.resolve(2)),
  resolve: vi.fn((_q: string, _p: string) => Promise.resolve({ platform: 'yt', id: 'UCabc', name: 'Arte' })),
  back: vi.fn(),
}));

vi.mock('../src/data/flags', async (orig) => ({ ...(await orig<Record<string, unknown>>()), channelsOn: () => true }));
vi.mock('../src/data/channels', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getChannels: () => h.channels,
  getLaterVideos: () => [],
  loadChannels: () => Promise.resolve(),
  loadAvatars: () => Promise.resolve(false),
  loadFeed: () => Promise.resolve(h.feed),
  loadUpcoming: () => Promise.resolve([]),
  browseChannels: () => Promise.resolve({ hits: [], twitch: true }),
  searchChannels: () => Promise.resolve({ hits: [], twitch: true }),
  resolveChannel: (q: string, p: string) => h.resolve(q, p),
  followChannel: (c: unknown) => h.follow(c),
  followMany: (l: unknown) => h.followMany(l),
  unfollowChannel: () => Promise.resolve(),
}));
vi.mock('../src/ui/router', () => ({ goBack: () => h.back() }));

let showRoute: (h: string) => void;
let tvChannels: typeof import('../src/ui/channels/page').tvChannels;
let teardownChannels: () => void;

const detail = () => document.getElementById('detail') as HTMLElement;
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
const click = (sel: string) => (detail().querySelector(sel) as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const video = (id: string, channelId = 'UC1', channel = 'Arte') => ({ platform: 'yt', id, title: 'Vidéo ' + id, channelId, channel, published: '2026-12-01', thumb: '', views: 1 });

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ showRoute, tvChannels, teardownChannels } = await import('../src/ui/channels/page'));
});

beforeEach(() => {
  h.channels = [{ p: 'yt', id: 'UC1', n: 'Arte' }, { p: 'tw', id: 'zerator', n: 'ZeratoR' }];
  h.feed = { videos: [video('a'), video('b'), video('c', 'UC2', 'Kurzgesagt')], lives: [{ platform: 'tw', login: 'zerator', channel: 'ZeratoR', title: 'Live', game: 'Jeu', viewers: 10, startedAt: '', thumb: '' }], names: {}, twitch: true, partial: false };
  h.back.mockReset();
});

afterEach(() => {
  teardownChannels();
  detail().innerHTML = '';
  delete (window as any).YT;
});

describe('Mes chaînes', () => {
  it('liste les chaînes suivies, change d’onglet et suit une chaîne par son lien', async () => {
    showRoute('#/chaines/tw');
    await flush();
    expect(detail().textContent).toContain('Mes chaînes');
    expect(detail().textContent).toContain('ZeratoR');
    click('[data-ch-tab="yt"]');
    expect(detail().querySelector('[data-ch-tab="yt"]')!.getAttribute('aria-selected')).toBe('true');
    const q = detail().querySelector<HTMLInputElement>('#ch-q')!;
    q.value = 'https://youtube.com/@arte';
    detail().querySelector('[data-ch-form]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(h.resolve).toHaveBeenCalledWith('https://youtube.com/@arte', 'yt');
    expect(h.follow).toHaveBeenCalledWith({ p: 'yt', id: 'UCabc', n: 'Arte' });
    expect(detail().textContent).toContain('Arte est suivie.');
  });

  it('chaîne introuvable : message dédié', async () => {
    h.resolve.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'channel_not_found' }));
    showRoute('#/chaines');
    await flush();
    const q = detail().querySelector<HTMLInputElement>('#ch-q')!;
    q.value = '@inconnu';
    detail().querySelector('[data-ch-form]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(detail().textContent).toContain('Chaîne introuvable');
  });

  it('import des abonnements Google Takeout', async () => {
    showRoute('#/chaines');
    await flush();
    const input = detail().querySelector<HTMLInputElement>('[data-ch-import]')!;
    const file = new File(['Channel Id,Channel Url,Channel Title\nUCaaaaaaaaaaaaaaaaaaaaaa,http://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa,Arte\n'], 'subscriptions.csv');
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(h.followMany).toHaveBeenCalledOnce();
    expect(detail().textContent).toContain('2 chaînes ajoutées.');
  });
});

describe('live Twitch', () => {
  it('lecteur et chat officiels, chat masqué avec C, retour avec Échap', () => {
    localStorage.removeItem('laststream.ch.chat');
    showRoute('#/live/tw/zerator');
    expect(document.title).toContain('ZeratoR');
    const aside = detail().querySelector<HTMLElement>('.ch-chat')!;
    expect(aside.hidden).toBe(false);
    key('c');
    expect(aside.hidden).toBe(true);
    expect(localStorage.getItem('laststream.ch.chat')).toBe('0');
    click('.lp-top [data-ch-chat]');
    expect(aside.hidden).toBe(false);
    key('Escape');
    expect(h.back).toHaveBeenCalledOnce();
  });
});

describe('mode TV', () => {
  it('regroupe les vidéos en chaînes : abonnements, direct, puis par chaîne', () => {
    const chans = tvChannels(h.feed as never);
    expect(chans.map((c) => c.name)).toEqual(['Mes abonnements', 'En direct', 'Arte']);
    expect(chans[1]!.items[0].id).toBe('zerator');
  });

  it('enchaîne les vidéos et zappe à la télécommande', async () => {
    const players: { id: string; destroy: () => void; getPlayerState: () => number; pauseVideo: () => void; playVideo: () => void }[] = [];
    (window as any).YT = {
      Player: class {
        constructor(_el: unknown, o: { videoId: string; events: { onReady: (e: unknown) => void; onStateChange: (e: { data: number }) => void } }) {
          const p = { id: o.videoId, destroy: vi.fn(), getPlayerState: () => 1, pauseVideo: vi.fn(), playVideo: vi.fn() };
          players.push(p);
          o.events.onReady({ target: p });
          o.events.onStateChange({ data: 1 });
          return p;
        }
      },
    };
    showRoute('#/chaines/tv');
    await flush();
    expect(players.map((p) => p.id)).toEqual(['a']);
    expect(detail().querySelectorAll('.ch-tv-ch')).toHaveLength(3);
    key('ArrowRight');
    await flush();
    expect(players.at(-1)!.id).toBe('b');
    key('Enter');
    expect(players.at(-1)!.pauseVideo).toHaveBeenCalled();
    key('ArrowDown');
    await flush();
    expect(detail().querySelector('.ch-frame iframe')!.getAttribute('src')).toContain('player.twitch.tv');
    key('ArrowUp');
    await flush();
    expect(players.at(-1)!.id).toBe('a');
    const next = detail().querySelector<HTMLElement>('.ch-tv-next [data-ch-video]');
    if (next) {
      next.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await flush();
      expect(players.at(-1)!.id).toBe(next.getAttribute('data-ch-video'));
    }
    key('Escape');
    expect(h.back).toHaveBeenCalled();
  });
});

describe('vidéo YouTube', () => {
  it('charge l’API IFrame officielle une fois, puis crée le lecteur à son signal', async () => {
    const created: string[] = [];
    showRoute('#/video/yt/dQw4w9WgXcQ');
    await flush();
    const script = document.head.querySelector<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]');
    expect(script).not.toBeNull();
    (window as any).YT = { Player: class { constructor(_el: unknown, o: { videoId: string }) { created.push(o.videoId); } getDuration() { return 0; } } };
    (window as any).onYouTubeIframeAPIReady();
    await flush();
    expect(created).toEqual(['dQw4w9WgXcQ']);
  });

  it('identifiant invalide : page indisponible', () => {
    showRoute('#/video/yt/pas-valide');
    expect(detail().textContent).toContain('ne sont pas disponibles');
  });
});
