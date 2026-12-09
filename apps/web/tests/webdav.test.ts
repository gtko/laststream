// Partages WebDAV (LAST-1677) : adresse du dossier selon la variante, lecture du multistatus, parcours du partage.
import { afterEach, describe, expect, it } from 'vitest';
import { davBase, davStreamUrl, parseMultistatus, scanDav, setDavHttp } from '../src/mediaServers/webdav';
import type { HttpRequest } from '../src/sources/debrid/http';
import type { MediaServer } from '../src/mediaServers/types';

afterEach(() => setDavHttp(null));

const ms = (base: string, items: { href: string; dir?: boolean; size?: number }[]) => '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' +
  items.map((x) => '<d:response><d:href>' + base + x.href + '</d:href><d:propstat><d:prop><d:resourcetype>' + (x.dir ? '<d:collection/>' : '') + '</d:resourcetype>' +
    (x.size ? '<d:getcontentlength>' + x.size + '</d:getcontentlength>' : '') + '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join('') + '</d:multistatus>';

describe('WebDAV', () => {
  it('adresse du dossier selon la variante', () => {
    expect(davBase('nextcloud', { url: 'cloud.exemple.fr', user: 'alex' })).toBe('https://cloud.exemple.fr/remote.php/dav/files/alex/');
    expect(davBase('nextcloud', { url: 'https://exemple.fr/nextcloud/index.php/apps/files', user: 'a b' })).toBe('https://exemple.fr/nextcloud/remote.php/dav/files/a%20b/');
    expect(davBase('nextcloud', { url: 'https://cloud.exemple.fr/remote.php/dav/files/alex/Films' })).toBe('https://cloud.exemple.fr/remote.php/dav/files/alex/Films/');
    expect(davBase('nextcloud', { url: 'https://cloud.exemple.fr', user: '' })).toBe('');
    expect(davBase('pcloud', { region: 'eu' })).toBe('https://ewebdav.pcloud.com/');
    expect(davBase('pcloud', { region: 'us' })).toBe('https://webdav.pcloud.com/');
    expect(davBase('webdav', { url: 'nas.local:5005/video' })).toBe('http://nas.local:5005/video/');
    expect(davBase('webdav', { url: 'https://u:p@nas.local/video' })).toBe('');
    expect(davBase('webdav', { url: 'ftp://nas.local/' })).toBe('');
  });

  it('multistatus : préfixes quelconques, adresses encodées, dossiers et tailles', () => {
    const xml = '<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/Films/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>' +
      '<D:response><D:href>https://nas/dav/Films/Dune%20(2021).mkv</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>1234</D:getcontentlength></D:prop></D:propstat></D:response></D:multistatus>';
    expect(parseMultistatus(xml)).toEqual([{ path: '/dav/Films/', dir: true }, { path: '/dav/Films/Dune (2021).mkv', dir: false, size: 1234 }]);
    expect(parseMultistatus('pas du xml')).toEqual([]);
  });

  it('parcourt le partage dossier par dossier, ignore les fichiers cachés, lit les .nfo, envoie l’authentification', async () => {
    const calls: HttpRequest[] = [];
    const root = '/remote.php/dav/files/alex/';
    setDavHttp(async (req) => {
      calls.push(req);
      const path = decodeURIComponent(new URL(req.url).pathname);
      const text = (s: string, status = 207) => ({ status, headers: {}, body: new TextEncoder().encode(s) });
      if (req.method === 'GET') return text('<movie><tmdbid>438631</tmdbid></movie>', 200);
      if (path === root) return text(ms(root, [{ href: '', dir: true }, { href: 'Films/', dir: true }, { href: '@eaDir/', dir: true }, { href: '.cache/', dir: true }, { href: 'notes.txt', size: 3 }]));
      if (path === root + 'Films/') return text(ms(root, [{ href: 'Films/', dir: true }, { href: 'Films/Dune%20(2021).mkv', size: 99 }, { href: 'Films/Dune%20(2021).nfo', size: 9 }]));
      return text('', 404);
    });
    const server = { url: 'https://cloud.exemple.fr' + root, userId: 'alex', token: 'mdp' };
    const { files, nfos } = await scanDav(server);
    expect(files).toEqual([{ p: 'Films/Dune (2021).mkv', s: 99 }]);
    expect(Object.keys(nfos)).toEqual(['Films/Dune (2021).nfo']);
    expect(calls.filter((c) => c.method === 'PROPFIND').map((c) => decodeURIComponent(new URL(c.url).pathname))).toEqual([root, root + 'Films/']);
    expect(calls[0]!.headers?.Authorization).toBe('Basic ' + btoa('alex:mdp'));
    expect(calls[0]!.headers?.Depth).toBe('1');
  });

  it('refus du partage : message clair', async () => {
    setDavHttp(async () => ({ status: 401, headers: {}, body: new Uint8Array() }));
    await expect(scanDav({ url: 'https://nas/dav/', userId: 'a', token: 'b' })).rejects.toThrow(/refusé/);
  });

  it('lecture par le relais local : jamais de mot de passe dans l’adresse', () => {
    const sv: MediaServer = { id: 'ms-x', kind: 'webdav', dav: 'nextcloud', name: 'Nextcloud', url: 'https://cloud/remote.php/dav/files/a/', token: 'secret', userId: 'a', enabled: true, addedAt: 1 };
    const url = davStreamUrl('http://127.0.0.1:5000/tok', sv, { ref: 'Films/Dune (2021).mkv', name: 'Dune (2021).mkv' });
    expect(url).toBe('http://127.0.0.1:5000/tok/dav/ms-x/Films/Dune%20(2021).mkv');
    expect(url).not.toContain('secret');
  });
});
