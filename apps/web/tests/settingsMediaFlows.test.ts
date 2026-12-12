// Réglages > Sources, zone d'ajout des serveurs de médias : chaque connexion guidée (partage FTP / WebDAV / SMB, Nextcloud,
// débrideur, Kodi, Jellyfin, Plex, lien direct) ajoute le serveur et lance sa lecture ; lignes : association à la main,
// renommage, Échap. Les accès réseau et les lectures sont simulés.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaServer } from '../src/mediaServers/types';

const h = vi.hoisted(() => ({
  servers: [] as MediaServer[],
  indexes: {} as Record<string, unknown>,
  n: 0,
  synced: [] as string[],
  played: [] as string[],
}));

const INDEX = (id: string) => ({
  serverId: id, at: Date.UTC(2026, 11, 1), titles: [{ type: 'movie', title: 'A' }, { type: 'tv', title: 'B' }],
  unmatched: [{ ref: 'dossier/serie.S01E02.mkv', name: 'serie.S01E02.mkv', guess: 'S01E02' }],
});

vi.mock('../src/mediaServers/store', () => ({
  MEDIA_SERVERS_CHANGED: 'ls:media-servers-changed',
  getServers: () => h.servers,
  addServer: (s: MediaServer) => { h.servers.push(s); },
  updateServer: (id: string, patch: Partial<MediaServer>) => { const s = h.servers.find((x) => x.id === id); if (s) Object.assign(s, patch); },
  removeServer: (id: string) => { h.servers = h.servers.filter((x) => x.id !== id); },
  newServerId: () => 'ms-' + ++h.n,
  cachedIndex: (id: string) => h.indexes[id] ?? null,
  getIndex: async (id: string) => h.indexes[id] ?? null,
}));
vi.mock('../src/mediaServers/sync', () => ({
  isSyncing: () => false,
  syncServer: vi.fn(async (sv: MediaServer, onProgress?: (p: unknown) => void) => {
    onProgress?.({ serverId: sv.id, phase: 'match', done: 1, total: 2 });
    h.synced.push(sv.kind + ':' + sv.name);
    h.indexes[sv.id] = INDEX(sv.id);
    return h.indexes[sv.id];
  }),
}));
vi.mock('../src/mediaServers/folder', async (orig) => ({
  ...(await orig<typeof import('../src/mediaServers/folder')>()),
  pickFolder: vi.fn(async () => ({ id: 'f1', path: '\\\\NAS\\films', name: 'films' })),
  forgetFolder: vi.fn(async () => undefined),
}));
vi.mock('../src/mediaServers/webdav', async (orig) => ({ ...(await orig<typeof import('../src/mediaServers/webdav')>()), checkDav: vi.fn(async () => undefined) }));
vi.mock('../src/mediaServers/debridLibrary', async (orig) => ({ ...(await orig<typeof import('../src/mediaServers/debridLibrary')>()), checkDebridKey: vi.fn(async () => undefined) }));
vi.mock('../src/mediaServers/kodi', async (orig) => ({ ...(await orig<typeof import('../src/mediaServers/kodi')>()), checkKodi: vi.fn(async () => undefined) }));
vi.mock('../src/mediaServers/ftp', async (orig) => ({ ...(await orig<typeof import('../src/mediaServers/ftp')>()), scanFtp: vi.fn(async () => ({ files: [{ ref: 'a.mkv' }] })) }));
vi.mock('../src/mediaServers/jellyfin', async (orig) => ({
  ...(await orig<typeof import('../src/mediaServers/jellyfin')>()),
  loginJellyfin: vi.fn(async (_k: string, url: string) => ({ serverName: 'Jellyfin du salon', url, token: 'tok', userId: 'u1' })),
}));
vi.mock('../src/data/migration/plex', async (orig) => ({
  ...(await orig<typeof import('../src/data/migration/plex')>()),
  createPlexPin: vi.fn(async () => ({ id: 7, code: 'c', authUrl: 'https://app.plex.tv/auth#x' })),
  checkPlexPin: vi.fn(async () => 'plex-token'),
  listPlexServers: vi.fn(async () => [
    { name: 'Plex du salon', owned: true, uris: ['http://10.0.0.2:32400'], token: 's1' },
    { name: 'Plex de Paul', owned: false, uris: ['http://10.0.0.3:32400'], token: 's2' },
  ]),
}));
vi.mock('../src/mediaServers/directLink', async (orig) => ({
  ...(await orig<typeof import('../src/mediaServers/directLink')>()),
  linkDebrids: () => [],
  directStream: vi.fn(async () => ({ stream: { url: 'https://cdn.example/v.mp4' }, name: 'v.mp4' })),
}));
vi.mock('../src/ui/playLink', () => ({ playLinkStream: vi.fn(async (_s: unknown, t: { name: string }) => { h.played.push(t.name); }) }));
vi.mock('../src/ui/settings-sources', () => ({ addSource: vi.fn(), renderSources: vi.fn(), setMediaRowRenderer: vi.fn() }));
vi.mock('../src/ui/sourceCatalog', async (orig) => ({
  ...(await orig<typeof import('../src/ui/sourceCatalog')>()),
  sourceCatalog: () => [{
    id: 'all', title: 'Tout',
    items: ['share', 'nextcloud', 'link', 'plex', 'jellyfin', 'kodi', 'realdebrid'].map((id) => ({ id, name: id, desc: '', state: 'ready' })),
  }],
}));

