import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalize, parseMusicTitle, parseTracks, pickAlbums, previewUrl, type MusicTitle } from '../src/lt/music.js';
import { fakeLookup, json, mockUpstream, type MockUpstream, type RunningApp, startApp, tokenFor } from './lt-harness.js';

const DRIVE: MusicTitle = { type: 'movie', tmdbId: 64690, season: 0, episode: 0, name: 'Drive', original: 'Drive', year: 2011, country: 'FR' };

const album = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  wrapperType: 'collection',
  collectionId: id,
  collectionName: name,
  artistName: 'Various Artists',
  collectionViewUrl: `https://music.apple.com/fr/album/x/${id}?uo=4`,
  artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg',
  releaseDate: '2011-09-27T07:00:00Z',
  primaryGenreName: 'Soundtrack',
  ...extra,
});

const song = (id: number, name: string, artist: string, n: number, disc = 1) => ({
  wrapperType: 'track',
  kind: 'song',
  trackId: id,
  trackName: name,
  artistName: artist,
  trackViewUrl: `https://music.apple.com/fr/album/x/1?i=${id}&uo=4`,
  trackNumber: n,
  discNumber: disc,
  trackTimeMillis: 240_500,
  previewUrl: `https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/${id}.m4a`,
});

describe('normalize', () => {
  it('ignore accents, casse et ponctuation', () => {
    expect(normalize('Amélie : Le Fabuleux Destin')).toBe('amelie le fabuleux destin');
    expect(normalize('Fast & Furious')).toBe('fast and furious');
  });
});

describe('pickAlbums', () => {
  it('garde la bande originale du film, pas un homonyme ni une autre année', () => {
    const picked = pickAlbums(
      {
        results: [
          album(1, 'Drive (Original Motion Picture Soundtrack)'),
          album(2, 'Drive', { primaryGenreName: 'Rock' }),
          album(3, 'Test Drive (Original Soundtrack)', { releaseDate: '1990-01-01T00:00:00Z' }),
          album(4, 'Drive (Original Motion Picture Soundtrack)', { releaseDate: '1997-01-01T00:00:00Z' }),
          { wrapperType: 'track', collectionId: 5, collectionName: 'Drive soundtrack' },
        ],
      },
      DRIVE,
    );
    expect(picked.map((p) => p.id)).toEqual([1]);
    expect(picked[0]?.album.url).toBe('https://music.apple.com/fr/album/x/1');
    expect(picked[0]?.album.artwork).toContain('200x200bb');
  });

  it('accepte le titre d’origine', () => {
    const amelie: MusicTitle = { ...DRIVE, name: 'Le Fabuleux Destin d’Amélie Poulain', original: 'Amélie', year: 2001 };
    const picked = pickAlbums({ results: [album(9, 'Amélie (Original Soundtrack)', { releaseDate: '2001-04-20T00:00:00Z' })] }, amelie);
    expect(picked).toHaveLength(1);
  });

  it('réponse illisible : aucun album', () => {
    expect(pickAlbums(null, DRIVE)).toEqual([]);
    expect(pickAlbums({ results: 'x' }, DRIVE)).toEqual([]);
  });
});

describe('parseTracks', () => {
  it('trie par disque et piste, garde seulement les chansons', () => {
    const tracks = parseTracks(
      { results: [album(1, 'Drive (OST)'), song(12, 'A Real Hero', 'College', 2), song(11, 'Nightcall', 'Kavinsky', 1), song(21, 'Bonus', 'X', 1, 2), { wrapperType: 'track', kind: 'music-video', trackId: 3, trackName: 'Clip' }] },
      0,
    );
    expect(tracks.map((t) => t.title)).toEqual(['Nightcall', 'A Real Hero', 'Bonus']);
    expect(tracks[0]).toMatchObject({ trackId: 'am:11', artist: 'Kavinsky', seconds: 241, url: 'https://music.apple.com/fr/album/x/1?i=11', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/11.m4a' });
  });
});

describe('previewUrl', () => {
  it('accepte seulement les extraits d’Apple en https', () => {
    expect(previewUrl('https://audio-ssl.itunes.apple.com/a.m4a')).toBe('https://audio-ssl.itunes.apple.com/a.m4a');
    expect(previewUrl('https://is1-ssl.mzstatic.com/a.m4a')).not.toBeNull();
    expect(previewUrl('http://audio-ssl.itunes.apple.com/a.m4a')).toBeNull();
    expect(previewUrl('https://audio-ssl.itunes.apple.com.evil.example/a.m4a')).toBeNull();
    expect(previewUrl('https://u:p@audio-ssl.itunes.apple.com/a.m4a')).toBeNull();
    expect(previewUrl(42)).toBeNull();
  });
});

describe('parseMusicTitle', () => {
  it('lit un épisode', () => {
    expect(parseMusicTitle('tv', '66732', { q: 'Stranger Things', s: '4', e: '9', y: '2016', country: 'fr' })).toMatchObject({ season: 4, episode: 9, country: 'FR', year: 2016 });
  });
  it('refuse un identifiant ou un type invalide, ou un titre vide', () => {
    expect(() => parseMusicTitle('person', '1', { q: 'x' })).toThrow();
    expect(() => parseMusicTitle('movie', 'abc', { q: 'x' })).toThrow();
    expect(() => parseMusicTitle('movie', '1', {})).toThrow();
  });
});

describe('routes /music', () => {
  let upstream: MockUpstream;
  let app: RunningApp;
  const config = tokenFor({});
  beforeAll(async () => {
    upstream = mockUpstream({
      'https://itunes.apple.com/search': () => json({ resultCount: 1, results: [album(1, 'Drive (Original Motion Picture Soundtrack)')] }),
      'https://itunes.apple.com/lookup': () => json({ results: [album(1, 'Drive'), song(11, 'Nightcall', 'Kavinsky', 1)] }),
      'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/11.m4a': () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
    });
    app = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
  });
  afterAll(async () => {
    await app.close();
  });

  it('renvoie la bande originale avec ses extraits', async () => {
    const res = await fetch(`${app.baseUrl}/${config}/lt/music/movie/64690?q=Drive&y=2011&country=fr`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { albums: unknown[]; tracks: { title: string; preview: string }[] };
    expect(body.albums).toHaveLength(1);
    expect(body.tracks.map((t) => t.title)).toEqual(['Nightcall']);
    const preview = await fetch(`${app.baseUrl}/${config}/lt/music/preview?u=${encodeURIComponent(body.tracks[0]?.preview ?? '')}`);
    expect(preview.status).toBe(200);
    expect(new Uint8Array(await preview.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('refuse un extrait hors Apple', async () => {
    const res = await fetch(`${app.baseUrl}/${config}/lt/music/preview?u=${encodeURIComponent('https://example.com/a.m4a')}`);
    expect(res.status).toBe(400);
  });

  it('400 sans titre', async () => {
    const res = await fetch(`${app.baseUrl}/${config}/lt/music/movie/1`);
    expect(res.status).toBe(400);
  });
});
