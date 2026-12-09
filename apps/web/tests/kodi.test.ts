// Bibliothèque Kodi (LAST-1677) : films, séries et épisodes lus par JSON-RPC avec leurs identifiants, lecture relayée par l'app.
import { afterEach, describe, expect, it } from 'vitest';
import { checkKodi, kodiStreamUrl, scanKodi } from '../src/mediaServers/kodi';
import { setMediaHttp } from '../src/mediaServers/http';
import type { HttpRequest } from '../src/sources/debrid/http';
import type { MediaServer } from '../src/mediaServers/types';

const server: MediaServer = { id: 'ms-k', kind: 'kodi', name: 'Kodi', url: 'http://192.168.1.30:8080', token: 'secret', userId: 'kodi', enabled: true, addedAt: 1 };

function fake(results: Record<string, unknown>, status = 200): HttpRequest[] {
  const calls: HttpRequest[] = [];
  setMediaHttp(async (req) => {
    calls.push(req);
    const { method } = JSON.parse(req.body ?? '{}') as { method: string };
    return { status, headers: {}, body: new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', id: 1, result: results[method] })) };
  });
  return calls;
}

afterEach(() => setMediaHttp(null));

describe('Kodi', () => {
  it('vérifie la connexion avec un ping authentifié', async () => {
    const calls = fake({ 'JSONRPC.Ping': 'pong' });
    await checkKodi(server);
    expect(calls[0]!.url).toBe('http://192.168.1.30:8080/jsonrpc');
    expect(calls[0]!.headers?.Authorization).toBe('Basic ' + btoa('kodi:secret'));
  });

  it('refuse un mauvais mot de passe', async () => {
    fake({}, 401);
    await expect(checkKodi(server)).rejects.toMatchObject({ code: 'denied' });
  });

  it('range films et épisodes par identifiant, sans recherche par nom', async () => {
    fake({
      'VideoLibrary.GetMovies': { movies: [
        { movieid: 1, title: 'Dune', year: 2021, file: 'smb://nas/Films/Dune (2021).mkv', uniqueid: { tmdb: '438631', imdb: 'tt1160419' },
          streamdetails: { video: [{ height: 2160, codec: 'hevc', hdrtype: 'hdr10' }], audio: [{ codec: 'eac3', channels: 6, language: 'fre' }, { codec: 'eac3', channels: 6, language: 'eng' }] } },
        { movieid: 2, title: 'Parties', file: 'stack://a.mkv , b.mkv', uniqueid: { tmdb: '1' } },
        { movieid: 3, title: 'Sans identifiant', file: 'D:\\Films\\x.mkv', uniqueid: {} },
      ] },
      'VideoLibrary.GetTVShows': { tvshows: [{ tvshowid: 9, title: 'Severance', uniqueid: { tmdb: '95396' } }] },
      'VideoLibrary.GetEpisodes': { episodes: [
        { tvshowid: 9, season: 1, episode: 1, file: 'D:\\Séries\\Severance\\S01E01.mkv' },
        { tvshowid: 4, season: 1, episode: 1, file: 'D:\\Autre\\S01E01.mkv' },
      ] },
    });
    const { titles } = await scanKodi(server);
    expect(titles).toHaveLength(2);
    const dune = titles[0];
    expect(dune).toMatchObject({ type: 'movie', tmdb: 438631, imdb: 'tt1160419', year: 2021 });
    expect(dune!.files?.[0]).toMatchObject({ ref: 'smb://nas/Films/Dune (2021).mkv', name: 'Dune (2021).mkv', height: 2160, codec: 'hevc', audio: 'eac3', channels: '6', langs: ['fr', 'en'], container: 'mkv', hdr: ['HDR10'] });
    expect(titles[1]).toMatchObject({ type: 'tv', tmdb: 95396 });
    expect(titles[1]!.episodes?.['1:1']![0]!.name).toBe('S01E01.mkv');
  });

  it('adresse de lecture : le chemin complet en un segment, sans mot de passe', () => {
    const url = kodiStreamUrl('http://127.0.0.1:5000/tok/', server, { ref: 'smb://nas/Films/Dune (2021).mkv', name: 'Dune (2021).mkv' });
    expect(url).toBe('http://127.0.0.1:5000/tok/dav/ms-k/smb%3A%2F%2Fnas%2FFilms%2FDune%20(2021).mkv');
    expect(url).not.toContain('secret');
  });
});
