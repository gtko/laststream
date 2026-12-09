// Réglages > Sources > « Ma médiathèque » (LAST-1675) : la carte des serveurs de médias doit survivre au rendu qui suit le
// chargement de la configuration du serveur (elle disparaissait au redémarrage de l'app), et guider l'ajout d'une source.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

function mockFetch(url: string): Response {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const u = new URL(url);
  if (u.pathname === '/config/schema') return json({ properties: {} });
  if (u.pathname === '/config/decode') return json({ services: {}, languages: { preferred: ['fr'], acceptVostfr: true }, sources: [] });
  return json({ error: 'not_found' }, 404);
}

const SERVERS = 'ls.mediaServers.v1';
const folder = { id: 'ms-a', kind: 'folder', name: 'Films du NAS', url: '', token: '', userId: 'f1', path: 'J:\\Films', enabled: true, addedAt: 1 };
const jelly = { id: 'ms-b', kind: 'jellyfin', name: 'Jellyfin du salon', url: 'http://192.168.1.20:8096', token: 't', enabled: true, addedAt: 2 };
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const card = () => document.querySelector('#set-p-sources') as HTMLElement;
const click = (sel: string) => (document.querySelector(sel) as HTMLElement).click();

let openSettings: () => Promise<void>;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => mockFetch(String(url))));
  window.scrollTo = () => undefined;
  location.hash = '#/settings';
  await import('../src/main');
  await settle(900);
  ({ showSettings: openSettings } = await import('../src/ui/settings.js'));
});

beforeEach(() => localStorage.removeItem(SERVERS));

