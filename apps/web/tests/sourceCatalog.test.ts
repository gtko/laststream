import { describe, expect, it } from 'vitest';
import { BRAND_LOGOS } from '../src/ui/brandLogos.js';
import { logoOf, soonDetail, sourceCatalog } from '../src/ui/sourceCatalog.js';

const flat = (p: string) => sourceCatalog(p).flatMap((c) => c.items);
const byId = (p: string, id: string) => flat(p).find((x) => x.id === id);

describe('catalogue « Que veux-tu ajouter ? » (LAST-1677)', () => {
  it('range toutes les sources demandées, sans doublon', () => {
    const ids = flat('web').map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['folder', 'share', 'link', 'plex', 'jellyfin', 'emby', 'kodi', 'gdrive', 'onedrive', 'dropbox', 'pcloud', 'nextcloud',
      'stremio', 'realdebrid', 'alldebrid', 'torbox', 'm3u', 'navidrome', 'audiobookshelf']) expect(ids).toContain(id);
  });

  it('ne cache rien : une source impossible ici reste listée avec sa raison', () => {
    const web = byId('web', 'folder');
    expect(web?.state).toBe('off');
    expect(web?.note).toMatch(/app ordinateur/);
    expect(byId('shell', 'folder')?.state).toBe('ready');
    expect(byId('android-app', 'folder')?.state).toBe('off');
  });

  it('WebDAV (partage, Nextcloud, pCloud) : prêt dans l’app ordinateur, expliqué ailleurs', () => {
    for (const id of ['share', 'nextcloud', 'pcloud']) {
      expect(byId('shell', id)?.state).toBe('ready');
      expect(byId('web', id)?.state).toBe('off');
      expect(byId('web', id)?.note).toMatch(/app ordinateur/);
    }
  });

  it('débrideurs : AllDebrid partout, Real-Debrid et TorBox dans les apps (CORS fermé)', () => {
    for (const p of ['web', 'web-android', 'ios', 'shell', 'android-app']) expect(byId(p, 'alldebrid')?.state).toBe('ready');
    for (const id of ['realdebrid', 'torbox']) {
      expect(byId('shell', id)?.state).toBe('ready');
      expect(byId('android-app', id)?.state).toBe('ready');
      expect(byId('web', id)?.state).toBe('off');
      expect(byId('web', id)?.note).toMatch(/Android/);
    }
  });

  it('Stremio est visible et utilisable partout', () => {
    for (const p of ['web', 'web-android', 'ios', 'shell', 'android-app']) expect(byId(p, 'stremio')?.state).toBe('ready');
  });

  it('chaque source « bientôt » dit ce qu’elle fera', () => {
    for (const it of flat('web').filter((x) => x.state === 'soon')) expect(soonDetail(it.id)).not.toBe('');
  });

  it('chaque source a un logo ; les marques ont le leur, OneDrive un pictogramme générique', () => {
    for (const it of flat('shell')) expect(logoOf(it.id)).toMatch(/^<(svg|img) /);
    for (const id of ['plex', 'jellyfin', 'emby', 'stremio', 'gdrive', 'dropbox', 'pcloud', 'nextcloud', 'kodi', 'realdebrid', 'alldebrid', 'torbox', 'navidrome', 'audiobookshelf']) {
      expect(BRAND_LOGOS[id]).toBeTruthy();
    }
    expect(BRAND_LOGOS.onedrive).toBeUndefined();
  });
});
