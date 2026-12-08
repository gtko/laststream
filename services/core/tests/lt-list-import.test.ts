import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mdblistItems, parseListUrl, tmdbListItems, traktItems } from '../src/lt/list-import.js';
import { fakeLookup, fullToken, json, mockUpstream, type MockUpstream, startApp, type RunningApp, tokenFor, KEYS } from './lt-harness.js';

describe('lt/list-import : adresses', () => {
  it('reconnaît MDBList, Trakt et TMDB', () => {
    expect(parseListUrl('https://mdblist.com/lists/garycrawfordgc/latest-tv-shows')).toEqual({ kind: 'mdblist', user: 'garycrawfordgc', slug: 'latest-tv-shows' });
    expect(parseListUrl('https://www.trakt.tv/users/sp1ti/lists/reddit-top-250-2019-edition?sort=rank,asc')).toEqual({ kind: 'trakt', user: 'sp1ti', slug: 'reddit-top-250-2019-edition' });
    expect(parseListUrl('https://www.themoviedb.org/list/8136-oscars-best-picture')).toEqual({ kind: 'tmdb', id: '8136' });
  });

  it('refuse les autres services et les adresses douteuses', () => {
    expect(parseListUrl('https://letterboxd.com/dave/list/top-250/')).toBeNull();
    expect(parseListUrl('http://mdblist.com/lists/a/b')).toBeNull();
    expect(parseListUrl('pas une adresse')).toBeNull();
    expect(parseListUrl('https://mdblist.com/lists/a')).toBeNull();
    expect(parseListUrl('https://mdblist.com/lists/a%2F..%2Fx/b')).toBeNull();
    expect(parseListUrl('https://themoviedb.org/list/abc')).toBeNull();
  });
});

describe('lt/list-import : réponses', () => {
  it('MDBList : films et séries, doublons et entrées invalides écartés', () => {
    expect(mdblistItems({ movies: [{ id: 603, mediatype: 'movie' }, { id: 603, mediatype: 'movie' }, { id: 'x', mediatype: 'movie' }], shows: [{ tmdb_id: 1399, mediatype: 'show' }, null] })).toEqual([
      { type: 'movie', id: 603 },
      { type: 'tv', id: 1399 },
    ]);
    expect(mdblistItems([{ ids: { tmdb: 11 }, mediatype: 'movie' }, { id: 5, mediatype: 'episode' }])).toEqual([{ type: 'movie', id: 11 }]);
    expect(mdblistItems('rien')).toEqual([]);
  });

  it('Trakt : identifiants TMDB des films et séries', () => {
    expect(traktItems([{ type: 'movie', movie: { ids: { tmdb: 27205 } } }, { type: 'show', show: { ids: { tmdb: 1396 } } }, { type: 'person', person: {} }, 'x'])).toEqual([
      { type: 'movie', id: 27205 },
      { type: 'tv', id: 1396 },
    ]);
    expect(traktItems({})).toEqual([]);
  });

  it('TMDB : nom et titres', () => {
    expect(tmdbListItems({ name: 'Oscars', items: [{ id: 1, media_type: 'movie' }, { id: 2, media_type: 'tv' }, { id: 3 }] })).toEqual({
      title: 'Oscars',
      items: [{ type: 'movie', id: 1 }, { type: 'tv', id: 2 }],
    });
    expect(tmdbListItems(null)).toEqual({ title: '', items: [] });
  });
});

const MDB = 'https://api.mdblist.com/lists/cine/sf-80';
const TRAKT = 'https://api.trakt.tv/users/bob/lists/noir/items/movie,show';
let upstream: MockUpstream;
let app: RunningApp;

beforeAll(async () => {
  vi.stubEnv('TRAKT_CLIENT_ID', 'trakt-app-id');
  upstream = mockUpstream({
    [`${MDB}/items`]: () => json({ movies: [{ id: 78, mediatype: 'movie' }], shows: [] }),
    [TRAKT]: () => json([{ type: 'movie', movie: { ids: { tmdb: 105 } } }]),
    'https://api.themoviedb.org/3/list/8136': () => json({ name: 'Oscars', items: [{ id: 1, media_type: 'movie' }] }),
  });
  app = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
});

afterAll(async () => {
  await app.close();
  vi.unstubAllEnvs();
});

const get = (url: string, token = fullToken()): Promise<Response> => fetch(`${app.baseUrl}/${token}/lt/list-import?url=${encodeURIComponent(url)}`);

describe('lt/list-import : route', () => {
  it('importe une liste MDBList avec la clé du serveur, puis la sert depuis le cache', async () => {
    const res = await get('https://mdblist.com/lists/cine/sf-80');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ source: 'mdblist', title: '', items: [{ type: 'movie', id: 78 }] });
    const calls = upstream.callsTo(`${MDB}/items`);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.searchParams.get('apikey')).toBe(KEYS.mdblistApiKey);
    await get('https://mdblist.com/lists/cine/sf-80');
    expect(upstream.callsTo(`${MDB}/items`)).toHaveLength(1);
  });

  it('importe une liste Trakt avec l’identifiant d’application', async () => {
    const res = await get('https://trakt.tv/users/bob/lists/noir');
    expect(await res.json()).toEqual({ source: 'trakt', title: '', items: [{ type: 'movie', id: 105 }] });
    expect(upstream.callsTo(TRAKT)[0]!.headers['trakt-api-key']).toBe('trakt-app-id');
  });

  it('importe une liste TMDB', async () => {
    const res = await get('https://www.themoviedb.org/list/8136');
    expect(await res.json()).toEqual({ source: 'tmdb', title: 'Oscars', items: [{ type: 'movie', id: 1 }] });
  });

  it('refuse un service inconnu ; sans clé MDBList : 404', async () => {
    expect((await get('https://letterboxd.com/a/list/b/')).status).toBe(400);
    expect((await get('https://mdblist.com/lists/x/y', tokenFor({ tmdbToken: KEYS.tmdbToken }))).status).toBe(404);
  });
});
