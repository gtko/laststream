import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';
import { clearCache } from '../src/data/transport';
import { indexFolder, searchTmdb, tmdbRefOf } from '../src/mediaServers/folder';
import { normalizeServerUrl, setMediaHttp } from '../src/mediaServers/http';
import { apiBase, authHeaders, jellyfinEpisodes, jellyfinStreamUrl, jellyfinTitle, loginJellyfin } from '../src/mediaServers/jellyfin';
import { guessFromPath, parseNfo, titleSimilarity } from '../src/mediaServers/parseName';
import { plexEpisodes, plexStreamUrl, plexTitle, scanPlex } from '../src/mediaServers/plex';
import { addServer, findTitle, getServers, removeServer, saveIndex, setMediaStorage, setServerOrder } from '../src/mediaServers/store';
import { clearEpisodeCache, fileToStream, mediaServerStreams } from '../src/mediaServers/streams';
import type { MediaServer } from '../src/mediaServers/types';
import { clearSourceCache, loadSources, type SourceRequest } from '../src/sources/load';
import { getLaststream } from '../src/data/stream';
import type { HttpRequest } from '../src/sources/debrid/http';

const reply = (body: unknown, status = 200) => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) });

const PLEX: MediaServer = { id: 'p1', kind: 'plex', name: 'Salon', url: 'https://10-0-0-2.abc.plex.direct:32400', token: 'PLEXTOKEN', enabled: true, addedAt: 1 };
const JF: MediaServer = { id: 'j1', kind: 'jellyfin', name: 'Jellyfin maison', url: 'http://192.168.1.20:8096', token: 'JFTOKEN', userId: 'u1', enabled: true, addedAt: 2 };

beforeEach(() => {
  localStorage.clear();
  setMediaStorage(localStorage);
  clearEpisodeCache();
});

afterEach(() => {
  setMediaHttp(null);
  setMediaStorage(undefined);
  vi.unstubAllGlobals();
});

describe('noms de fichiers', () => {
  it('film : titre et année, mots de release ignorés', () => {
    expect(guessFromPath('Films/Dune.Part.Two.2024.MULTi.2160p.WEB-DL.x265-GRP.mkv')).toEqual({ type: 'movie', title: 'Dune Part Two', year: 2024 });
    expect(guessFromPath('Le Fabuleux Destin d\'Amélie Poulain (2001).mp4')).toEqual({ type: 'movie', title: 'Le Fabuleux Destin d\'Amélie Poulain', year: 2001 });
    expect(guessFromPath('2001 l odyssee de l espace 1968 1080p.mkv')).toEqual({ type: 'movie', title: '2001 l odyssee de l espace', year: 1968 });
    expect(guessFromPath('Inception (2010)/video.mkv')).toEqual({ type: 'movie', title: 'Inception', year: 2010 });
  });

  it('épisode : SxxEyy, 1x02, épisode double, titre pris au dossier', () => {
    expect(guessFromPath('Séries/Dark/Saison 1/Dark.S01E02.FRENCH.1080p.mkv')).toEqual({ type: 'tv', title: 'Dark', season: 1, episode: 2 });
    expect(guessFromPath('The Office (US) - 2x05 - Halloween.avi')).toMatchObject({ type: 'tv', season: 2, episode: 5 });
    expect(guessFromPath('Lost/S01E01E02.mkv')).toEqual({ type: 'tv', title: 'Lost', season: 1, episode: 1, episodeEnd: 2 });
    expect(guessFromPath('Doctor Who (2005)/Season 03/S03E10.mkv')).toEqual({ type: 'tv', title: 'Doctor Who', year: 2005, season: 3, episode: 10 });
  });

  it('.nfo : identifiants TMDB, IMDb, TVDB et numéro d’épisode', () => {
    expect(parseNfo('<movie><title>Dune</title><uniqueid type="tmdb">438631</uniqueid><uniqueid type="imdb" default="true">tt1160419</uniqueid></movie>'))
      .toEqual({ root: 'movie', tmdb: 438631, imdb: 'tt1160419' });
    expect(parseNfo('https://www.imdb.com/title/tt0111161/')).toEqual({ imdb: 'tt0111161' });
    expect(parseNfo('<episodedetails><season>2</season><episode>7</episode></episodedetails>')).toEqual({ root: 'episodedetails', season: 2, episode: 7 });
    expect(parseNfo('<tvshow><tvdbid>81189</tvdbid></tvshow>')).toEqual({ root: 'tvshow', tvdb: 81189 });
  });

  it('ressemblance des titres', () => {
    expect(titleSimilarity('Amelie', 'Amélie')).toBe(1);
    expect(titleSimilarity('Dune Part Two', 'Dune: Part Two')).toBe(1);
    expect(titleSimilarity('Dune', 'Dunkirk')).toBe(0);
  });

  it('lien TMDB collé à la main', () => {
    expect(tmdbRefOf('https://www.themoviedb.org/movie/438631-dune')).toBe('movie:438631');
    expect(tmdbRefOf('https://www.themoviedb.org/tv/70523-dark?language=fr')).toBe('tv:70523');
    expect(tmdbRefOf('70523', 'tv')).toBe('tv:70523');
    expect(tmdbRefOf('n’importe quoi')).toBe('');
  });

  it('adresse saisie', () => {
    expect(normalizeServerUrl('192.168.1.20:8096')).toBe('http://192.168.1.20:8096');
    expect(normalizeServerUrl('https://jf.example.org/web/index.html#!/home')).toBe('https://jf.example.org');
    expect(normalizeServerUrl('ftp://x')).toBe('');
  });
});

