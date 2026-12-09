// Filmographie du panneau « Qui est à l'écran ? » : rôles d'acteur, sans plateaux ni apparitions, les plus connus d'abord.
import { describe, expect, it, vi } from 'vitest';

const tmdb = vi.fn();






const { worksOf, workRaw } = await import('../src/player/whoWorks');

describe('worksOf', () => {
  it('trie par notoriété, enlève plateaux et « lui-même », marque le titre en cours', async () => {
    tmdb.mockResolvedValue({
      combined_credits: {
        cast: [
          { id: 1, media_type: 'movie', title: 'Petit', vote_count: 10, release_date: '2019-05-01', character: 'A', poster_path: '/p.jpg' },
          { id: 2, media_type: 'movie', title: 'Grand', vote_count: 900, release_date: '2021-01-01', character: 'B' },
          { id: 3, media_type: 'tv', name: 'Talk-show', vote_count: 5000, genre_ids: [10767], character: 'Himself' },
          { id: 4, media_type: 'tv', name: 'Série', vote_count: 300, first_air_date: '2023-02-02', character: 'C' },
          { id: 4, media_type: 'tv', name: 'Série', vote_count: 300, first_air_date: '2023-02-02', character: '' },
          { id: 5, media_type: 'movie', title: 'Docu', vote_count: 800, character: 'Self' },
        ],
      },
    });
    const list = await worksOf({ id: 99, name: 'X', role: '' }, { req: { key: 'tv:4' } }, tmdb);
    expect(list.map((w: { title: string }) => w.title)).toEqual(['Grand', 'Série', 'Petit']);
    expect(list.find((w: { key: string }) => w.key === 'tv:4')!.current).toBe(true);
    expect(list[2]).toMatchObject({ year: '2019', role: 'A', poster: 'https://image.tmdb.org/t/p/w92/p.jpg' });
    expect(tmdb).toHaveBeenCalledWith('person/99', { append_to_response: 'combined_credits' });
  });
});

describe('workRaw', () => {
  it('donne les champs TMDB d’un film ou d’une série pour « À regarder plus tard »', () => {
    expect(workRaw({ id: 1, type: 'movie', title: 'Film', posterPath: '/a.jpg', year: '2020' }))
      .toEqual({ id: 1, poster_path: '/a.jpg', release_date: '2020-01-01', title: 'Film' });
    expect(workRaw({ id: 2, type: 'tv', title: 'Série', posterPath: '', year: '' }))
      .toEqual({ id: 2, poster_path: null, release_date: '', name: 'Série' });
  });
});
