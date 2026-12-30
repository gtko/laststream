// Fiche série : petit label sur les épisodes disponibles dans la langue principale (data/dubAvail.ts).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { EPS, api } = vi.hoisted(() => ({
  EPS: [1, 2, 3].map((e) => ({ episode_number: e, name: 'É' + e, air_date: '2020-01-01', still_path: null, runtime: 24, overview: '' })),
  api: vi.fn(),
}));

const seasonDubs = vi.hoisted(() => vi.fn());
vi.mock('../src/data/dubAvail', () => ({ seasonDubs, noteSearch: vi.fn() }));
vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));
vi.mock('../src/ui/seasons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/ui/seasons')>()),
  seasonEpisodes: async () => ({ poster_path: null, episodes: EPS }),
}));
vi.mock('../src/data/lt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/data/lt')>()),
  api: (route: string, ...rest: unknown[]) => (route.endsWith('/fillers') ? api(route, ...rest) : Promise.reject(new Error('hors test'))),
}));

let loadSeason: (m: unknown, n: number, token: number) => Promise<void>;
let state: typeof import('../src/ui/state').state;
let nextId = 100;
const show = () => ({ key: 'tv:' + nextId, id: nextId++, type: 'tv', name: 'Anime test', backdropPath: '', posterPath: '', seasons: [], lastAired: null });
const li = (n: number, e: number) => document.querySelector<HTMLElement>('#f-eplist .ep[data-ep="' + n + ':' + e + '"]')!;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  document.getElementById('detail')!.innerHTML = '<ul id="f-eplist"></ul>';
  ({ loadSeason } = await import('../src/ui/ficheSections'));
  ({ state } = await import('../src/ui/state'));
});

beforeEach(() => {
  localStorage.clear();
  api.mockReset();
  api.mockResolvedValue({ fillers: [] });
  seasonDubs.mockReset();
  document.getElementById('f-eplist')!.innerHTML = '';
});

describe('fiche série : doublage par épisode', () => {
  it('pastille sur les épisodes connus, mise à jour sans doublon ; rien sur les autres', async () => {
    await loadSeason(show(), 1, state.token);
    await vi.waitFor(() => expect(seasonDubs).toHaveBeenCalledTimes(1));
    const o = seasonDubs.mock.calls[0]![0];
    expect(o).toMatchObject({ season: 1, lang: 'fr' });
    expect(o.alive()).toBe(true);
    o.onMarks(new Map([[1, { dubbed: true, sure: true }], [2, { dubbed: false, sure: false }]]));
    expect(li(1, 2).querySelector('.ep-dub')).toBeNull();
    o.onMarks(new Map([[1, { dubbed: true, sure: true }], [2, { dubbed: true, sure: true }]]));
    expect(li(1, 1).querySelector('.ep-dub')?.textContent).toBe('VF');
    expect(li(1, 2).querySelectorAll('.ep-dub')).toHaveLength(1);
    expect(li(1, 2).querySelector('.ep-dub')?.textContent).toBe('VF');
    expect(li(1, 3).querySelector('.ep-dub')).toBeNull();
    await loadSeason(show(), 1, state.token);
    expect(o.alive()).toBe(false);
  });

  it('suit la langue audio principale du profil', async () => {
    localStorage.setItem('laststream.langprefs', JSON.stringify({ audio: 'es' }));
    await loadSeason(show(), 1, state.token);
    await vi.waitFor(() => expect(seasonDubs).toHaveBeenCalledTimes(1));
    const o = seasonDubs.mock.calls[0]![0];
    expect(o.lang).toBe('es');
    o.onMarks(new Map([[1, { dubbed: true, sure: true }]]));
    expect(li(1, 1).querySelector('.ep-dub')?.textContent).toBe('ES');
  });

  it('série déjà dans la langue du profil : aucune recherche', async () => {
    await loadSeason({ ...show(), origLangCode: 'fr' }, 1, state.token);
    await flush();
    expect(seasonDubs).not.toHaveBeenCalled();
  });
});