describe('dossiers : association aux fiches', () => {
  it('nfo d’abord, puis recherche TMDB mémorisée (une seule par série) ; le reste à associer', async () => {
    const calls: string[] = [];
    const fn = vi.fn(async (path: string, params?: Record<string, string>) => {
      calls.push(path + ' ' + (params?.query ?? ''));
      if (path === 'search/tv' && params?.query === 'Dark') return { results: [{ id: 70523, name: 'Dark', first_air_date: '2017-12-01' }] };
      if (path === 'search/movie' && params?.query === 'Amelie') return { results: [{ id: 194, title: 'Amélie', release_date: '2001-04-25' }] };
      return { results: [] };
    });
    const files = [
      { p: 'Dune (2021)/Dune.2021.mkv', s: 10 },
      { p: 'Amelie.2001.1080p.mkv', s: 20 },
      { p: 'Dark/Saison 1/Dark.S01E01.mkv' },
      { p: 'Dark/Saison 1/Dark.S01E02.mkv' },
      { p: 'Vacances 2019/IMG_0001.mp4' },
    ];
    const nfos = { 'Dune (2021)/Dune.2021.nfo': '<movie><uniqueid type="tmdb">438631</uniqueid></movie>' };
    const idx = await indexFolder(files, nfos, {}, fn);
    const byId = Object.fromEntries(idx.titles.map((x) => [x.type + ':' + x.tmdb, x]));
    expect(byId['movie:438631']!.files?.[0]!.ref).toBe('Dune (2021)/Dune.2021.mkv');
    expect(byId['movie:194']!.files?.[0]!.size).toBe(20);
    expect(Object.keys(byId['tv:70523']!.episodes ?? {})).toEqual(['1:1', '1:2']);
    expect(calls.filter((c) => c.startsWith('search/tv'))).toHaveLength(1);
    expect(idx.unmatched.map((u) => u.ref)).toEqual(['Vacances 2019/IMG_0001.mp4']);
    // Association à la main : le fichier rejoint sa fiche.
    const again = await indexFolder(files, nfos, { 'Vacances 2019/IMG_0001.mp4': 'movie:42' }, fn);
    expect(again.unmatched).toEqual([]);
    expect(again.titles.find((x) => x.tmdb === 42)?.files?.[0]!.ref).toBe('Vacances 2019/IMG_0001.mp4');
  });

  it('recherche TMDB : un titre trop différent n’est pas associé', async () => {
    const fn = async () => ({ results: [{ id: 1, title: 'Dunkirk', release_date: '2017-07-19' }] });
    expect(await searchTmdb({ type: 'movie', title: 'Dune', year: 2021 }, fn)).toBeNull();
  });
});