let mod: typeof import('../src/ui/settings-media');
let detail: HTMLElement;
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const q = <T extends HTMLElement = HTMLElement>(sel: string) => detail.querySelector<T>(sel)!;
const click = (sel: string) => q(sel).click();
const fill = (sel: string, v: string) => { q<HTMLInputElement>(sel).value = v; };

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  detail = document.getElementById('detail') as HTMLElement;
  detail.hidden = false;
  vi.stubGlobal('open', vi.fn());
  mod = await import('../src/ui/settings-media');
});

beforeEach(() => {
  h.servers = []; h.indexes = {}; h.synced = []; h.played = [];
  detail.innerHTML = '<button type="button" data-src-add>Ajouter</button><div id="set-sources"></div><div id="ms-card"></div>';
  mod.mountMediaServers();
  click('[data-src-add]');
});

describe('serveurs de médias : connexions guidées', () => {
  it('partage réseau FTP : adresse, identifiant, mot de passe puis lecture', async () => {
    click('[data-ms-add="share"]');
    click('[data-ms-proto="ftp"]');
    fill('[data-ms-form="ftp"] [data-ms-url]', '192.168.1.10:21/video');
    fill('[data-ms-form="ftp"] [data-ms-user]', ' paul ');
    fill('[data-ms-form="ftp"] [data-ms-pass]', 'secret');
    click('[data-ms-login]');
    await settle();
    expect(h.servers[0]).toMatchObject({ kind: 'ftp', name: '192.168.1.10', userId: 'paul', token: 'secret' });
    expect(h.synced).toEqual(['ftp:192.168.1.10']);
    expect(q('#ms-msg').textContent).toContain('1 film(s) et 1 série(s)');
  });

  it('partage SMB : choisi comme un dossier', async () => {
    click('[data-ms-add="share"]');
    click('[data-ms-proto="smb"]');
    click('[data-ms-login]');
    await settle();
    expect(h.servers[0]).toMatchObject({ kind: 'folder', name: 'films', userId: 'f1' });
  });

  it('Nextcloud : identifiant et mot de passe exigés, puis ajout', async () => {
    click('[data-ms-add="nextcloud"]');
    fill('[data-ms-form] [data-ms-url]', 'https://cloud.exemple.fr');
    click('[data-ms-login]');
    await settle();
    expect(q('#ms-msg').textContent).toContain('Indique ton nom d’utilisateur.');
    fill('[data-ms-form] [data-ms-user]', 'paul');
    fill('[data-ms-form] [data-ms-pass]', 'pw');
    click('[data-ms-login]');
    await settle();
    expect(h.servers[0]).toMatchObject({ kind: 'webdav', dav: 'nextcloud', name: 'Nextcloud', userId: 'paul' });
  });

  it('débrideur : clé d’API, un même compte refusé en double', async () => {
    click('[data-ms-add="realdebrid"]');
    fill('[data-ms-form] [data-ms-pass]', 'KEY');
    click('[data-ms-login]');
    await settle();
    expect(h.servers[0]).toMatchObject({ kind: 'debrid', debrid: 'realdebrid', token: 'KEY' });
    click('[data-src-add]');
    click('[data-ms-add="realdebrid"]');
    fill('[data-ms-form] [data-ms-pass]', 'KEY');
    click('[data-ms-login]');
    await settle();
    expect(h.servers).toHaveLength(1);
    expect(q('#ms-msg').textContent).toContain('déjà dans la liste');
  });

  it('Kodi et Jellyfin : adresse du serveur puis ajout', async () => {
    click('[data-ms-add="kodi"]');
    fill('[data-ms-form] [data-ms-url]', 'http://192.168.1.30:8080');
    click('[data-ms-login]');
    await settle();
    expect(h.servers[0]).toMatchObject({ kind: 'kodi', name: 'Kodi (192.168.1.30:8080)', userId: 'kodi' });
    click('[data-src-add]');
    click('[data-ms-add="jellyfin"]');
    fill('[data-ms-form] [data-ms-url]', 'http://192.168.1.20:8096');
    fill('[data-ms-form] [data-ms-user]', 'paul');
    click('[data-ms-login]');
    await settle();
    expect(h.servers[1]).toMatchObject({ kind: 'jellyfin', name: 'Jellyfin du salon', token: 'tok', userId: 'u1' });
  });

  it('lien direct : lu tout de suite, rien n’est ajouté', async () => {
    click('[data-ms-add="link"]');
    fill('[data-ms-form="link"] [data-ms-url]', 'https://cdn.example/v.mp4');
    click('[data-ms-login]');
    await settle(80);
    expect(h.played).toEqual(['v.mp4']);
    expect(h.servers).toHaveLength(0);
    expect(q<HTMLButtonElement>('[data-ms-form="link"] [data-ms-login]').disabled).toBe(false);
  });

  it('Plex : autorisation, choix du serveur parmi ceux du compte', async () => {
    click('[data-ms-add="plex"]');
    await vi.waitFor(() => expect(detail.querySelectorAll('[data-ms-plex-pick]')).toHaveLength(2), { timeout: 4000, interval: 50 });
    expect(q('.ms-flow').textContent).toContain('Partagé avec toi');
    click('[data-ms-plex-pick="1"]');
    await settle();
    expect(h.servers[0]).toMatchObject({ kind: 'plex', name: 'Plex de Paul', url: 'http://10.0.0.3:32400', token: 's2' });
  }, 8000);
});

