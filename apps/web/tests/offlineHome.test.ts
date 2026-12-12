import { describe, expect, it } from 'vitest';
import { isLocalAddress, worksOffline } from '../src/mediaServers/local';
import { downloadEntries, libraryEntries, toPlayCard } from '../src/ui/offlineEntries';
import type { DownloadItem } from '../src/downloads/types';

/* Plus d'internet : l'accueil ne montre que ce qui se lit encore (téléchargements, médiathèque de la maison). */
describe('serveurs joignables sans internet', () => {
  it('reconnaît les adresses du réseau de la maison', () => {
    for (const u of ['http://192.168.1.20:32400', 'http://10.0.0.5:8096', 'http://172.20.1.2', 'http://localhost:8096', 'http://127.0.0.1:9000',
      'http://nas.local:5000', 'http://diskstation:5000', 'http://[fe80::1]:8096', 'http://box.lan', 'http://nas.home.arpa']) {
      expect(isLocalAddress(u), u).toBe(true);
    }
    for (const u of ['https://plex.example.com', 'http://8.8.8.8', 'http://172.32.0.1', 'https://[2001:db8::1]', 'pas une adresse', '']) {
      expect(isLocalAddress(u), u).toBe(false);
    }
  });

  it('dossier oui, débrideur non, serveur selon ses adresses, désactivé jamais', () => {
    expect(worksOffline({ kind: 'folder', url: '', enabled: true })).toBe(true);
    expect(worksOffline({ kind: 'debrid', url: 'http://192.168.1.2', enabled: true })).toBe(false);
    expect(worksOffline({ kind: 'jellyfin', url: 'https://jf.example.com', enabled: true })).toBe(false);
    expect(worksOffline({ kind: 'plex', url: 'https://1-2-3-4.abc.plex.direct:32400', uris: ['http://192.168.1.9:32400'], enabled: true })).toBe(true);
    expect(worksOffline({ kind: 'folder', url: '', enabled: false })).toBe(false);
  });
});

const dl = (o: Partial<DownloadItem>): DownloadItem => ({
  id: o.metaId ?? 'x', metaId: 'movie:1', title: 'Titre', source: { copies: [] }, state: 'done', bytesDone: 1, attempts: 0, createdAt: 0, updatedAt: 0, ...o,
});

describe('accueil hors connexion', () => {
  it('garde seulement les téléchargements terminés, les plus récents d’abord', () => {
    const out = downloadEntries([
      dl({ metaId: 'movie:1', title: 'Ancien', updatedAt: 1 }),
      dl({ metaId: 'tv:2', title: 'Série', season: 1, episode: 5, updatedAt: 3 }),
      dl({ metaId: 'movie:3', title: 'En cours', state: 'running', updatedAt: 9 }),
    ]);
    expect(out.map((e) => e.key)).toEqual(['tv:2', 'movie:1']);
    expect(out[0]).toMatchObject({ type: 'tv', id: '2', season: 1, episode: 5 });
  });

  it('médiathèque : titres reconnus, sans ceux déjà téléchargés, série reprise à son épisode', () => {
    const out = libraryEntries([
      { type: 'movie', tmdb: 550, title: 'Fight Club', year: 1999, key: 'a' },
      { type: 'movie', title: 'Inconnu', key: 'b' },
      { type: 'tv', tmdb: 1399, title: 'Game of Thrones', key: 'c' },
      { type: 'movie', tmdb: 1, title: 'Déjà là', key: 'd' },
    ], new Set(['movie:1']), (k) => (k === 'tv:1399' ? { season: 3, episode: 9 } as never : null));
    expect(out.map((e) => e.key)).toEqual(['movie:550', 'tv:1399']);
    expect(out[1]).toMatchObject({ season: 3, episode: 9 });
  });

  it('les cartes lancent la lecture au lieu d’ouvrir la fiche', () => {
    const html = toPlayCard('<div role="button" class="card tile" data-open="movie:1" data-tile="movie:1">', 3);
    expect(html).toContain('data-offline-play="3"');
    expect(html).not.toContain('data-open=');
    expect(html).toContain('data-tile="movie:1"');
    const top = toPlayCard('<div data-open="m" aria-label="Film, Top 10 cette semaine, numéro 2"><span class="rib-top" aria-hidden="true"><b>TOP</b><i>2</i></span><img></div>', 0, 'Top 10 cette semaine, numéro 2');
    expect(top).toBe('<div data-offline-play="0" aria-label="Film"><img></div>');
  });
});