describe('Plex', () => {
  const movie = {
    ratingKey: '101', title: 'Dune', year: 2021, Guid: [{ id: 'imdb://tt1160419' }, { id: 'tmdb://438631' }],
    Media: [{ videoResolution: '4k', height: 2160, videoCodec: 'hevc', audioCodec: 'eac3', audioChannels: 6, bitrate: 25000, container: 'mkv', Part: [{ key: '/library/parts/55/1700000/file.mkv', file: '/data/Films/Dune.2021.mkv', size: 30e9, duration: 9_360_000 }] }],
  };

  it('fiche et fichiers', () => {
    const t = plexTitle(movie, 'movie');
    expect(t).toMatchObject({ type: 'movie', tmdb: 438631, imdb: 'tt1160419', key: '101', year: 2021 });
    expect(t?.files?.[0]).toMatchObject({ ref: '/library/parts/55/1700000/file.mkv', name: 'Dune.2021.mkv', height: 2160, codec: 'hevc', channels: '6', durationSec: 9360 });
    expect(plexTitle({ ratingKey: '9', title: 'Vidéo perso', Media: movie.Media }, 'movie')).toBeNull();
    expect(plexStreamUrl(PLEX, t!.files![0]!)).toBe(PLEX.url + '/library/parts/55/1700000/file.mkv?download=0&X-Plex-Token=PLEXTOKEN');
  });

  it('lit les bibliothèques page par page, avec le jeton en en-tête', async () => {
    const seen: HttpRequest[] = [];
    setMediaHttp(async (req) => {
      seen.push(req);
      if (req.url.endsWith('/library/sections')) return reply({ MediaContainer: { Directory: [{ key: '1', type: 'movie' }, { key: '2', type: 'show' }, { key: '3', type: 'artist' }] } });
      if (req.url.includes('/library/sections/1/all')) return reply({ MediaContainer: { Metadata: [movie] } });
      if (req.url.includes('/library/sections/2/all')) return reply({ MediaContainer: { Metadata: [{ ratingKey: '200', title: 'Dark', Guid: [{ id: 'tmdb://70523' }] }] } });
      return reply({}, 404);
    });
    const { titles } = await scanPlex(PLEX);
    expect(titles.map((x) => x.type + ':' + x.tmdb)).toEqual(['movie:438631', 'tv:70523']);
    expect(seen.every((r) => r.headers?.['X-Plex-Token'] === 'PLEXTOKEN')).toBe(true);
    expect(seen.some((r) => r.url.includes('/sections/3/'))).toBe(false);
  });

  it('épisodes à la demande', async () => {
    setMediaHttp(async () => reply({ MediaContainer: { Metadata: [{ parentIndex: 1, index: 2, Media: movie.Media }] } }));
    const eps = await plexEpisodes(PLEX, '200');
    expect(Object.keys(eps)).toEqual(['1:2']);
  });
});

