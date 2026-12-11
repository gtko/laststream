// Tuiles dynamiques des collections : fonds TMDB mis en cache 3 jours, tirage du jour, catalogue (surtitre / marque).
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let calls = 0;
let results: Array<Record<string, unknown>> = [];
vi.mock('../src/data/lt', () => ({
  tmdb: async () => { calls += 1; return { results, total_pages: 1 }; },
}));

import { dailyArt, folderArt, storedArt } from '../src/data/collections/art';
import { buildCatalog } from '../src/data/collections/catalog';
import { type Folder, resetBackdrops } from '../src/data/collections/engine';

const movie = (id: number, backdrop: string | null = `/b${id}.jpg`) => ({ id, title: 'T' + id, poster_path: `/p${id}.jpg`, backdrop_path: backdrop, vote_count: 900, popularity: 100 - id, release_date: '2024-05-01', genre_ids: [28] });
const folder = (id: string): Folder => ({ id, title: id, sources: [{ kind: 'DISCOVER', media: 'movie' }] });
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => { calls = 0; results = []; localStorage.clear(); resetBackdrops(); });

describe('folderArt', () => {
  it('garde les fonds des titres (sans doublon ni titre sans fond), au plus 8, puis sert le cache du navigateur', async () => {
    results = [movie(1), movie(2, null), movie(3), movie(4, '/b1.jpg'), ...Array.from({ length: 10 }, (_, i) => movie(10 + i))];
    const now = Date.UTC(2026, 11, 11);
    const paths = await folderArt(folder('f1'), now);
    expect(paths).toEqual(['/b1.jpg', '/b3.jpg', '/b10.jpg', '/b11.jpg', '/b12.jpg', '/b13.jpg', '/b14.jpg', '/b15.jpg']);
    expect(storedArt('f1', now + DAY)).toEqual(paths);
    resetBackdrops();
    const n = calls;
    expect(await folderArt(folder('f1'), now + DAY)).toEqual(paths);
    expect(calls).toBe(n); // aucune requête : cache
  });

  it('cache expiré après 3 jours, rien gardé quand le dossier est vide', async () => {
    results = [movie(1)];
    const now = Date.UTC(2026, 11, 11);
    await folderArt(folder('f2'), now);
    expect(storedArt('f2', now + 3 * DAY + 1)).toBeNull();
    results = [];
    expect(await folderArt(folder('vide'), now)).toEqual([]);
    expect(storedArt('vide', now)).toBeNull();
  });

  it('chemins invalides du stockage ignorés', () => {
    localStorage.setItem('laststream.ctart.v1', JSON.stringify({ x: [Date.now(), ['javascript:alert(1)', '/ok.jpg']], y: 'nope' }));
    expect(storedArt('x')).toEqual(['/ok.jpg']);
    expect(storedArt('y')).toBeNull();
  });
});

describe('dailyArt', () => {
  const pool = ['/a.jpg', '/b.jpg', '/c.jpg', '/d.jpg', '/e.jpg'];
  it('3 fonds consécutifs, stables dans la journée, décalés le lendemain', () => {
    const d1 = dailyArt('f', pool, new Date(2026, 11, 11, 8));
    expect(d1).toHaveLength(3);
    expect(dailyArt('f', pool, new Date(2026, 11, 11, 23))).toEqual(d1);
    const d2 = dailyArt('f', pool, new Date(2026, 11, 12, 8));
    expect(pool.indexOf(d2[0]!)).toBe((pool.indexOf(d1[0]!) + 1) % pool.length);
  });
  it('moins de 3 fonds : tous ; aucun : rien', () => {
    expect(dailyArt('f', ['/a.jpg'])).toEqual(['/a.jpg']);
    expect(dailyArt('f', [])).toEqual([]);
  });
});

describe('catalogue : tuiles dynamiques ou de marque', () => {
  it('services, studios et chaînes gardent leur visuel ; les autres reçoivent un surtitre', () => {
    const f = (id: string) => ({ id, title: id, cover: 'https://x.example/' + id + '.png', sources: [{ kind: 'DISCOVER', media: 'movie' }] });
    const cat = buildCatalog({ categories: [
      { id: 'collection-ERFS5GWK', title: 'Services de streaming', folders: [f('netflix')] },
      { id: 'collection-XB14SDA2', title: 'Studios', folders: [f('pixar')] },
      { id: 'collection-HFTCV0TA', title: 'Genres', folders: [f('action')] },
      { id: 'cat-x', title: 'Autre', folders: [f('autre')] },
    ] });
    expect(cat.byId.get('netflix')!.brand).toBe(true);
    expect(cat.byId.get('netflix')!.kicker).toBeUndefined();
    expect(cat.byId.get('pixar')!.brand).toBe(true);
    expect(cat.byId.get('action')).toMatchObject({ kicker: 'Genre' });
    expect(cat.byId.get('autre')!.kicker).toBe('Autre');
  });
});

