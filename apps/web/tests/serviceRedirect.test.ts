// Ancienne page « Nouveautés et genres » d'un service (#/service/{slug}) : redirigée vers la page du service dans le
// catalogue (dernières sorties, genres, tris), pour ne pas faire doublon. Sans dossier ou sans catalogue : ancienne page.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCatalog, serviceFolderBySlug, serviceGenreFolder } from '../src/data/collections/catalog';

const m = vi.hoisted(() => ({ loadCatalog: vi.fn() }));
vi.mock('../src/data/collections/catalog', async (orig) => ({ ...(await orig<typeof import('../src/data/collections/catalog')>()), loadCatalog: m.loadCatalog }));
vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<typeof import('../src/data/lt')>()), tmdb: vi.fn(async () => ({ results: [] })) }));

const prov = { watchRegion: 'FR', withWatchProviders: '283' };
const cat = buildCatalog({ categories: [{ id: 'collection-ERFS5GWK', title: 'Services', folders: [
  { id: 'cr', title: 'Crunchyroll', sources: [{ kind: 'DISCOVER', media: 'movie', filters: prov }, { kind: 'DISCOVER', media: 'tv', filters: prov }] },
] }] });

beforeEach(() => { m.loadCatalog.mockReset().mockResolvedValue(cat); location.hash = ''; });

describe('page service fusionnée dans la page du catalogue', () => {
  it('trouve le dossier par son ancienne adresse', () => {
    expect(serviceFolderBySlug(cat, 'crunchyroll')?.id).toBe('cr');
    expect(serviceFolderBySlug(cat, 'netflix')).toBeNull();
  });

  it('réduit un service à un genre, films et séries ; genre inconnu ou sans fournisseur : null', () => {
    const f = serviceGenreFolder(cat.byId.get('cr')!, 'sf')!;
    expect(f.id).toBe('cr');
    expect(f.sources.map((s) => [s.media, s.filters?.withGenres, s.filters?.withWatchProviders])).toEqual([['movie', '878', '283'], ['tv', '10765', '283']]);
    expect(serviceGenreFolder(cat.byId.get('cr')!, 'horreur')!.sources).toHaveLength(1); // pas de genre horreur côté séries
    expect(serviceGenreFolder(cat.byId.get('cr')!, 'inconnu')).toBeNull();
    expect(serviceGenreFolder({ id: 'x', title: 'X', sources: [{ kind: 'LIST', media: 'movie', id: 1 }] }, 'sf')).toBeNull();
  });

  it('#/service/crunchyroll renvoie vers #/collection/cr ; catalogue en panne : ancienne page', async () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
    const svc = await import('../src/ui/services');
    await svc.showService('crunchyroll');
    expect(location.hash).toBe('#/collection/cr');
    m.loadCatalog.mockRejectedValue(new Error('down'));
    location.hash = '';
    await svc.showService('crunchyroll');
    expect(location.hash).toBe('');
  });
});
