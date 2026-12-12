// Collections : page du hub, page d'un dossier (tri, type, compteur, erreurs), rangées « En vedette » et « Services » de l'accueil.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Catalog } from '../src/data/collections/catalog';
import type { Folder } from '../src/data/collections/engine';

const m = vi.hoisted(() => ({ loadCatalog: vi.fn(), resolveUntil: vi.fn(), featuredCollections: vi.fn(), generatedFolder: vi.fn() }));

vi.mock('../src/data/collections/catalog', async (orig) => ({ ...(await orig<typeof import('../src/data/collections/catalog')>()), loadCatalog: m.loadCatalog }));
vi.mock('../src/data/collections/engine', async (orig) => ({ ...(await orig<typeof import('../src/data/collections/engine')>()), resolveUntil: m.resolveUntil }));
vi.mock('../src/data/featured', async (orig) => ({ ...(await orig<typeof import('../src/data/featured')>()), featuredCollections: m.featuredCollections, generatedFolder: m.generatedFolder, rememberFeaturedCollections: vi.fn() }));
vi.mock('../src/ui/avail', () => ({ filterAvailable: async <T>(items: T[]) => items }));

let col: typeof import('../src/ui/collections');
let state: { kind: string; token: number; status: string };

const folder = (id: string, title: string, extra: Partial<Folder> = {}): Folder => ({
  id, title, cover: 'https://img/' + id + '.jpg',
  sources: [{ kind: 'DISCOVER', media: 'movie' }, { kind: 'DISCOVER', media: 'tv' }], ...extra,
});

function catalog(): Catalog {
  const prov = { watchRegion: 'FR', withWatchProviders: '8' };
  const services = ['Netflix', 'Mubi', 'Arte', 'Canal'].map((t, i) => folder('svc' + i, t, {
    sources: [{ kind: 'DISCOVER', media: 'movie', filters: prov }, { kind: 'DISCOVER', media: 'tv', filters: prov }],
  }));
  const studios = ['Ghibli', 'Pixar', 'A24', 'Gaumont'].map((t, i) => folder('st' + i, t, { logo: 'https://img/logo' + i + '.png', hero: 'https://img/hero' + i + '.jpg' }));
  const categories = [
    { id: 'collection-ERFS5GWK', title: 'Services', folders: services },
    { id: 'studios', title: 'Studios', folders: studios },
    { id: 'collection-SPOTLIGHTS', title: 'Vedette', folders: [folder('sp1', 'Vedette 1')] },
  ];
  const all = categories.flatMap((c) => c.folders.map((f) => [f, c] as const));
  return { categories, byId: new Map(all.map(([f]) => [f.id, f])), catOf: new Map(all.map(([f, c]) => [f.id, c])), art: new Map() };
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  col = await import('../src/ui/collections');
  ({ state } = await import('../src/ui/state.js') as unknown as { state: { kind: string; token: number; status: string } });
});

beforeEach(() => {
  m.loadCatalog.mockReset().mockResolvedValue(catalog());
  m.resolveUntil.mockReset().mockResolvedValue({ items: [{ id: 7, media_type: 'movie', title: 'Totoro', poster_path: '/t.jpg' }], done: true, advance: 1 });
});

const detail = () => document.getElementById('detail') as HTMLElement;
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

describe('hub des collections', () => {
  it('affiche les catégories ; une pastille filtre la grille', async () => {
    await col.showCollections('studios');
    expect(state.kind).toBe('collections');
    expect(detail().querySelector('[data-hubcat="studios"]')?.getAttribute('aria-pressed')).toBe('true');
    (detail().querySelector('[data-hubcat="all"]') as HTMLElement).click();
    expect(detail().querySelectorAll('.ct-sec').length).toBeGreaterThan(1);
  });

  it('message d’erreur quand le catalogue ne charge pas', async () => {
    m.loadCatalog.mockRejectedValue(new Error('down'));
    await col.showCollections();
    expect(detail().textContent).toContain('Les collections n’ont pas pu être chargées.');
  });
});

