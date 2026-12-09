// Bibliothèque d'un débrideur comme source de « Ma médiathèque » (LAST-1677) : liste des torrents terminés, chemins lisibles,
// références de fichier gardées après la reconnaissance, lien débloqué à la demande.
import { afterEach, describe, expect, it } from 'vitest';
import { clearDebridLinks, debridLink, scanDebrid, setDebridLibDeps, withDebridRefs } from '../src/mediaServers/debridLibrary';
import type { HttpRequest, HttpResponse } from '../src/sources/debrid/http';
import type { MediaServer } from '../src/mediaServers/types';

const reply = (body: unknown, status = 200): HttpResponse => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) });

function fake(routes: Record<string, (req: HttpRequest) => unknown>): { calls: HttpRequest[] } {
  const calls: HttpRequest[] = [];
  setDebridLibDeps({
    sleep: () => Promise.resolve(),
    http: async (req) => {
      calls.push(req);
      const path = new URL(req.url).pathname;
      const hit = Object.keys(routes).find((k) => path.endsWith(k));
      return hit ? reply(routes[hit]!(req)) : reply({ error: 'unknown' }, 404);
    },
  });
  return { calls };
}

const server = (debrid: MediaServer['debrid']): MediaServer => ({ id: 'ms-d', kind: 'debrid', debrid, name: 'x', url: '', token: 'KEY', enabled: true, addedAt: 1 });

afterEach(() => { setDebridLibDeps(null); clearDebridLinks(); });

describe('bibliothèque Real-Debrid', () => {
  it('liste les torrents terminés et relie chaque fichier choisi à son lien', async () => {
    const { calls } = fake({
      '/torrents': () => [
        { id: 'A', filename: 'Dune.Part.Two.2024.1080p.mkv', status: 'downloaded' },
        { id: 'B', filename: 'The.Bear.S02.1080p', status: 'downloaded' },
        { id: 'C', filename: 'En.cours', status: 'downloading' },
      ],
      '/torrents/info/A': () => ({ filename: 'Dune.Part.Two.2024.1080p.mkv', files: [{ id: 1, path: '/Dune.Part.Two.2024.1080p.mkv', bytes: 9, selected: 1 }], links: ['https://real-debrid.com/d/AAA'] }),
      '/torrents/info/B': () => ({
        filename: 'The.Bear.S02.1080p',
        files: [{ id: 1, path: '/The.Bear.S02E01.mkv', bytes: 5, selected: 1 }, { id: 2, path: '/sample.txt', bytes: 1, selected: 0 }, { id: 3, path: '/The.Bear.S02E02.mkv', bytes: 6, selected: 1 }],
        links: ['https://real-debrid.com/d/B1', 'https://real-debrid.com/d/B2'],
      }),
    });
    const files = await scanDebrid(server('realdebrid'));
    expect(files).toEqual([
      { p: 'Dune.Part.Two.2024.1080p.mkv', ref: 'https://real-debrid.com/d/AAA', s: 9 },
      { p: 'The.Bear.S02.1080p/The.Bear.S02E01.mkv', ref: 'https://real-debrid.com/d/B1', s: 5 },
      { p: 'The.Bear.S02.1080p/The.Bear.S02E02.mkv', ref: 'https://real-debrid.com/d/B2', s: 6 },
    ]);
    // Torrent en cours : jamais ouvert. Clé : en-tête seulement, jamais dans l'adresse.
    expect(calls.some((c) => c.url.includes('/info/C'))).toBe(false);
    expect(calls.every((c) => c.headers?.Authorization === 'Bearer KEY' && !c.url.includes('KEY'))).toBe(true);
    // Lecture seule : aucun ajout ni suppression au compte.
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('débloque le lien à la demande, une seule fois', async () => {
    const { calls } = fake({ '/unrestrict/link': () => ({ download: 'https://abc.download.real-debrid.com/d/X/film.mkv' }) });
    const sv = server('realdebrid');
    const file = { ref: 'https://real-debrid.com/d/AAA', name: 'film.mkv' };
    expect(await debridLink(sv, file)).toBe('https://abc.download.real-debrid.com/d/X/film.mkv');
    expect(await debridLink(sv, file)).toBe('https://abc.download.real-debrid.com/d/X/film.mkv');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toBe('link=' + encodeURIComponent('https://real-debrid.com/d/AAA'));
  });

  it('un refus donne un lien vide (la source n’est pas proposée)', async () => {
    fake({});
    expect(await debridLink(server('realdebrid'), { ref: 'https://real-debrid.com/d/Z', name: 'z.mkv' })).toBe('');
  });
});

describe('bibliothèque TorBox et AllDebrid', () => {
  it('TorBox : fichiers des torrents terminés, référence torrent:fichier', async () => {
    fake({
      '/torrents/mylist': () => ({ success: true, data: [
        { id: 7, name: 'Severance.S01', download_finished: true, files: [{ id: 0, name: 'Severance.S01/Severance.S01E01.mkv', size: 3 }, { id: 1, name: 'Severance.S01/info.nfo', size: 1 }] },
        { id: 8, name: 'Pas.fini', download_finished: false, download_present: false, files: [{ id: 0, name: 'Pas.fini/a.mkv', size: 1 }] },
      ] }),
    });
    expect(await scanDebrid(server('torbox'))).toEqual([{ p: 'Severance.S01/Severance.S01E01.mkv', ref: '7:0', s: 3 }]);
  });

  it('AllDebrid : arbre de fichiers des magnets prêts', async () => {
    fake({
      '/v4.1/magnet/status': () => ({ status: 'success', data: { magnets: [{ id: 11, filename: 'Oppenheimer.2023.mkv', statusCode: 4 }, { id: 12, filename: 'x', statusCode: 1 }] } }),
      '/v4/magnet/files': (req) => {
        expect(req.body).toBe('id%5B%5D=11');
        return { status: 'success', data: { magnets: [{ id: '11', files: [{ n: 'Oppenheimer.2023.mkv', s: 42, l: 'https://alldebrid.com/f/OPP' }] }] } };
      },
    });
    expect(await scanDebrid(server('alldebrid'))).toEqual([{ p: 'Oppenheimer.2023.mkv', ref: 'https://alldebrid.com/f/OPP', s: 42 }]);
  });
});

it('après la reconnaissance, chaque fichier porte la référence du débrideur', () => {
  const titles = withDebridRefs([
    { type: 'movie', tmdb: 1, title: 'Dune', key: 'Dune.mkv', files: [{ ref: 'Dune.mkv', name: 'Dune.mkv' }] },
    { type: 'tv', tmdb: 2, title: 'The Bear', key: 'Bear', episodes: { '2:1': [{ ref: 'Bear/E01.mkv', name: 'E01.mkv' }] } },
  ], [{ p: 'Dune.mkv', ref: 'https://real-debrid.com/d/1' }, { p: 'Bear/E01.mkv', ref: 'https://real-debrid.com/d/2' }]);
  expect(titles[0]!.files?.[0]!.ref).toBe('https://real-debrid.com/d/1');
  expect(titles[1]!.episodes?.['2:1']![0]!.ref).toBe('https://real-debrid.com/d/2');
});
