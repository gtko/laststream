// Rangée « Scènes cultes du jour » de l'accueil (LAST-1728) : la scène du jour en grand, liens vers #/scenes/<id>,
// rien pour un profil enfant ni sans scène résolue. Réseau simulé.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '../src/data/auth';
import { SCENES } from '../src/data/scenesCatalog';
import { resetSceneCaches } from '../src/data/scenes';
import { homeSceneFilms, homeScenesHTML, mountHomeScenes } from '../src/ui/homeScenes';

let found = true;
vi.mock('../src/data/lt', () => ({
  postLt: vi.fn(async () => ({})),
  tmdb: vi.fn(async (p: string) => {
    const s = SCENES.find((x) => p === 'find/' + x.imdb);
    return s && found ? { movie_results: [{ id: Number(s.imdb.slice(2)), title: 'Film ' + s.id, release_date: s.year + '-01-01', backdrop_path: '/b.jpg', poster_path: '/p.jpg' }] } : { movie_results: [] };
  }),
}));
beforeEach(() => {
  found = true;
  resetSceneCaches();
  document.body.innerHTML = '<div id="scenes-slot"></div>';
});
afterEach(() => {
  vi.unstubAllGlobals();
  auth.profile = null;
  auth.status = 'local';
});

describe('rangée Scènes cultes de l’accueil', () => {
  it('10 scènes du jour sans révélation, la première en grand avec « Voir la scène »', async () => {
    const films = await homeSceneFilms(Date.UTC(2026, 11, 9));
    expect(films).toHaveLength(10);
    expect(films.some((f) => f.def.spoiler)).toBe(false);
    document.body.innerHTML = homeScenesHTML(films);
    const cards = Array.from(document.querySelectorAll<HTMLAnchorElement>('.hsc-card'));
    expect(cards).toHaveLength(10);
    expect(cards[0]?.classList.contains('is-big')).toBe(true);
    expect(cards[0]?.querySelector('.hsc-cta')?.textContent).toBe('Voir la scène');
    expect(cards[1]?.querySelector('.hsc-cta')).toBeNull();
    expect(cards[0]?.getAttribute('href')).toBe('#/scenes/' + films[0]?.def.id);
    expect(document.querySelector('.row-link')?.getAttribute('href')).toBe('#/scenes');
    expect(cards[0]?.querySelector('img')?.getAttribute('src')).toContain('/w1280/b.jpg');
  });

  it('aucune scène résolue : rien d’affiché', async () => {
    found = false;
    expect(homeScenesHTML(await homeSceneFilms())).toBe('');
  });

  it('se pose dans #scenes-slot (sans IntersectionObserver : tout de suite) ; jamais pour un profil enfant', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    delete (window as { IntersectionObserver?: unknown }).IntersectionObserver;
    mountHomeScenes();
    await vi.waitFor(() => expect(document.querySelectorAll('#scenes-slot .hsc-card')).toHaveLength(10));
    document.body.innerHTML = '<div id="scenes-slot"></div>';
    auth.status = 'ready';
    auth.profile = { id: 'k', name: 'K', isKid: true } as unknown as typeof auth.profile;
    mountHomeScenes();
    await new Promise((r) => setTimeout(r, 50));
    expect(document.getElementById('scenes-slot')?.innerHTML).toBe('');
  });

  it('avec IntersectionObserver : la rangée attend que l’emplacement approche de l’écran', async () => {
    let cb: ((e: Array<{ isIntersecting: boolean }>) => void) | null = null;
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { constructor(f: typeof cb) { cb = f; } observe() {} disconnect() { disconnect(); } });
    mountHomeScenes();
    cb!([{ isIntersecting: false }]);
    expect(disconnect).not.toHaveBeenCalled();
    cb!([{ isIntersecting: true }]);
    expect(disconnect).toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelectorAll('#scenes-slot .hsc-card')).toHaveLength(10));
  });
});
