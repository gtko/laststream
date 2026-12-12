// Sources des rangées de l'accueil (ui/registry resolveRow) : service de streaming films + séries entremêlés,
// collections (première partie sortie), classiques libres et personnalité suivie.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ calls: [] as { path: string; params?: Record<string, unknown> }[] }));

const raw = (id: number, extra: Record<string, unknown> = {}) => ({ id, title: 'Film ' + id, name: 'Série ' + id, poster_path: '/p' + id + '.jpg', release_date: '2020-01-01', first_air_date: '2020-01-01', vote_count: 5000, ...extra });

vi.mock('../src/data/lt', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  tmdb: vi.fn(async (path: string, params?: Record<string, unknown>) => {
    h.calls.push({ path, params });
    if (path === 'discover/movie') return { results: [raw(1), raw(2)] };
    if (path === 'discover/tv') return { results: [raw(11), raw(12)] };
    if (path.startsWith('collection/')) return { parts: [raw(30, { release_date: '2099-01-01' }), raw(31, { release_date: '2001-05-01' })] };
    if (path.startsWith('movie/')) return raw(Number(path.split('/')[1]));
    if (path.endsWith('/combined_credits')) return { cast: [{ ...raw(40), media_type: 'movie', popularity: 3 }, { ...raw(41), media_type: 'tv', genre_ids: [10767] }] };
    return { results: [] };
  }),
  libres: vi.fn(async () => ({ results: [{ tmdb: 50 }, { tmdb: 'x' }] })),
}));
vi.mock('../src/ui/services', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadServices: async () => [{ slug: 'netflix', ids: [8, 1796] }],
}));

import { LocalUserStore, setUserStore } from '../src/data/userStore';

let resolveRow: typeof import('../src/ui/registry').resolveRow;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ resolveRow } = await import('../src/ui/registry'));
});

const ctx = { region: 'FR', today: '2026-12-12', month: 12, kidMaxAge: null };

beforeEach(() => { h.calls = []; });

describe('resolveRow', () => {
  it('service de streaming, films et séries : titres entremêlés, dates des séries converties', async () => {
    const def = { id: 'svc', title: 'Netflix', kind: 'poster', fetch: { k: 'provider', slug: 'netflix', type: 'both', params: () => ({ 'primary_release_date.gte': '2020-01-01' }) } };
    const res = await resolveRow(def, 1, ctx);
    expect(res!.items.map((it: { key: string }) => it.key)).toEqual(['movie:1', 'tv:11', 'movie:2', 'tv:12']);
    const tv = h.calls.find((c) => c.path === 'discover/tv')!;
    expect(tv.params!['first_air_date.gte']).toBe('2020-01-01');
    expect(tv.params!.with_watch_providers).toBe('8|1796');
  });

  it('collections : la première partie déjà sortie', async () => {
    const res = await resolveRow({ id: 'col', title: 'Sagas', kind: 'poster', fetch: { k: 'collections', ids: [10] } }, 1, ctx);
    expect(res!.items.map((it: { key: string }) => it.key)).toEqual(['movie:31']);
  });

  it('classiques libres : une fiche TMDB par identifiant valable', async () => {
    const res = await resolveRow({ id: 'libres', title: 'Libres', kind: 'poster', fetch: { k: 'libres' } }, 1, ctx);
    expect(res!.raw).toBe(1);
    expect(res!.items.map((it: { key: string }) => it.key)).toEqual(['movie:50']);
  });

  it('personnalité suivie : sa filmographie sans talk-shows', async () => {
    const store = new LocalUserStore();
    vi.spyOn(store, 'getFollows').mockReturnValue([{ id: 7, title: 'Agnès Varda' }] as never);
    setUserStore(store);
    const res = await resolveRow({ id: 'p0', title: '', kind: 'poster', fetch: { k: 'person', index: 0 } }, 1, ctx);
    expect(res!.title).toContain('Agnès Varda');
    expect(res!.items.map((it: { key: string }) => it.key)).toEqual(['movie:40']);
  });
});