describe('Jellyfin et Emby', () => {
  const item = {
    Id: 'abc', Type: 'Movie', Name: 'Amélie', ProductionYear: 2001, ProviderIds: { Tmdb: '194', Imdb: 'tt0211915' },
    MediaSources: [{ Id: 'ms1', Protocol: 'File', Path: '/media/Amelie.2001.mkv', Size: 8e9, Container: 'mkv', Bitrate: 12_000_000, RunTimeTicks: 7_320_000_000,
      MediaStreams: [{ Type: 'Video', Height: 1080, Codec: 'h264', VideoRangeType: 'SDR' }, { Type: 'Audio', Codec: 'ac3', Channels: 6, Language: 'fre', IsDefault: true }, { Type: 'Audio', Codec: 'aac', Channels: 2, Language: 'eng' }] }],
  };

  it('fiche, versions et langues audio', () => {
    const t = jellyfinTitle(item);
    expect(t).toMatchObject({ type: 'movie', tmdb: 194, imdb: 'tt0211915', year: 2001 });
    expect(t?.files?.[0]).toMatchObject({ ref: 'abc', sourceId: 'ms1', height: 1080, audio: 'ac3', channels: '6', langs: ['fr', 'en'], durationSec: 732, bitrateKbps: 12000 });
    expect(jellyfinStreamUrl(JF, t!.files![0]!)).toBe('http://192.168.1.20:8096/Videos/abc/stream.mkv?static=true&MediaSourceId=ms1&api_key=JFTOKEN&ApiKey=JFTOKEN');
    expect(apiBase('emby', 'http://nas:8096/emby/')).toBe('http://nas:8096/emby');
    expect(Object.keys(authHeaders('jellyfin', 'T'))).toEqual(['Authorization']);
    expect(Object.keys(authHeaders('emby', 'T'))).toEqual(['X-Emby-Authorization', 'X-Emby-Token']);
  });

  it('connexion : le mot de passe va au serveur, seul le jeton revient', async () => {
    const seen: HttpRequest[] = [];
    setMediaHttp(async (req) => {
      seen.push(req);
      if (req.url.endsWith('/System/Info/Public')) return reply({ ServerName: 'NAS' });
      if (req.url.endsWith('/Users/AuthenticateByName')) return JSON.parse(req.body ?? '{}').Pw === 'ok' ? reply({ AccessToken: 'TOK', User: { Id: 'u9' } }) : reply({}, 401);
      return reply({}, 404);
    });
    await expect(loginJellyfin('jellyfin', 'http://192.168.1.20:8096', 'moi', 'faux')).rejects.toThrow(/refusé/);
    expect(await loginJellyfin('jellyfin', 'http://192.168.1.20:8096', 'moi', 'ok')).toEqual({ url: 'http://192.168.1.20:8096', token: 'TOK', userId: 'u9', serverName: 'NAS' });
    expect(seen.find((r) => r.method === 'POST')?.headers?.Authorization).toMatch(/^MediaBrowser Client="Laststream"/);
  });

  it('épisodes, fichier double rangé sous les deux numéros', async () => {
    setMediaHttp(async () => reply({ Items: [{ Id: 'e1', ParentIndexNumber: 1, IndexNumber: 1, IndexNumberEnd: 2, MediaSources: item.MediaSources }] }));
    expect(Object.keys(await jellyfinEpisodes(JF, 's1'))).toEqual(['1:1', '1:2']);
  });
});