describe('Ma médiathèque', () => {
  it('reste affichée après le chargement de la configuration du serveur (redémarrage de l’app)', async () => {
    localStorage.setItem(SERVERS, JSON.stringify([folder, jelly]));
    await openSettings();
    await settle(400);
    // La configuration est chargée : la page a été rendue une seconde fois.
    expect(document.querySelector('#set-la-msg')?.textContent).toContain('Configuration chargée');
    expect(card().textContent).toContain('Mes sources');
    expect(card().textContent).toContain('Films du NAS');
    expect(card().textContent).toContain('Jellyfin du salon');
    // Un second rendu complet (changement d'adresse, enregistrement…) ne l'efface pas non plus.
    await openSettings();
    await settle(400);
    expect(card().querySelectorAll('#set-sources .ms-item')).toHaveLength(2);
  });

  it('une seule liste : serveurs et extension rangés ensemble, un serveur placé sous l’extension passe après', async () => {
    localStorage.removeItem('laststream.sourcesOrder');
    localStorage.setItem(SERVERS, JSON.stringify([folder, jelly]));
    await openSettings();
    await settle(400);
    const keys = () => Array.from(document.querySelectorAll<HTMLElement>('#set-sources .src-card')).map((c) => c.dataset.srckey);
    // Une extension ajoutée depuis « Ajouter une source » arrive en bas de la même liste.
    click('[data-src-add]');
    expect(card().querySelector('[data-ms-find]')).not.toBeNull();
    click('[data-ms-add="stremio"]');
    expect(keys()).toEqual(['m:ms-a', 'm:ms-b', expect.stringMatching(/^a:new:/)]);
    const url = card().querySelector<HTMLInputElement>('.src-card:last-child [data-sf="url"]')!;
    url.value = 'https://addon.example/manifest.json';
    url.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(200);
    expect(keys()).toEqual(['m:ms-a', 'm:ms-b', 'a:https://addon.example/manifest.json']);
    // Menu « … » du second serveur : Descendre, sous l'extension.
    click('[data-ms-menu="ms-b"]');
    click('[data-ms-row="ms-b"] [data-src-down]');
    expect(keys()).toEqual(['m:ms-a', 'a:https://addon.example/manifest.json', 'm:ms-b']);
    const saved = JSON.parse(localStorage.getItem(SERVERS) || '[]');
    expect(saved.map((x: { id: string; afterAddons?: boolean }) => [x.id, !!x.afterAddons])).toEqual([['ms-a', false], ['ms-b', true]]);
    // Au clavier, sur la poignée : il remonte en tête de liste.
    const handle = card().querySelector<HTMLElement>('[data-srckey="m:ms-b"] [data-src-handle]')!;
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(keys()).toEqual(['m:ms-a', 'm:ms-b', 'a:https://addon.example/manifest.json']);
    expect(JSON.parse(localStorage.getItem(SERVERS) || '[]')[1].afterAddons).toBeUndefined();
    // L'ordre survit à un nouveau rendu de la page.
    await openSettings();
    await settle(400);
    expect(keys()[0]).toBe('m:ms-a');
    // Désactiver un serveur : la ligne est grisée.
    click('[data-ms-toggle="ms-a"]');
    expect(card().querySelector('[data-srckey="m:ms-a"]')!.classList.contains('is-off')).toBe(true);
    // Les TV : dans la même page, sous la liste.
    click('[data-src-add]');
    click('[data-ms-add="m3u"]');
    expect(document.querySelector('#tv-sources [data-box-url]')).not.toBeNull();
    localStorage.removeItem('laststream.sourcesOrder');
  });

  it('sans serveur : propose les types de sources, puis la connexion guidée à Jellyfin', async () => {
    await openSettings();
    await settle(400);
    const tiles = Array.from(card().querySelectorAll<HTMLButtonElement>('.ms-tile'));
    // Une seule grille rangée par catégories (LAST-1677) : toutes les sources, dans l'ordre des catégories.
    expect(tiles.map((t) => t.dataset.msAdd).slice(0, 7)).toEqual(['folder', 'share', 'link', 'plex', 'jellyfin', 'emby', 'kodi']);
    expect(tiles).toHaveLength(17);
    expect(Array.from(card().querySelectorAll('.ms-cat-h')).map((h) => h.textContent)).toEqual(
      ['Tes fichiers', 'Serveurs de médias', 'Stockage en ligne', 'Extensions et débrideurs', 'TV en direct']);
    // Navigateur : pas d'accès aux dossiers, la tuile l'explique au lieu de disparaître.
    expect(tiles[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(tiles[0]!.textContent).toContain('app ordinateur');
    // Une source prévue montre ce qu'elle fera au lieu d'ouvrir une connexion.
    click('[data-ms-add="gdrive"]');
    expect(card().querySelector('.ms-peek')?.textContent).toContain('Google Drive arrive bientôt.');
    click('[data-ms-peek-close]');
    expect(card().querySelector('.ms-peek')).toBeNull();
    // Débrideurs : AllDebrid se connecte depuis un navigateur ; TorBox explique pourquoi il faut une app.
    expect(card().querySelector('[data-ms-add="torbox"]')?.getAttribute('aria-disabled')).toBe('true');
    click('[data-ms-add="alldebrid"]');
    expect(card().querySelector('[data-ms-form="alldebrid"] [data-ms-pass]')).not.toBeNull();
    expect(card().querySelector('[data-ms-form="alldebrid"] a')?.getAttribute('href')).toBe('https://alldebrid.com/apikeys/');
    click('[data-ms-back]');
    // Recherche : filtre sans redessiner.
    const find = card().querySelector<HTMLInputElement>('[data-ms-find]')!;
    find.value = 'cloud';
    find.dispatchEvent(new Event('input', { bubbles: true }));
    const shown = Array.from(card().querySelectorAll<HTMLButtonElement>('.ms-tile')).filter((t) => !t.hidden).map((t) => t.dataset.msAdd);
    expect(shown).toEqual(['gdrive', 'onedrive', 'dropbox', 'pcloud', 'nextcloud']);
    find.value = '';
    find.dispatchEvent(new Event('input', { bubbles: true }));
    click('[data-ms-add="jellyfin"]');
    expect(card().querySelector('[data-ms-form="jellyfin"]')).not.toBeNull();
    expect(card().textContent).toContain('Connecter Jellyfin');
    click('[data-ms-back]');
    // Lien direct : un champ et « Lire », rien n'est ajouté à la liste.
    click('[data-ms-add="link"]');
    expect(card().querySelector('[data-ms-form="link"] [data-ms-url]')).not.toBeNull();
    click('[data-ms-back]');
    expect(card().querySelectorAll('.ms-tile')).toHaveLength(17);
  });

  it('retirer demande une confirmation', async () => {
    localStorage.setItem(SERVERS, JSON.stringify([jelly]));
    await openSettings();
    await settle(400);
    click('[data-ms-menu="ms-b"]');
    click('[data-ms-ask-remove="ms-b"]');
    expect(card().querySelector('.ms-confirm')).not.toBeNull();
    click('[data-ms-keep]');
    expect(card().querySelector('.ms-confirm')).toBeNull();
    expect(JSON.parse(localStorage.getItem(SERVERS) || '[]')).toHaveLength(1);
    click('[data-ms-menu="ms-b"]');
    click('[data-ms-ask-remove="ms-b"]');
    click('[data-ms-remove="ms-b"]');
    expect(JSON.parse(localStorage.getItem(SERVERS) || '[]')).toHaveLength(0);
    expect(card().querySelectorAll('.ms-tile')).toHaveLength(17);
  });
});