describe('tuile dynamique (UI)', () => {
  it('nom traduit et surtitre tout de suite, puis mosaïque des fonds du dossier ; marque sans nom par-dessus', async () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '') + '<div id="host"></div>';
    results = [movie(1), movie(2), movie(3), movie(4)];
    const { renderHub } = await import('../src/ui/collections');
    const cat = buildCatalog({ categories: [
      { id: 'collection-KBP5HRRD', title: 'Télé-réalité', folders: [{ id: 'jeux', title: 'Jeux télévisés, talents et quiz', cover: 'https://x.example/game-shows-cover.png', gif: 'https://x.example/g.gif', sources: [{ kind: 'DISCOVER', media: 'tv' }] }] },
      { id: 'collection-ERFS5GWK', title: 'Services de streaming', folders: [{ id: 'nf', title: 'Netflix', cover: 'https://x.example/nf.png', sources: [{ kind: 'DISCOVER', media: 'movie' }] }] },
    ] });
    const host = document.getElementById('host')!;
    renderHub(host, cat, '', false);
    const tile = host.querySelector<HTMLElement>('.ct[data-folder="jeux"]')!;
    expect(tile.classList.contains('ct-dyn')).toBe(true);
    expect(tile.querySelector('.ct-img')).toBeNull(); // plus de couverture au titre anglais incrusté
    expect(tile.dataset.gif).toBeUndefined();
    expect(tile.querySelector('.gt-kicker')!.textContent).toBe('Télé-réalité');
    expect(tile.querySelector('.gt-title')!.textContent).toBe('Jeux télévisés, talents et quiz');
    expect(tile.textContent).toBe('Télé-réalitéJeux télévisés, talents et quiz'); // nom accessible = texte visible
    const brand = host.querySelector<HTMLElement>('.ct[data-folder="nf"]')!;
    expect(brand.classList.contains('is-brand')).toBe(true);
    expect(brand.querySelector('.ct-img')).not.toBeNull();
    brand.querySelector('.ct-img')!.dispatchEvent(new Event('error')); // couverture cassée : le fond de repli n'a pas le logo
    expect(brand.classList.contains('is-brand')).toBe(false);
    await vi.waitFor(() => expect(tile.querySelectorAll('.gt-cell')).toHaveLength(3), { timeout: 2000 });
    expect(tile.querySelector('.gt-mosaic')!.className).toBe('gt-mosaic gt-n3');
    const srcs = Array.from(tile.querySelectorAll('img')).map((i) => i.getAttribute('src'));
    expect(srcs[0]).toMatch(/^https:\/\/image\.tmdb\.org\/t\/p\/w780\/b\d\.jpg$/);
    expect(srcs[1]).toMatch(/\/w300\//);
    tile.querySelector('img')!.dispatchEvent(new Event('load'));
    expect(tile.classList.contains('is-art')).toBe(true);
    expect(tile.dataset.obs).toBe('1');
  });
});

describe('cache et observation', () => {
  it('stockage illisible : rien ; au-delà de 500 dossiers, les plus anciens partent', async () => {
    localStorage.setItem('laststream.ctart.v1', '{oups');
    expect(storedArt('x')).toBeNull();
    const now = Date.UTC(2026, 11, 11);
    const store: Record<string, [number, string[]]> = {};
    for (let i = 0; i < 500; i += 1) store['d' + i] = [now - 1000 + i, ['/a.jpg']];
    localStorage.setItem('laststream.ctart.v1', JSON.stringify(store));
    results = [movie(1)];
    await folderArt(folder('neuf'), now);
    const kept = JSON.parse(localStorage.getItem('laststream.ctart.v1')!);
    expect(Object.keys(kept)).toHaveLength(500);
    expect(kept.d0).toBeUndefined();
    expect(kept.neuf).toBeDefined();
  });

  it('remplie seulement à l’approche de l’écran (IntersectionObserver)', async () => {
    const seen: Element[] = [];
    let cb: ((e: Array<{ isIntersecting: boolean; target: Element }>) => void) | null = null;
    class IO { constructor(fn: typeof cb) { cb = fn; } observe(el: Element) { seen.push(el); } unobserve() {} disconnect() {} }
    vi.stubGlobal('IntersectionObserver', IO);
    results = [movie(5), movie(6)];
    const { folderTile, renderHub } = await import('../src/ui/collections');
    const cat = buildCatalog({ categories: [{ id: 'collection-HFTCV0TA', title: 'Genres', folders: [{ id: 'g1', title: 'Action', sources: [{ kind: 'DISCOVER', media: 'movie' }] }] }] });
    const host = document.getElementById('host')!;
    renderHub(host, cat, '', false);
    host.insertAdjacentHTML('beforeend', folderTile({ id: 'perdu', title: 'Perdu', kicker: 'Genre', sources: [] }));
    await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(2));
    const tile = host.querySelector<HTMLElement>('.ct[data-folder="g1"]')!;
    expect(tile.querySelector('.gt-cell')).toBeNull(); // pas encore visible
    cb!([{ isIntersecting: false, target: tile }, { isIntersecting: true, target: tile }, { isIntersecting: true, target: host.querySelector('.ct[data-folder="perdu"]')! }]);
    await vi.waitFor(() => expect(tile.querySelectorAll('.gt-cell')).toHaveLength(2));
    expect(host.querySelector('.ct[data-folder="perdu"] .gt-cell')).toBeNull(); // dossier inconnu : dégradé et nom seuls
    vi.unstubAllGlobals();
  });
});
