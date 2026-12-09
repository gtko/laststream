import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedVideo, VideosPage } from '../src/data/channels';
import { MORE_MARGIN, MoreVideos, VideoPager, watchNearEnd } from '../src/ui/channels/moreVideos';

const v = (id: string): FeedVideo => ({ platform: 'yt', id, title: id, channelId: 'UCsXVk37bltHxD1rDPwtNM8Q', channel: 'S', published: '2026-12-01T00:00:00.000Z', thumb: '', views: null });
const page = (ids: string[], more: boolean): VideosPage => ({ videos: ids.map(v), more, partial: false });

describe('VideoPager', () => {
  it('ajoute les pages suivantes sans doublon et s arrête à la fin', async () => {
    const load = vi.fn<(o: number) => Promise<VideosPage>>()
      .mockResolvedValueOnce(page(['a', 'b', 'c'], true))
      .mockResolvedValueOnce(page(['d'], false));
    const p = new VideoPager([v('a')], load);
    expect(await p.next()).toEqual([v('b'), v('c')]);
    expect(load).toHaveBeenLastCalledWith(0);
    expect(p.done).toBe(false);
    expect(await p.next()).toEqual([v('d')]);
    expect(load).toHaveBeenLastCalledWith(3);
    expect(p.done).toBe(true);
    expect(p.videos.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(await p.next()).toEqual([]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('saute les pages déjà affichées, trois au plus d un coup', async () => {
    const load = vi.fn<(o: number) => Promise<VideosPage>>().mockResolvedValue(page(['a'], true));
    const p = new VideoPager([v('a')], load);
    expect(await p.next()).toEqual([]);
    expect(load).toHaveBeenCalledTimes(3);
    expect(p.done).toBe(false);
    const q = new VideoPager([v('a')], vi.fn<(o: number) => Promise<VideosPage>>().mockResolvedValueOnce(page(['a'], true)).mockResolvedValueOnce(page(['z'], true)));
    expect(await q.next()).toEqual([v('z')]);
  });

  it('un seul chargement à la fois ; une panne se signale et se relance', async () => {
    let resolve: (p: VideosPage) => void = () => undefined;
    const load = vi.fn<(o: number) => Promise<VideosPage>>()
      .mockRejectedValueOnce(new Error('réseau'))
      .mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const p = new VideoPager([], load);
    expect(await p.next()).toEqual([]);
    expect(p.failed).toBe(true);
    const one = p.next();
    expect(p.loading).toBe(true);
    expect(p.failed).toBe(false);
    const two = p.next();
    resolve(page([], false));
    expect(await one).toEqual([]);
    expect(await two).toEqual([]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(p.loading).toBe(false);
    expect(p.done).toBe(true);
  });
});

describe('watchNearEnd', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('prévient quand le bas approche, puis se débranche', () => {
    let cb: IntersectionObserverCallback = () => undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const ctor = vi.fn(function (this: unknown, c: IntersectionObserverCallback, opts: IntersectionObserverInit) {
      cb = c;
      expect(opts.rootMargin).toBe(MORE_MARGIN);
      return { observe, disconnect };
    });
    vi.stubGlobal('IntersectionObserver', ctor);
    const el = document.createElement('p');
    const near = vi.fn();
    const stop = watchNearEnd(el, near);
    expect(observe).toHaveBeenCalledWith(el);
    cb([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(near).not.toHaveBeenCalled();
    cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(near).toHaveBeenCalledTimes(1);
    stop();
    expect(disconnect).toHaveBeenCalled();
  });

  it('sans IntersectionObserver : rien ne se passe', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    expect(() => watchNearEnd(document.createElement('p'), vi.fn())()).not.toThrow();
  });
});

describe('MoreVideos', () => {
  const setup = (load: (o: number) => Promise<VideosPage>, seed = [v('a')], withGrid = true) => {
    const root = document.createElement('div');
    root.innerHTML = (withGrid ? '<div class="st-grid-videos"></div>' : '') + '<p class="st-more"></p>';
    const repaint = vi.fn();
    const m = new MoreVideos(new VideoPager(seed, load), { root, card: (x) => '<a class="c">' + x.id + '</a>', repaint });
    return { root, m, repaint };
  };
  const ids = (root: HTMLElement) => [...root.querySelectorAll('.c')].map((e) => e.textContent);

  it('ajoute les cartes au bas de la grille puis annonce la fin', async () => {
    const { root, m } = setup(vi.fn<(o: number) => Promise<VideosPage>>().mockResolvedValueOnce(page(['b', 'c'], false)));
    const run = m.more();
    expect(root.querySelector('.st-more')?.textContent).toBe('Chargement de vidéos plus anciennes…');
    await run;
    expect(ids(root)).toEqual(['b', 'c']);
    expect(m.videos.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(root.querySelector('.st-more')?.textContent).toContain('Tu as tout vu');
    await m.more();
    expect(ids(root)).toEqual(['b', 'c']);
  });

  it('panne : bouton Réessayer qui relance', async () => {
    const load = vi.fn<(o: number) => Promise<VideosPage>>().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(page(['b'], true));
    const { root, m } = setup(load);
    await m.more();
    const retry = root.querySelector<HTMLButtonElement>('.st-more-retry');
    expect(retry).not.toBeNull();
    retry?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(ids(root)).toEqual(['b']);
    expect(root.querySelector('.st-more')?.textContent).toBe('');
  });

  it('sans grille (aucune nouveauté) : redessine la page ; arrêté : n ajoute rien', async () => {
    const a = setup(vi.fn<(o: number) => Promise<VideosPage>>().mockResolvedValueOnce(page(['b'], true)), [], false);
    await a.m.more();
    expect(a.repaint).toHaveBeenCalled();
    const b = setup(vi.fn<(o: number) => Promise<VideosPage>>().mockResolvedValueOnce(page(['b'], true)));
    const run = b.m.more();
    b.m.stop();
    await run;
    expect(ids(b.root)).toEqual([]);
    await b.m.more();
  });

  it('attach surveille le bas de la page', () => {
    const observe = vi.fn();
    vi.stubGlobal('IntersectionObserver', vi.fn(function () { return { observe, disconnect: vi.fn() }; }));
    const { m, root } = setup(vi.fn<(o: number) => Promise<VideosPage>>());
    m.attach();
    expect(observe).toHaveBeenCalledWith(root.querySelector('.st-more'));
    vi.unstubAllGlobals();
  });
});
