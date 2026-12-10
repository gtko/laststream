// Mode démo vitrine (LAST-1751) : films libres lisibles et faux contenus préremplis en mémoire.
import { describe, expect, it, vi } from 'vitest';

const tmdb = vi.hoisted(() => vi.fn(async (path: string) => {
  if (path === 'movie/133701') return { title: 'Tears of Steel', poster_path: '/tos.jpg', backdrop_path: '/tos-b.jpg', release_date: '2012-09-26' };
  if (path === 'movie/157336') return { title: 'Interstellar', poster_path: '/i.jpg', release_date: '2014-11-05' };
  if (path === 'tv/100088') return { name: 'The Last of Us', poster_path: '/tlou.jpg', first_air_date: '2023-01-15' };
  throw new Error('404');
}));
vi.mock('../src/data/lt', () => ({ tmdb }));

import { DEMO_FILMS, demoFilmFor, demoMediaUrl, seedDemoContent } from '../src/data/demoMedia';
import { MemoryStorage } from '../src/demoBoot';
import { LocalUserStore } from '../src/data/userStore';

describe('films libres de la démo', () => {
  it('Tears of Steel et Sprite Fright, par clé de catalogue', () => {
    expect(demoFilmFor('movie:133701')?.title).toBe('Tears of Steel');
    expect(demoFilmFor('movie:891761')?.title).toBe('Sprite Fright');
    expect(demoFilmFor('movie:550')).toBeNull();
    expect(demoFilmFor(undefined)).toBeNull();
    expect(DEMO_FILMS[0].subs.map((s) => s.lang)).toEqual(['en', 'fr']);
    expect(demoFilmFor('movie:45745')?.subs.map((s) => s.file)).toEqual(['sintel-en.srt', 'sintel-fr.srt', 'sintel-es.srt', 'sintel-de.srt', 'sintel-it.srt']);
    // Noms servis par /demo/media : minuscules, chiffres et tirets seulement.
    for (const f of DEMO_FILMS) for (const name of [f.file, ...f.subs.map((s) => s.file)]) expect(name).toMatch(/^[a-z0-9][a-z0-9-]{0,63}\.(mp4|srt)$/);
  });

  it('adresse sous /demo/media/ du serveur', () => {
    expect(demoMediaUrl('https://app.laststream.app/', 'tears-of-steel-fr.srt')).toBe('https://app.laststream.app/demo/media/tears-of-steel-fr.srt');
  });
});

describe('faux contenus', () => {
  it('Reprendre, Ma liste, À regarder plus tard et notes, avec les affiches TMDB ; un titre sans fiche est omis', async () => {
    const mem = new MemoryStorage();
    await seedDemoContent(mem, 1_000_000_000_000);
    const store = new LocalUserStore(mem);
    const cont = store.continueWatching();
    expect(cont).toHaveLength(1);
    expect(cont[0]).toMatchObject({ key: 'movie:133701', title: 'Tears of Steel', poster: '/tos.jpg', position: 255, duration: 734 });
    const lib = store.getLibrary().map((e) => e.title);
    expect(lib).toContain('Tears of Steel');
    expect(lib).toContain('Sprite Fright'); // repli sur le titre connu quand TMDB ne répond pas
    expect(lib).toContain('Interstellar');
    expect(lib).not.toContain(''); // Dune, Arcane : pas de fiche, pas d'entrée vide
    expect(store.getLater().map((e) => e.title)).toEqual(['The Last of Us']);
    expect(store.getRating('movie:157336')).toBe(5);
  });
});