describe('serveurs de médias : lignes de la liste', () => {
  const addRow = async () => {
    h.servers.push({ id: 'ms-x', kind: 'folder', name: 'Films', url: '', token: '', userId: 'f9', path: '/films', enabled: true, addedAt: 1 });
    h.indexes['ms-x'] = INDEX('ms-x');
    detail.querySelector('#set-sources')!.innerHTML = '<div data-ms-row="ms-x"></div>';
    window.dispatchEvent(new Event('ls:media-servers-changed'));
    await settle();
  };

  it('fichiers non reconnus : associés à la main par un lien TMDB', async () => {
    await addRow();
    expect(q('[data-ms-row="ms-x"]').textContent).toContain('1 film(s) · 1 série(s)');
    click('[data-ms-unmatched="ms-x"]');
    const input = q<HTMLInputElement>('[data-ms-assign="ms-x"]');
    input.value = 'https://www.themoviedb.org/tv/1399';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(h.servers[0]!.overrides).toEqual({ 'dossier/serie.S01E02.mkv': 'tv:1399' });
    expect(h.synced).toEqual(['folder:Films']);
  });

  it('renommer depuis le menu, Entrée valide ; Échap ferme le menu', async () => {
    await addRow();
    click('[data-ms-menu="ms-x"]');
    click('[data-ms-rename-start="ms-x"]');
    const inp = q<HTMLInputElement>('[data-ms-rename="ms-x"]');
    expect(document.activeElement).toBe(inp);
    inp.value = '  Films du NAS ';
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(h.servers[0]!.name).toBe('Films du NAS');
    window.dispatchEvent(new Event('ls:media-servers-changed'));
    click('[data-ms-menu="ms-x"]');
    expect(q('[data-ms-row="ms-x"] .ep-menu').hidden).toBe(false);
    q('[data-ms-row="ms-x"] .ep-menu button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(q('[data-ms-row="ms-x"] .ep-menu').hidden).toBe(true);
    expect(document.activeElement).toBe(q('[data-ms-menu="ms-x"]'));
  });
});
