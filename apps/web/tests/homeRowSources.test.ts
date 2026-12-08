// Titres des rangées ajoutées à l'accueil (data/homeRowSources.ts) : chaque source, exports CSV IMDb et Letterboxd,
// genres et règles.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const lt = vi.hoisted(() => ({ api: vi.fn(), postLt: vi.fn(), tmdb: vi.fn() }));
const cat = vi.hoisted(() => ({ loadCatalog: vi.fn(async () => ({})), folderById: vi.fn() }));
const engine = vi.hoisted(() => ({ newCtx: vi.fn(() => ({})), resolveUntil: vi.fn() }));
vi.mock('../src/data/lt', () => lt);
vi.mock('../src/data/collections/catalog', () => cat);
vi.mock('../src/data/collections/engine', () => engine);

import { csvCells, fetchRowTitles, genreChoices, importedKeys, parseCsvList, resolveCsv, ruleParams, titlesOfKeys } from '../src/data/homeRowSources';

beforeEach(() => {
  lt.api.mockReset();
  lt.postLt.mockReset();
  lt.tmdb.mockReset();
  cat.folderById.mockReset();
  engine.resolveUntil.mockReset();
});

describe('sources', () => {
  it('discover : type posé sur chaque titre, adultes exclus', async () => {
    lt.tmdb.mockResolvedValueOnce({ results: [{ id: 1, title: 'A' }, { title: 'sans id' }, null] });
    const got = await fetchRowTitles({ k: 'disc', t: 'tv', p: { with_genres: '18' } });
    expect(got).toEqual([{ id: 1, title: 'A', media_type: 'tv' }]);
    expect(lt.tmdb).toHaveBeenCalledWith('discover/tv', { include_adult: 'false', with_genres: '18' });
  });

  it('dossier du catalogue ; dossier inconnu : vide', async () => {
    cat.folderById.mockReturnValueOnce({ id: 'f' });
    engine.resolveUntil.mockResolvedValueOnce({ items: [{ id: 2, media_type: 'tv' }, { id: 3 }] });
    expect(await fetchRowTitles({ k: 'folder', id: 'f' })).toEqual([{ id: 2, media_type: 'tv' }, { id: 3, media_type: 'movie' }]);
    cat.folderById.mockReturnValueOnce(null);
    expect(await fetchRowTitles({ k: 'folder', id: 'x' })).toEqual([]);
  });

  it('phrase pour l’IA : /lt/describe', async () => {
    lt.postLt.mockResolvedValueOnce({ items: [{ id: 4, media_type: 'movie' }] });
    expect(await fetchRowTitles({ k: 'ai', q: 'polars nordiques' })).toEqual([{ id: 4, media_type: 'movie' }]);
    expect(lt.postLt.mock.calls[0]?.[0]).toBe('describe');
    expect(lt.postLt.mock.calls[0]?.[1]).toMatchObject({ query: 'polars nordiques' });
  });

  it('liste à la main : fiches dans l’ordre, fiches cassées sautées', async () => {
    lt.tmdb.mockImplementation(async (path: string) => (path === 'movie/1' ? { id: 1, title: 'Un' } : path === 'tv/2' ? { id: 2, name: 'Deux' } : Promise.reject(new Error('404'))));
    expect(await titlesOfKeys(['movie:1', 'tv:2', 'movie:9', 'person:3', 'movie:x'])).toEqual([
      { id: 1, title: 'Un', media_type: 'movie' },
      { id: 2, name: 'Deux', media_type: 'tv' },
    ]);
    expect(await fetchRowTitles({ k: 'list', keys: ['tv:2'] })).toHaveLength(1);
  });

  it('liste importée : clés lues sur le serveur puis fiches', async () => {
    lt.api.mockResolvedValue({ source: 'mdblist', title: 'SF', items: [{ type: 'movie', id: 1 }] });
    lt.tmdb.mockResolvedValue({ id: 1, title: 'Un' });
    expect(await importedKeys('https://mdblist.com/lists/a/b')).toEqual({ keys: ['movie:1'], title: 'SF', source: 'mdblist' });
    expect(await fetchRowTitles({ k: 'url', url: 'https://mdblist.com/lists/a/b' })).toEqual([{ id: 1, title: 'Un', media_type: 'movie' }]);
    lt.api.mockResolvedValueOnce(null);
    expect(await importedKeys('https://x.y')).toEqual({ keys: [], title: '', source: '' });
  });

  it('source en panne : liste vide', async () => {
    lt.tmdb.mockRejectedValueOnce(new Error('panne'));
    expect(await fetchRowTitles({ k: 'disc', t: 'movie', p: {} })).toEqual([]);
  });
});

