// Choisir pour moi (LAST-1693) : humeur et durée -> paramètres TMDB, pile (vus et masqués retirés), moteur du duel.
// Aucun réseau : tmdb() est simulé.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; params: Record<string, unknown> }> = [];
let handler: (path: string, params: Record<string, unknown>) => unknown = () => ({ results: [] });
vi.mock('../src/data/lt', () => ({
  tmdb: vi.fn(async (path: string, params: Record<string, unknown> = {}) => {
    calls.push({ path, params });
    return handler(path, params);
  }),
}));

import { affinity, buildDeck, chooseDuel, discoverParams, duelResult, filtersLabel, startDuel, toCard, type PickTitle } from '../src/data/pick';
import { hideTitle, resetFiltersCache } from '../src/data/homeFilters';

const TODAY = new Date('2026-12-01T12:00:00Z');
const title = (id: number, genreIds: number[], vote = 7): PickTitle => ({
  key: 'movie:' + id, type: 'movie', id, name: 'Film ' + id, posterPath: '/p' + id + '.jpg', backdropPath: '', year: '2024', overview: '', genreIds, vote,
});

beforeEach(() => { calls.length = 0; handler = () => ({ results: [] }); localStorage.clear(); resetFiltersCache(); });

describe('discoverParams', () => {
  it('humeur « Léger » et moins d’1 h 30 pour un film : genres voulus et exclus, durée, sorti du cinéma', () => {
    const p = discoverParams({ media: 'movie', mood: 'leger', length: 'court' }, 2, TODAY);
    expect(p).toMatchObject({
      with_genres: '35|10751|16', without_genres: '27,53,10752,80', 'with_runtime.gte': '60', 'with_runtime.lte': '90',
      page: '2', sort_by: 'popularity.desc', include_adult: 'false', 'primary_release_date.lte': '2026-10-17',
    });
  });

  it('série : genres TMDB des séries, durée d’un épisode, sans délai de sortie', () => {
    const p = discoverParams({ media: 'tv', mood: 'evasion', length: 'court' }, 1, TODAY);
    expect(p.with_genres).toBe('10765');
    expect(p['with_runtime.lte']).toBe('30');
    expect(p['with_runtime.gte']).toBeUndefined();
    expect(p['first_air_date.lte']).toBe('2026-12-01');
  });

  it('sans humeur ni durée : ni genre ni durée imposés', () => {
    const p = discoverParams({ media: 'movie' }, 1, TODAY);
    expect(p.with_genres).toBeUndefined();
    expect(p['with_runtime.lte']).toBeUndefined();
  });

  it('résumé lisible', () => {
    expect(filtersLabel({ media: 'movie', mood: 'frissons', length: 'long' })).toBe('Frissons · Une grande soirée');
    expect(filtersLabel({ media: 'tv', length: 'court' })).toBe('Épisodes courts');
    expect(filtersLabel({ media: 'movie' })).toBe('');
  });
});

describe('buildDeck', () => {
  it('fusionne les pages, retire doublons, titres sans affiche et titres masqués', async () => {
    const raw = (id: number, extra: Record<string, unknown> = {}) => ({ id, title: 'Film ' + id, poster_path: '/p' + id + '.jpg', genre_ids: [35], vote_average: 7, ...extra });
    handler = (_path, params) => params.page === '1'
      ? { total_pages: 3, results: [raw(1), raw(2), raw(3, { poster_path: null }), raw(4)] }
      : { results: [raw(2), raw(5 + Number(params.page))] };
    hideTitle({ key: 'movie:4', title: 'Film 4' });
    const deck = await buildDeck({ media: 'movie', mood: 'leger' });
    const ids = deck.map((x) => x.id).sort((a, b) => a - b);
    expect(ids).toEqual([1, 2, 7, 8]);
    expect(calls.every((c) => c.path === 'discover/movie')).toBe(true);
    expect(calls).toHaveLength(3);
  });
});

describe('duel', () => {
  const pool = [title(1, [35]), title(2, [35, 10749]), title(3, [27]), title(4, [28]), title(5, [35, 18]), title(6, [53]), title(7, [10749])];

  it('premier tour : deux genres différents', () => {
    const s = startDuel(pool)!;
    expect(s.left.id).toBe(1);
    expect(s.right.genreIds.some((g) => s.left.genreIds.includes(g))).toBe(false);
    expect(s.rounds).toBe(5);
  });

  it('le gagnant reste à sa place, le challenger suivant ressemble aux choix', () => {
    let s = startDuel(pool)!;
    s = chooseDuel(s, 'left')!; // comédie préférée à l'horreur
    expect(s.left.id).toBe(1);
    expect(s.right.genreIds).toContain(35);
    expect(s.round).toBe(2);
  });

  it('5 tours au plus, puis un résultat avec des titres proches', () => {
    let s = startDuel(pool)!;
    let rounds = 1;
    for (;;) {
      const next = chooseDuel(s, 'left');
      if (!next) break;
      s = next;
      rounds++;
    }
    expect(rounds).toBe(5);
    const res = duelResult(s, 'left');
    expect(res.winner.id).toBe(s.left.id);
    expect(res.also.length).toBeLessThanOrEqual(3);
    expect(res.also.some((x) => x.key === res.winner.key)).toBe(false);
    expect(res.genres[0]).toBe(35);
  });

  it('pile courte (titres gardés) : moins de tours', () => {
    const s = startDuel(pool.slice(0, 3))!;
    expect(s.rounds).toBe(2);
    expect(startDuel(pool.slice(0, 1))).toBeNull();
  });

  it('affinité : genres aimés en plus, genres écartés en moins', () => {
    expect(affinity(title(9, [35]), [title(1, [35])], [])).toBeGreaterThan(affinity(title(9, [27]), [title(1, [35])], [title(3, [27])]));
  });
});

describe('toCard', () => {
  it('n’envoie que des chemins d’image et une année valides', () => {
    expect(toCard({ ...title(1, []), posterPath: '/a.jpg', backdropPath: 'https://x/y.jpg', year: '' })).toEqual({ k: 'movie:1', n: 'Film 1', p: '/a.jpg' });
  });
});
