// Page d'un catalogue d'addon (#/addon/<slug>/<type>/<catalogue>) ouverte par le routeur : grille et compteur, tri local,
// genre, recherche, catalogue « recherche seule », erreur avec « Réessayer », catalogue vide, catalogue retiré.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddonCatalogEntry, CatalogPage } from '../src/data/addonCatalog';

const pages = vi.hoisted(() => ({ next: [] as unknown[], calls: [] as unknown[] }));
vi.mock('../src/data/addonCatalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/addonCatalog')>();
  return {
    ...actual,
    fetchCatalogPage: vi.fn(async (_e: unknown, _c: unknown, extra: unknown) => {
      pages.calls.push(extra);
      return (pages.next.shift() ?? { metas: [] }) as CatalogPage;
    }),
  };
});

const KEY = 'https://addon.example.test/cfg-abc';
const entry = (extra: AddonCatalogEntry['catalogs'][number]['extra']): AddonCatalogEntry => ({
  manifestUrl: KEY + '/manifest.json', name: 'Addon test', home: true,
  catalogs: [{ type: 'movie', id: 'top', name: 'Top', extra }],
  idPrefixes: ['tt'], types: ['movie'], resources: { meta: true, stream: true }, at: 1,
});
const metas = [
  { id: 'tt2', name: 'Zorro', releaseInfo: '1998', poster: 'https://img.test/z.jpg' },
  { id: 'tt1', name: 'Amélie', releaseInfo: '2001' },
  { id: 'tt3', name: 'Mad Max', releaseInfo: '1979', genres: ['Action'] },
];

let router: typeof import('../src/ui/router.js');
let ac: typeof import('../src/data/addonCatalog');
let routes: typeof import('../src/ui/addonRoutes');
const detail = () => document.getElementById('detail') as HTMLElement;
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setTimeout(r, 0)); };
const names = () => Array.from(detail().querySelectorAll('#ad-grid .card-title')).map((n) => n.textContent);

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  window.scrollTo = () => undefined;
  router = await import('../src/ui/router.js');
  ac = await import('../src/data/addonCatalog');
  routes = await import('../src/ui/addonRoutes');
});

/** Ouvre le catalogue « Top » de l'addon par le routeur. */
async function openCatalog(extra: AddonCatalogEntry['catalogs'][number]['extra']) {
  ac.setAddonCatalog(KEY, entry(extra));
  location.hash = '#/';
  router.route();
  location.hash = routes.addonCatalogHash(KEY, 'movie', 'top');
  router.route();
  await settle();
}

beforeEach(() => { pages.next = []; pages.calls = []; });

describe('catalogue d’addon', () => {
  it('grille, compteur, tri par nom et par année, changement de genre', async () => {
    pages.next = [{ metas }];
    await openCatalog([{ name: 'genre', options: ['Action', 'Drame'] }]);
    expect(names()).toEqual(['Zorro', 'Amélie', 'Mad Max']);
    expect(detail().querySelector('#ad-count')!.textContent).toBe('3 titres');
    const sort = detail().querySelector('#ad-sort') as HTMLSelectElement;
    for (const [mode, want] of [['name', ['Amélie', 'Mad Max', 'Zorro']], ['year-desc', ['Amélie', 'Zorro', 'Mad Max']], ['year-asc', ['Mad Max', 'Zorro', 'Amélie']], ['default', ['Zorro', 'Amélie', 'Mad Max']]] as const) {
      sort.value = mode;
      sort.dispatchEvent(new Event('change'));
      expect(names()).toEqual(want);
    }
    pages.next = [{ metas: [metas[2]] }];
    const genre = detail().querySelector('#ad-genre') as HTMLSelectElement;
    genre.value = 'Action';
    genre.dispatchEvent(new Event('change'));
    await settle();
    expect(pages.calls.at(-1)).toMatchObject({ genre: 'Action', skip: 0 });
    expect(names()).toEqual(['Mad Max']);
    expect(detail().querySelector('#ad-count')!.textContent).toBe('1 titre');
  });

  it('recherche seule : invite à saisir, puis cherche ; une erreur propose « Réessayer »', async () => {
    await openCatalog([{ name: 'search', isRequired: true }]);
    expect(detail().querySelector('#ad-status')!.textContent).toContain('Saisis un titre');
    expect(pages.calls).toHaveLength(0);
    (detail().querySelector('#ad-q') as HTMLInputElement).value = 'max';
    pages.next = [{ metas: [], error: 'network' }];
    (detail().querySelector('#ad-search') as HTMLFormElement).requestSubmit();
    await settle();
    expect(pages.calls.at(-1)).toMatchObject({ search: 'max' });
    expect(detail().querySelector('[data-ad-retry]')).not.toBeNull();
    pages.next = [{ metas: [metas[2]] }];
    (detail().querySelector('[data-ad-retry]') as HTMLElement).click();
    await settle();
    expect(names()).toEqual(['Mad Max']);
  });

  it('catalogue vide : « Aucun titre » ; catalogue retiré du registre : il le dit', async () => {
    pages.next = [{ metas: [] }];
    await openCatalog([]);
    expect(detail().querySelector('#ad-status')!.textContent).toBe('Aucun titre');
    ac.setAddonCatalog(KEY, { ...entry([]), catalogs: [] });
    location.hash = '#/';
    router.route();
    location.hash = routes.addonCatalogHash(KEY, 'movie', 'top');
    router.route();
    await settle();
    expect(detail().textContent).toContain('Ce catalogue n’est plus activé.');
  });
});