describe('exports CSV', () => {
  it('découpe les cellules (guillemets, virgules)', () => {
    expect(csvCells('a,"b, c","d ""e""",')).toEqual(['a', 'b, c', 'd "e"', '']);
  });

  it('IMDb : colonne Const', () => {
    const csv = '﻿Position,Const,Created,Title\r\n1,tt0111161,2020-01-01,The Shawshank Redemption\r\n2,pas-un-id,,X\r\n';
    expect(parseCsvList(csv)).toEqual([{ imdb: 'tt0111161' }]);
  });

  it('Letterboxd : en-tête de liste sauté, Name et Year ; plafond', () => {
    const csv = 'Letterboxd list export v7\nDate,Name,Tags,URL,Description\n2024-01-01,Ma liste,,,\n\nPosition,Name,Year,URL,Description\n1,Heat,1995,https://boxd.it/x,\n2,"Paris, Texas",,https://boxd.it/y,\n3,Alien,1979,,\n';
    expect(parseCsvList(csv, 2)).toEqual([{ title: 'Heat', year: 1995 }, { title: 'Paris, Texas', year: null }]);
  });

  it('format inconnu : null', () => {
    expect(parseCsvList('a,b\n1,2')).toBeNull();
  });

  it('résout les lignes en titres TMDB, sans doublon', async () => {
    lt.tmdb.mockImplementation(async (path: string, p: Record<string, string>) => {
      if (path === 'find/tt1') return { movie_results: [{ id: 10 }], tv_results: [] };
      if (path === 'find/tt2') return { movie_results: [], tv_results: [{ id: 20 }] };
      if (path === 'find/tt3') return { movie_results: [], tv_results: [] };
      if (path === 'search/movie') return p.query === 'Heat' ? { results: [{ id: 949 }] } : { results: [] };
      throw new Error('?');
    });
    const keys = await resolveCsv([{ imdb: 'tt1' }, { imdb: 'tt2' }, { imdb: 'tt3' }, { title: 'Heat', year: 1995 }, { title: 'Rien', year: null }, { imdb: 'tt1' }]);
    expect(keys).toEqual(['movie:10', 'tv:20', 'movie:949']);
    expect(lt.tmdb).toHaveBeenCalledWith('search/movie', { query: 'Heat', primary_release_year: '1995' });
  });
});

describe('genres et règles', () => {
  it('genres films et séries', () => {
    const movie = genreChoices('movie');
    const tv = genreChoices('tv');
    expect(movie.find((g) => g.id === 878)).toBeTruthy();
    expect(tv.find((g) => g.id === 10765)).toBeTruthy();
    expect(movie.some((g) => g.id === 10765)).toBe(false);
  });

  it('paramètres discover d’une règle', () => {
    expect(ruleParams({ type: 'movie', genre: 878, from: 1980, to: 1999, rating: 7, sort: 'rating' })).toEqual({
      sort_by: 'vote_average.desc', with_genres: '878', 'primary_release_date.gte': '1980-01-01', 'primary_release_date.lte': '1999-12-31',
      'vote_average.gte': '7', 'vote_count.gte': '200',
    });
    expect(ruleParams({ type: 'tv', genre: null, from: null, to: null, rating: 0, sort: 'recent' })).toEqual({ sort_by: 'first_air_date.desc' });
    expect(ruleParams({ type: 'tv', genre: null, from: null, to: null, rating: 0, sort: 'popularity' })).toEqual({ sort_by: 'popularity.desc' });
  });
});