describe('liste des serveurs et sources', () => {
  it('ajout, ordre, retrait', () => {
    addServer(PLEX);
    addServer(JF);
    setServerOrder(['j1', 'p1'], []);
    expect(getServers().map((x) => x.id)).toEqual(['j1', 'p1']);
    removeServer('j1');
    expect(getServers().map((x) => x.id)).toEqual(['p1']);
  });

  it('ordre de la liste unique des Sources : réordonne et marque les serveurs rangés sous une extension', () => {
    addServer(PLEX);
    addServer(JF);
    setServerOrder(['j1', 'p1'], ['p1']);
    expect(getServers().map((x) => [x.id, !!x.afterAddons])).toEqual([['j1', false], ['p1', true]]);
    setServerOrder(['j1'], []);
    expect(getServers().map((x) => [x.id, x.afterAddons])).toEqual([['j1', undefined], ['p1', undefined]]);
    const before = localStorage.getItem('ls.mediaServers.v1');
    setServerOrder(['j1', 'p1'], []);
    expect(localStorage.getItem('ls.mediaServers.v1')).toBe(before);
  });

  it('serveur rangé sous une extension : ses fichiers passent après les addons', () => {
    const st = fileToStream({ ...JF, afterAddons: true }, { ref: 'abc', name: 'Amelie.2001.mkv', height: 1080 }, 'http://192.168.1.20:8096/Videos/abc/stream.mkv', 0);
    expect(getLaststream(st)!.score).toBeLessThan(0);
  });

  it('source d’un fichier : en tête, qualité et langues du serveur', () => {
    const st = fileToStream(JF, { ref: 'abc', sourceId: 'ms1', name: 'Amelie.2001.mkv', size: 8e9, height: 1080, codec: 'h264', audio: 'ac3', channels: '6', langs: ['fr', 'en'], container: 'mkv', bitrateKbps: 12000 }, 'http://192.168.1.20:8096/Videos/abc/stream.mkv', 0);
    const info = getLaststream(st);
    expect(info).toMatchObject({ resolution: '1080p', codec: 'AVC', languages: ['fr', 'en', 'multi'], channels: '5.1', sizeBytes: 8e9, origins: [{ kind: 'addon', name: 'Jellyfin maison' }] });
    expect(info!.score).toBeGreaterThan(4000);
    expect(st?.behaviorHints?.notWebReady).toBe(true);
    expect(st?.viaDevice).toBeUndefined();
  });

  it('cherche le film par TMDB puis IMDb, ignore les serveurs désactivés', async () => {
    addServer(PLEX);
    addServer({ ...JF, enabled: false });
    await saveIndex({ serverId: 'p1', at: Date.now(), titles: [plexTitle({ ratingKey: '1', title: 'Dune', Guid: [{ id: 'imdb://tt1160419' }], Media: [{ height: 1080, Part: [{ key: '/library/parts/1/2/file.mkv', file: 'Dune.mkv' }] }] }, 'movie')!] });
    await saveIndex({ serverId: 'j1', at: Date.now(), titles: [jellyfinTitle({ Id: 'x', Type: 'Movie', ProviderIds: { Tmdb: '438631' }, MediaSources: [{ Id: 'm' }] })!] });
    expect(await findTitle('p1', { type: 'movie', tmdb: 438631 })).toBeNull();
    const streams = await mediaServerStreams({ type: 'movie', id: '438631' }, 'tt1160419');
    expect(streams.map((x) => x.url)).toEqual([PLEX.url + '/library/parts/1/2/file.mkv?download=0&X-Plex-Token=PLEXTOKEN']);
  });

  it('les fichiers passent en tête des sources de la fiche, et restent quand lastAddon est injoignable', async () => {
    vi.stubGlobal('chrome', {});
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
    reloadSettings();
    clearCache();
    clearSourceCache();
    addServer(PLEX);
    await saveIndex({ serverId: 'p1', at: Date.now(), titles: [plexTitle({ ratingKey: '1', title: 'Film', Guid: [{ id: 'tmdb://1' }], Media: [{ height: 720, container: 'mp4', Part: [{ key: '/library/parts/1/2/file.mp4', file: 'Film.mp4' }] }] }, 'movie')!] });
    let down = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (down) throw new TypeError('Failed to fetch');
      if (url.includes('/lt/streams/status/')) return new Response(JSON.stringify({ pending: [], count: 1 }), { headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ streams: [{ name: 'Lumio\n1080p', title: 'Film.2024.MULTi.1080p.WEB-DL.x264', url: 'https://cdn.example.test/1.mkv' }] }), { headers: { 'content-type': 'application/json' } });
    }));
    const req: SourceRequest = { type: 'movie', id: '1', name: 'Film', key: 'movie:1', imdb: 'tt0000001' };
    const loaded = await loadSources(req);
    expect(loaded.views.map((v) => v.origins[0]?.name)).toEqual(['Plex · Salon', 'Lumio']);
    down = true;
    clearSourceCache();
    clearCache();
    const offline = await loadSources(req);
    expect(offline.views.map((v) => v.origins[0]?.name)).toEqual(['Plex · Salon']);
  });
});
