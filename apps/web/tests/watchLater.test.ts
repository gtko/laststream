// « À regarder plus tard » (LAST-1696) : liste à part de la bibliothèque, sur le compte (repli local si le serveur ne la
// connaît pas), et retrait automatique d'un titre une fois vu.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';
import { setSession } from '../src/data/session';
import { onDataEvent } from '../src/data/events';
import { LocalUserStore, setUserStore } from '../src/data/userStore';

const film = { id: 550, type: 'movie' as const, title: 'Fight Club', poster: '/f.jpg' };

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function serverStore(handler: (url: string, init?: RequestInit) => Response) {
  localStorage.clear();
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'x' }));
  reloadSettings();
  setSession('T'.repeat(30), new Date(Date.now() + 1e9).toISOString(), 'greg');
  vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => handler(String(u), i)));
  const { ServerUserStore } = await import('../src/data/serverUserStore');
  return new ServerUserStore([{ id: 'p', name: 'Greg' }], { id: 'p', name: 'Greg' });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('« À regarder plus tard » : stockage', () => {
  it('local : bascule sans toucher à la bibliothèque, avec un événement « later »', () => {
    const s = new LocalUserStore();
    const kinds: string[] = [];
    const off = onDataEvent((e) => kinds.push(e.kind));
    expect(s.toggleLater(film)).toBe(true);
    expect(s.inLater('movie:550')).toBe(true);
    expect(s.inLibrary('movie:550')).toBe(false);
    expect(s.getLater()[0]).toMatchObject({ id: 550, title: 'Fight Club' });
    expect(s.toggleLater(film)).toBe(false);
    expect(s.getLater()).toEqual([]);
    expect(kinds).toEqual(['later', 'later']);
    off();
  });

  it('compte : lit la liste, envoie ajout et retrait sur /watchlater', async () => {
    const calls: string[] = [];
    const s = await serverStore((url, init) => {
      const path = new URL(url).pathname;
      const method = init?.method ?? 'GET';
      calls.push(method + ' ' + path);
      if (path.endsWith('/watchlater')) return json({ items: [{ type: 'series', tmdbId: 1399, imdbId: null, title: 'GoT', poster: null, addedAt: '2026-01-01T00:00:00Z' }] });
      if (path.endsWith('/library') || path.endsWith('/continue')) return json({ items: [] });
      if (method === 'PUT' || method === 'DELETE') return new Response(null, { status: 204 });
      return json({ error: 'not_found' }, 404);
    });
    await s.hydrate();
    expect(s.inLater('tv:1399')).toBe(true);
    expect(s.toggleLater(film)).toBe(true);
    s.removeFromLater('tv:1399');
    await vi.waitFor(() => expect(calls).toEqual(expect.arrayContaining(['PUT /user/profiles/p/watchlater/movie/550', 'DELETE /user/profiles/p/watchlater/series/1399'])));
    expect(s.getLater().map((e) => e.id)).toEqual([550]);
    expect(s.getLibrary()).toEqual([]);
  });

  it('compte sans la route (404) : la liste reste sur cet appareil', async () => {
    const s = await serverStore((url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/library') || path.endsWith('/continue')) return json({ items: [] });
      return json({ error: 'not_found' }, 404);
    });
    await s.hydrate();
    expect(s.toggleLater(film)).toBe(true);
    expect(JSON.parse(localStorage.getItem('laststream.watchlater')!).map((e: { id: number }) => e.id)).toEqual([550]);
    expect(s.inLater('movie:550')).toBe(true);
  });
});

describe('« À regarder plus tard » : retrait une fois vu', () => {
  it('un film vu sort de la liste, pas de la bibliothèque ; réglage désactivé : il reste', async () => {
    const s = new LocalUserStore();
    setUserStore(s);
    const { leaveIfWatched, setAutoRemove } = await import('../src/data/watchLater');
    s.toggleLater(film);
    s.toggleLibrary(film);
    expect(await leaveIfWatched('movie:550')).toBe(false); // pas encore vu
    await s.setWatched('movie:550', null, true);
    setAutoRemove(false);
    expect(await leaveIfWatched('movie:550')).toBe(false);
    setAutoRemove(true);
    expect(await leaveIfWatched('movie:550')).toBe(true);
    expect(s.inLater('movie:550')).toBe(false);
    expect(s.inLibrary('movie:550')).toBe(true);
  });

  it('une série sort quand tous ses épisodes sont vus', async () => {
    const s = new LocalUserStore();
    setUserStore(s);
    const { leaveIfWatched } = await import('../src/data/watchLater');
    s.toggleLater({ id: 7, type: 'tv', title: 'Mini', poster: '' });
    await s.setWatched('tv:7', [{ season: 1, episode: 1 }], true);
    expect(await leaveIfWatched('tv:7', 2)).toBe(false);
    await s.setWatched('tv:7', [{ season: 1, episode: 2 }], true);
    expect(await leaveIfWatched('tv:7', 2)).toBe(true);
    expect(s.inLater('tv:7')).toBe(false);
  });
});