describe('page d’un dossier', () => {
  it('affiche le dossier, compte les titres, change de tri et de type', async () => {
    await col.showCollection('st0');
    await flush();
    expect(document.title).toContain('Ghibli');
    expect(detail().querySelector('.cf-logo')).not.toBeNull();
    expect(detail().querySelector('#cf-count')?.textContent).toContain('1');
    expect(detail().querySelectorAll('[data-tile]').length).toBe(1);
    (detail().querySelector('[data-cfsort="rating"]') as HTMLElement).click();
    expect(detail().querySelector('[data-cfsort="rating"]')?.getAttribute('aria-pressed')).toBe('true');
    (detail().querySelector('[data-cfmedia="tv"]') as HTMLElement).click();
    expect(detail().querySelector('[data-cfmedia="tv"]')?.getAttribute('aria-pressed')).toBe('true');
    await flush();
    expect(m.resolveUntil.mock.calls.at(-1)?.[2]).toMatchObject({ sort: 'rating', media: 'tv' });
    // Fond et logo cassés : le titre redevient visible, le fond disparaît.
    detail().querySelector('.cf-logo')?.dispatchEvent(new Event('error'));
    detail().querySelector('.cf-bg')?.dispatchEvent(new Event('error'));
    expect(detail().querySelector('#svc-title')?.classList.contains('sr-only')).toBe(false);
    expect(detail().querySelector('.cf-head')?.classList.contains('no-bg')).toBe(true);
  });

  it('compteur provisoire tant que la grille n’est pas finie ; grille vide signalée', async () => {
    m.resolveUntil.mockResolvedValue({ items: [], done: true });
    await col.showCollection('svc0');
    await flush();
    expect(detail().textContent).toContain('Rien à voir ici pour le moment');
    expect(detail().querySelector('#cf-count')?.textContent).toBe(''); // plus de « 0 titre »
  });

  it('grille vidée par les filtres de l’accueil : « Tout afficher » relance sans filtre', async () => {
    m.resolveUntil.mockImplementation(async (_f: unknown, _p: number, ctx: { hidden: number; all: boolean }) => {
      if (ctx.all) return { items: [{ id: 7, media_type: 'movie', title: 'Totoro', poster_path: '/t.jpg' }], done: true, advance: 1 };
      ctx.hidden = 3;
      return { items: [], done: true, advance: 1 };
    });
    await col.showCollection('svc0');
    await flush();
    expect(detail().textContent).toContain('3 titres masqués');
    (detail().querySelector('[data-cf-empty="all"]') as HTMLElement).click();
    await flush();
    expect(detail().querySelector('[data-tile]')).not.toBeNull();
  });

  it('service : genres dans la même page (plus de lien vers une page « Nouveautés et genres » en doublon)', async () => {
    await col.showCollection('svc0');
    await flush();
    expect(detail().querySelector('a[href^="#/service/"]')).toBeNull();
    const horror = detail().querySelector('[data-cfgenre="horreur"]') as HTMLElement;
    expect(horror).not.toBeNull();
    horror.click();
    await flush();
    const shown = m.resolveUntil.mock.calls.at(-1)?.[0] as Folder;
    expect(shown.id).toBe('svc0');
    expect(shown.sources).toEqual([expect.objectContaining({ media: 'movie', filters: expect.objectContaining({ withGenres: '27', withWatchProviders: '8' }) })]);
    expect(detail().querySelector('[data-cfgenre="horreur"]')?.getAttribute('aria-pressed')).toBe('true');
    (detail().querySelector('[data-cfgenre="all"]') as HTMLElement).click();
    await flush();
    const all = m.resolveUntil.mock.calls.at(-1)![0] as Folder;
    expect(all.sources).toHaveLength(2);
    await col.showCollection('st0');
    expect(detail().querySelector('[data-cfgenre]')).toBeNull(); // hors services : pas de genres
  });

  it('dossier généré, introuvable, ou catalogue en panne', async () => {
    m.generatedFolder.mockResolvedValue(folder('gen-kw-1', 'Thème'));
    await col.showCollection('gen-kw-1');
    expect(detail().querySelector('.cf-title')?.textContent).toBe('Thème');
    m.generatedFolder.mockRejectedValue(new Error('x'));
    await col.showCollection('gen-kw-2');
    expect(detail().textContent).toContain('Collection introuvable.');
    m.loadCatalog.mockRejectedValue(new Error('down'));
    await col.showCollection('st0');
    expect(detail().textContent).toContain('Les collections n’ont pas pu être chargées.');
  });
});

it('collection d’une personne : redirigée vers sa page en rangées', async () => {
  location.hash = '#/collection/gen-cast-42';
  m.generatedFolder.mockClear();
  await col.showCollection('gen-cast-42');
  expect(location.hash).toBe('#/person/42');
  expect(m.generatedFolder).not.toHaveBeenCalled();
  expect(col.personHref('gen-crew-7')).toBe('#/person/7');
  expect(col.personHref('gen-kw-7')).toBeNull();
});

describe('rangées de l’accueil', () => {
  beforeEach(() => {
    state.status = 'ready';
    detail().insertAdjacentHTML('beforeend', '<div id="feat-slot"></div><div id="svc-slot"></div><div id="col-slot"></div>');
  });

  it('« En vedette » retombe sur les dossiers du catalogue sans collection générée', async () => {
    m.featuredCollections.mockResolvedValue([]);
    expect(await col.renderFeatured(new Date(2026, 11, 10))).toBe(true);
    expect(document.querySelector('#feat-slot .ct-xl')).not.toBeNull();
  });

  it('services de streaming puis collections du jour', async () => {
    expect(await col.renderHomeCollections(new Date(2026, 11, 10))).toBe(true);
    expect(document.querySelectorAll('#svc-slot .ct').length).toBe(5);
    expect(document.querySelector('#col-slot .row-section')).not.toBeNull();
  });
});
