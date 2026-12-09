import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  document.body.innerHTML = '<div id="app"></div><div id="detail"></div><div id="modal"><div class="modal"></div></div><div id="modal-body"></div><button id="modal-close"></button><div id="toast"></div>';
});

const CH = 'UCsXVk37bltHxD1rDPwtNM8Q';
const video = (id: string) => ({ platform: 'yt' as const, id, title: 'Vidéo ' + id, channelId: CH, channel: 'Science', published: '2026-12-01T00:00:00.000Z', thumb: '', views: null });

vi.mock('../src/data/channels', async (orig) => {
  const real = await orig<typeof import('../src/data/channels')>();
  return {
    ...real,
    getChannels: vi.fn(() => [{ p: 'yt', id: CH, n: 'Science' }]),
    loadChannels: vi.fn(async () => undefined),
    loadAvatars: vi.fn(async () => false),
    loadFeed: vi.fn(),
    loadMoreVideos: vi.fn(),
    onChannelsChange: vi.fn(() => () => undefined),
  };
});

import * as data from '../src/data/channels';
import { showStreaming } from '../src/ui/channels/streaming.js';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
let near: (() => void) | null = null;

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', vi.fn(function (cb: IntersectionObserverCallback) {
    near = () => cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    return { observe: vi.fn(), disconnect: vi.fn() };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); near = null; });

describe('onglet Vidéos : défilement infini', () => {
  it('affiche les nouveautés puis ajoute les plus anciennes en bas', async () => {
    vi.mocked(data.loadFeed).mockResolvedValue({ videos: [video('aaaaaaaaaaa')], lives: [], names: {}, twitch: false, partial: false });
    vi.mocked(data.loadMoreVideos).mockResolvedValueOnce({ videos: [video('aaaaaaaaaaa'), video('bbbbbbbbbbb')], more: false, partial: false });
    const stop = showStreaming('videos', () => []);
    await flush();
    const detail = document.getElementById('detail') as HTMLElement;
    expect(detail.querySelectorAll('.st-grid-videos .ch-card')).toHaveLength(1);
    near?.();
    await flush();
    expect(detail.querySelectorAll('.st-grid-videos .ch-card')).toHaveLength(2);
    expect(detail.querySelector('.st-more')?.textContent).toContain('Tu as tout vu');
    stop();
  });

  it('flux en panne : grille vide, la suite redessine la page', async () => {
    vi.mocked(data.loadFeed).mockRejectedValue(new Error('x'));
    vi.mocked(data.loadMoreVideos).mockResolvedValueOnce({ videos: [video('ccccccccccc')], more: false, partial: false });
    const stop = showStreaming('videos', () => []);
    await flush();
    const detail = document.getElementById('detail') as HTMLElement;
    expect(detail.querySelector('.st-grid-videos')).toBeNull();
    near?.();
    await flush();
    expect(detail.querySelectorAll('.st-grid-videos .ch-card')).toHaveLength(1);
    stop();
  });

  it('plus aucune chaîne : plus de défilement', async () => {
    vi.mocked(data.getChannels).mockReturnValue([]);
    const stop = showStreaming('videos', () => []);
    await flush();
    expect(document.querySelector('#detail .st-more')).toBeNull();
    stop();
  });
});
