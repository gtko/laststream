// Fiche série : mode « zéro spoiler » (LAST-1735), résumé et vignette des épisodes non vus floutés jusqu'à « Révéler ».
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { EPS } = vi.hoisted(() => ({
  EPS: [1, 2, 3].map((e) => ({ episode_number: e, name: 'Titre ' + e, air_date: '2020-01-01', still_path: '/s' + e + '.jpg', runtime: 40, overview: 'Résumé ' + e })),
}));

vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));
vi.mock('../src/ui/seasons.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/ui/seasons.js')>()),
  seasonEpisodes: async () => ({ poster_path: null, episodes: EPS }),
}));
vi.mock('../src/data/lt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/data/lt')>()),
  api: () => Promise.reject(new Error('hors test')),
}));

let loadSeason: (m: unknown, n: number, token: number) => Promise<void>;
let state: typeof import('../src/ui/state.js').state;
let userStore: typeof import('../src/data/userStore').userStore;
let prefs: typeof import('../src/data/prefs');
let nextId = 500;
const show = () => ({ key: 'tv:' + nextId, id: nextId++, type: 'tv', name: 'Série test', backdropPath: '', posterPath: '', seasons: [], lastAired: null });
const li = (e: number) => document.querySelector<HTMLElement>('#f-eplist .ep[data-ep="1:' + e + '"]')!;
const spoiled = () => [1, 2, 3].filter((e) => li(e).classList.contains('is-spoil'));

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  document.getElementById('detail')!.innerHTML = '<ul id="f-eplist"></ul>';
  ({ loadSeason } = await import('../src/ui/ficheSections.js'));
  ({ state } = await import('../src/ui/state.js'));
  ({ userStore } = await import('../src/data/userStore'));
  prefs = await import('../src/data/prefs');
});

beforeEach(() => {
  localStorage.clear();
  document.getElementById('f-eplist')!.innerHTML = '';
});

describe('fiche série : zéro spoiler', () => {
  it('désactivé par défaut : rien de flouté, aucun bouton « Révéler »', async () => {
    expect(prefs.getHideSpoilers()).toBe(false);
    await loadSeason(show(), 1, state.token);
    expect(spoiled()).toEqual([]);
    expect(document.querySelector('#f-eplist [data-reveal]')).toBeNull();
  });

  it('activé : seuls les épisodes ni vus ni entamés sont floutés, résumé caché aux lecteurs d’écran', async () => {
    prefs.setHideSpoilers(true);
    const m = show();
    await userStore.setWatched(m.key, [{ season: 1, episode: 1 }], true);
    await loadSeason(m, 1, state.token);
    expect(spoiled()).toEqual([2, 3]);
    expect(li(2).querySelector('.ep-ov')!.getAttribute('aria-hidden')).toBe('true');
    expect(li(1).querySelector('[data-reveal]')).toBeNull();
    expect(li(2).querySelector('[data-reveal]')!.getAttribute('aria-label')).toBe('Révéler le résumé de É2');
  });

  it('« Révéler » affiche l’épisode sans lancer la lecture, et le reste au rechargement de la saison', async () => {
    prefs.setHideSpoilers(true);
    const m = show();
    await loadSeason(m, 1, state.token);
    const played = vi.fn();
    document.addEventListener('click', played);
    li(2).querySelector<HTMLElement>('[data-reveal]')!.click();
    // Appui sur le résumé flouté : révèle aussi, sans atteindre le gestionnaire de lecture.
    li(3).querySelector<HTMLElement>('.ep-ov')!.click();
    document.removeEventListener('click', played);
    expect(played).not.toHaveBeenCalled();
    expect(spoiled()).toEqual([1]);
    expect(li(2).querySelector('[data-reveal]')).toBeNull();
    expect(li(2).querySelector('.ep-ov')!.hasAttribute('aria-hidden')).toBe(false);
    await loadSeason(m, 1, state.token);
    expect(spoiled()).toEqual([1]);
  });
});
