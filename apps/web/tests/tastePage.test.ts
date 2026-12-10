// Carte du goût (#/gout) ouverte par le routeur : pas assez d'indices, carte des genres aimés et voisins (genres lus sur TMDB
// puis gardés en cache), rangée « À explorer » sans les titres déjà connus, choix d'un autre genre au clic.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RatingEntry } from '../src/data/userStore';

const tmdbCalls = vi.hoisted(() => [] as string[]);
vi.mock('../src/data/lt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/lt')>();
  return {
    ...actual,
    tmdb: vi.fn(async (p: string, params: Record<string, string> = {}) => {
      tmdbCalls.push(p + (params.with_genres ? '?' + params.with_genres : ''));
      if (p === 'movie/1') return { genres: [{ id: 28 }, { id: 'x' }] };
      if (p === 'movie/2') return { genres: [{ id: 28 }] };
      if (p === 'tv/3') throw new Error('réseau');
      if (p.startsWith('discover/movie')) {
        return { results: [{ id: 1, title: 'Déjà noté', poster_path: '/a.jpg' }, { id: 50, title: 'Nouveau film', poster_path: '/b.jpg' }, { id: 51, title: 'Sans affiche' }] };
      }
      if (p.startsWith('discover/tv')) return { results: [{ id: 60, name: 'Nouvelle série', poster_path: '/c.jpg' }] };
      return {};
    }),
  };
});

let router: typeof import('../src/ui/router.js');
let store: import('../src/data/userStore').LocalUserStore;
const detail = () => document.getElementById('detail') as HTMLElement;
const settle = async () => { for (let i = 0; i < 25; i++) await new Promise<void>((r) => setTimeout(r, 0)); };
const rating = (id: number, value: number): RatingEntry => ({ type: 'movie', id, title: 'Film ' + id, year: '2001', rating: value } as RatingEntry);

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  const us = await import('../src/data/userStore');
  store = new us.LocalUserStore();
  us.setUserStore(store);
  router = await import('../src/ui/router.js');
});

/** Ouvre #/gout par le routeur (vue chargée à la demande). */
async function openTaste() {
  location.hash = '#/';
  router.route();
  location.hash = '#/gout';
  router.route();
  // Vue chargée à la demande : sous charge (suite complète avec couverture), l'import peut dépasser quelques tours de boucle.
  await vi.waitFor(() => { if (!detail().querySelector('.taste-page')) throw new Error('carte pas encore affichée'); }, { timeout: 5000 });
  await settle();
}

beforeEach(() => {
  tmdbCalls.length = 0;
  localStorage.removeItem('laststream.taste.genres');
  vi.restoreAllMocks();
});

describe('carte du goût', () => {
  it('sans note ni titre vu : pas encore assez d’indices', async () => {
    vi.spyOn(store, 'getRatings').mockReturnValue([]);
    vi.spyOn(store, 'watchedTitles').mockReturnValue([]);
    vi.spyOn(store, 'getLibrary').mockReturnValue([]);
    await openTaste();
    expect(detail().querySelector('.taste-empty')).not.toBeNull();
  });

  it('genres aimés et voisins, rangée « À explorer » sans les titres connus, cache des genres, clic sur un autre genre', async () => {
    vi.spyOn(store, 'getRatings').mockReturnValue([rating(1, 5), rating(2, 4.5)]);
    vi.spyOn(store, 'watchedTitles').mockReturnValue([{ key: 'tv:3', type: 'tv', id: 3, watched: 1, lastWatchedAt: 10 }]);
    vi.spyOn(store, 'getLibrary').mockReturnValue([]);
    vi.spyOn(store, 'currentProfile').mockReturnValue({ id: 'p1', name: 'Greg' } as ReturnType<typeof store.currentProfile>);
    await openTaste();
    expect(tmdbCalls).toEqual(expect.arrayContaining(['movie/1', 'movie/2', 'tv/3']));
    expect(detail().querySelector('.taste-head')!.textContent).toContain('Greg');
    const liked = detail().querySelectorAll('.taste-node.is-liked');
    expect(liked.length).toBeGreaterThan(0);
    const near = detail().querySelectorAll<HTMLElement>('.taste-node.is-near');
    expect(near.length).toBeGreaterThan(0);
    const explore = detail().querySelector('#taste-explore') as HTMLElement;
    expect(explore.textContent).toContain('Nouveau film');
    expect(explore.textContent).toContain('Nouvelle série');
    expect(explore.textContent).not.toContain('Déjà noté');
    expect(explore.textContent).not.toContain('Sans affiche');
    const cached = JSON.parse(localStorage.getItem('laststream.taste.genres')!);
    expect(cached['movie:1'].g).toEqual([28]);

    const other = near[near.length - 1]!;
    other.click();
    await settle();
    expect(other.getAttribute('aria-pressed')).toBe('true');
    expect(detail().querySelector('#taste-explore-h')!.textContent).toContain(other.querySelector('.tn-label')!.textContent!);

    tmdbCalls.length = 0;
    await openTaste();
    expect(tmdbCalls.filter((c) => c === 'movie/1')).toHaveLength(0);
  });
});
