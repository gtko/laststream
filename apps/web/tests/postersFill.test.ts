import { describe, expect, it, vi } from 'vitest';

const tmdb = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
vi.mock('../src/data/lt', () => ({ tmdb }));
vi.mock('../src/data/userStore', () => ({ userStore: { updateLibraryPoster: update } }));

import { fillMissingPosters, posterPathFor } from '../src/ui/posters';

const tile = (key: string) => {
  document.body.insertAdjacentHTML('beforeend', '<div data-tile="' + key + '"><div class="card-media no-img"></div></div>');
  return document.querySelector('[data-tile="' + key + '"] .card-media') as HTMLElement;
};

describe('affiches manquantes', () => {
  it('détail sans affiche : images TMDB, puis saison ; tuile complétée et profil mis à jour', async () => {
    tmdb.mockImplementation(async (path: string) => {
      if (path === 'movie/1') return { poster_path: '' };
      if (path === 'movie/1/images') return { posters: [{ file_path: '/p1.jpg' }], backdrops: [] };
      if (path === 'tv/2') return { poster_path: '', backdrop_path: '/b2.jpg', seasons: [{}, { poster_path: '/s2.jpg' }] };
      if (path === 'tv/2/images') throw new Error('hors ligne');
      throw new Error('inconnu');
    });
    const m1 = tile('movie:1');
    const m2 = tile('tv:2');
    const m3 = tile('movie:3');
    const items = [
      { key: 'movie:1', type: 'movie', id: 1 },
      { key: 'tv:2', type: 'tv', id: 2 },
      { key: 'movie:3', type: 'movie', id: 3 },
      { key: 'movie:4', type: 'movie', id: 4, poster: 'déjà' },
    ];
    fillMissingPosters(items);
    await vi.waitFor(() => expect(m1.querySelector('img')).not.toBeNull());
    await vi.waitFor(() => expect(m2.querySelector('img')).not.toBeNull());
    expect(m1.querySelector('img')?.getAttribute('src')).toContain('/p1.jpg');
    expect(m2.querySelector('img')?.getAttribute('src')).toContain('/s2.jpg');
    expect(m3.querySelector('img')).toBeNull();
    expect(update).toHaveBeenCalledWith('movie:1', '/p1.jpg');
  });

  it('posterPathFor : affiche, sinon fond, sinon vide', async () => {
    tmdb.mockImplementation(async (path: string) => {
      if (path === 'movie/70') return { poster_path: '/p70.jpg' };
      if (path === 'tv/71') return { poster_path: '', backdrop_path: '/b71.jpg', seasons: [] };
      if (path === 'tv/71/images') return { posters: [], backdrops: [] };
      throw new Error('inconnu');
    });
    expect(await posterPathFor('movie', 70)).toBe('/p70.jpg');
    expect(await posterPathFor('tv', 71)).toBe('/b71.jpg');
    expect(await posterPathFor('movie', 72)).toBe('');
  });
});
