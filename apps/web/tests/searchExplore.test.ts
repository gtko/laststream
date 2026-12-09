// Recherche qui sert aussi à explorer (ex-pages Découvrir et Collections du menu) : rangée « Collections » des résultats,
// sections du champ vide (Sélections, Collections, filtres libres), profil enfant exclu. Aucun réseau : tmdb() simulé.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/lt', () => ({ tmdb: vi.fn(async () => ({ results: [], total_pages: 1 })) }));
const loadCatalog = vi.hoisted(() => vi.fn());
vi.mock('../src/data/collections/catalog', async (orig) => ({ ...(await orig<typeof import('../src/data/collections/catalog')>()), loadCatalog }));
vi.mock('../src/ui/services.js', () => ({ loadServices: vi.fn(async () => [{ name: 'Netflix', ids: [8] }]) }));
const kid = vi.hoisted(() => ({ on: false }));
vi.mock('../src/data/auth', async (orig) => ({ ...(await orig<typeof import('../src/data/auth')>()), isKidProfile: () => kid.on }));

import { buildCatalog, matchingFolders } from '../src/data/collections/catalog';

const RAW = {
  categories: [
    { id: 'collection-UGED6TEZ', title: 'Découvrir', folders: [{ id: 'folder-9D1C5A0D', title: 'Nouveaux films', sources: [{ kind: 'DISCOVER', media: 'movie' }] }] },
    { id: 'cat-studios', title: 'Studios', folders: ['Marvel Studios', 'Pixar', 'Ghibli'].map((n, i) => ({ id: 'stu-' + i, title: n, sources: [{ kind: 'COMPANY', media: 'movie', id: i + 1 }] })) },
    { id: 'cat-sagas', title: 'Sagas', folders: [
      { id: 'saga-x', title: 'X-Men', sources: [{ kind: 'COLLECTION', media: 'movie', id: 9, name: 'Univers Marvel' }] },
      { id: 'saga-mcu', title: 'L’univers Marvel', sources: [{ kind: 'COLLECTION', media: 'movie', id: 10 }] },
    ] },
  ],
};
const CAT = buildCatalog(RAW);

let mod: typeof import('../src/ui/searchExplore');
beforeAll(async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '') + '<div id="host"></div>';
  mod = await import('../src/ui/searchExplore');
});
beforeEach(() => { kid.on = false; loadCatalog.mockReset(); });

const flush = () => new Promise((r) => setTimeout(r, 0));
const names = (root: ParentNode) => Array.from(root.querySelectorAll('.ct')).map((t) => t.getAttribute('aria-label'));

describe('matchingFolders', () => {
  it('nom qui commence par la recherche, puis nom qui la contient, puis une source ; 3 caractères au moins', () => {
    expect(matchingFolders(CAT, 'marvel').map((f) => f.title)).toEqual(['Marvel Studios', 'L’univers Marvel', 'X-Men']);
    expect(matchingFolders(CAT, 'MARV', 1).map((f) => f.title)).toEqual(['Marvel Studios']);
    expect(matchingFolders(CAT, 'ma')).toEqual([]);
    expect(matchingFolders(CAT, 'introuvable')).toEqual([]);
  });
});

describe('rangée « Collections » des résultats', () => {
  it('colsRowHTML : tuiles des dossiers trouvés, rien sans correspondance', () => {
    const host = document.getElementById('host')!;
    host.innerHTML = mod.colsRowHTML(CAT, 'pixar');
    expect(host.querySelector('h2')!.textContent).toBe('Collections');
    expect(names(host)).toEqual(['Pixar']);
    expect(mod.colsRowHTML(CAT, 'zzz')).toBe('');
  });

  it('catalogue pas encore chargé : emplacement vide rempli au chargement si la même recherche est affichée', async () => {
    loadCatalog.mockResolvedValue(CAT);
    const host = document.getElementById('host')!;
    host.innerHTML = mod.colsSlotHTML('ghibli', 'all', host);
    expect(host.querySelector('#srch-cols')!.innerHTML).toBe('');
    await flush();
    expect(names(host)).toEqual(['Ghibli']);
    // Déjà chargé : rendu tout de suite.
    expect(mod.colsSlotHTML('pixar', 'all', host)).toContain('Pixar');
  });

  it('pas de rangée dans les vues Films / Séries / Personnalités, ni pour un profil enfant', () => {
    expect(mod.colsSlotHTML('pixar', 'movie')).toBe('');
    kid.on = true;
    expect(mod.colsSlotHTML('pixar', 'all')).toBe('');
  });
});

describe('champ vide : Sélections, Collections, Explorer à ta façon', () => {
  it('catégorie ouverte d’abord : les services de streaming s’il y en a, sinon la première', () => {
    expect(mod.firstCategory(CAT)).toBe('collection-UGED6TEZ');
    expect(mod.firstCategory(buildCatalog({ categories: [{ id: 'collection-ERFS5GWK', title: 'Services', folders: [{ id: 's', title: 'Netflix', sources: [{ kind: 'DISCOVER', media: 'movie' }] }] }, ...RAW.categories] }))).toBe('collection-ERFS5GWK');
    expect(mod.firstCategory(buildCatalog({ categories: [] }))).toBe('');
  });

  it('pose les trois sections, le hub sans son propre champ de recherche, puis les filtres libres', async () => {
    loadCatalog.mockResolvedValue(CAT);
    const host = document.getElementById('host')!;
    host.innerHTML = '';
    await mod.paintExplore(host, () => true);
    const titles = Array.from(host.querySelectorAll('h2')).map((h) => h.textContent);
    expect(titles.slice(0, 2)).toEqual(['Sélections', 'Collections']);
    expect(host.querySelector('#hub-q')).toBeNull();
    expect(host.querySelectorAll('#srch-hub .pills button').length).toBeGreaterThan(1);
    expect(host.querySelector('#srch-hub [aria-pressed="true"]')!.textContent).toBe('Découvrir'); // une catégorie à la fois
    expect(host.querySelector('#srch-free #dc-free')!.textContent).toBe('Explorer à ta façon');
    expect(Array.from(host.querySelectorAll('#dc-provider option')).map((o) => o.textContent)).toContain('Netflix');
    // Un filtre change : la grille est relancée sans erreur.
    const genre = host.querySelector('#dc-genre') as HTMLSelectElement;
    genre.value = genre.options[1]!.value;
    genre.dispatchEvent(new Event('change', { bubbles: true }));
    (host.querySelector('[data-dcmedia="tv"]') as HTMLButtonElement).click();
    expect(host.querySelector('[data-dcmedia="tv"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('page quittée, catalogue indisponible ou profil enfant : rien n’est posé', async () => {
    const host = document.getElementById('host')!;
    host.innerHTML = '<p id="keep"></p>';
    loadCatalog.mockResolvedValue(CAT);
    await mod.paintExplore(host, () => false);
    expect(host.querySelector('#keep')).not.toBeNull();
    loadCatalog.mockRejectedValue(new Error('hors ligne'));
    await mod.paintExplore(host, () => true);
    expect(host.querySelector('#keep')).not.toBeNull();
    kid.on = true;
    await mod.paintExplore(host, () => true);
    expect(loadCatalog).toHaveBeenCalledTimes(2);
  });
});
