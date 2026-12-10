// Page « Découvrir » (#/discover) : sélections du catalogue, puis filtres libres qui relancent la grille ; échec du catalogue.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const cat = vi.hoisted(() => ({ loadCatalog: vi.fn(async () => ({})), discoverFolders: vi.fn(() => []) }));
vi.mock('../src/data/collections/catalog', async (orig) => ({ ...(await orig<typeof import('../src/data/collections/catalog')>()), ...cat }));
vi.mock('../src/ui/services', async (orig) => ({
  ...(await orig<typeof import('../src/ui/services')>()),
  loadServices: async () => [{ slug: 'nf', name: 'Netflix', color: '#000', outline: false, ids: [8], logo: '' }],
}));
const grid = vi.hoisted(() => vi.fn((o: { onCount: (n: number, done: boolean) => void }) => { o.onCount(3, true); }));
vi.mock('../src/ui/collections.js', async (orig) => ({ ...(await orig<typeof import('../src/ui/collections.js')>()), startFolderGrid: grid }));
vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));

beforeAll(() => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '');
});

describe('page Découvrir', () => {
  it('filtres libres : type, genre, service ; chaque changement relance la grille', async () => {
    const { showDiscover } = await import('../src/ui/discover');
    await showDiscover();
    const detail = document.getElementById('detail')!;
    expect(detail.querySelector('#svc-title')!.textContent).toBe('Découvrir');
    expect(grid).toHaveBeenCalledTimes(1);
    expect(detail.querySelector('#dc-count')!.textContent).toBe('3 titres');
    expect(detail.querySelector('#dc-provider')!.textContent).toContain('Netflix');
    detail.querySelector<HTMLButtonElement>('[data-dcmedia="tv"]')!.click();
    expect(grid).toHaveBeenCalledTimes(2);
    const genre = detail.querySelector<HTMLSelectElement>('#dc-genre')!;
    expect([...genre.options].map((o) => o.value)).toContain('10759');
    genre.value = '10759';
    genre.dispatchEvent(new Event('change', { bubbles: true }));
    expect(grid).toHaveBeenCalledTimes(3);
    const folder = (grid.mock.calls[2]![0] as unknown as { folder: { id?: string } }).folder;
    expect(folder).toBeTruthy();
  });

  it('catalogue indisponible : message d’erreur', async () => {
    cat.loadCatalog.mockRejectedValueOnce(new Error('hors ligne'));
    const { showDiscover } = await import('../src/ui/discover');
    await showDiscover();
    expect(document.getElementById('detail')!.textContent).toContain('Les collections n’ont pas pu être chargées.');
  });
});
