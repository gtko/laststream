import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  document.body.innerHTML = '<div id="app"></div><div id="detail"></div><div id="modal"><div class="modal"></div></div><div id="modal-body"></div><button id="modal-close"></button><div id="toast"></div>';
});

const tmdb = vi.fn();
vi.mock('../src/data/lt', () => ({ tmdb: (...a: unknown[]) => tmdb(...a) }));
vi.mock('../src/ui/fiche.js', () => ({ teardownFiche: vi.fn() }));
vi.mock('../src/ui/fragments.js', () => ({ row: vi.fn(), svcError: vi.fn(), topBar: vi.fn() }));
vi.mock('../src/ui/catalog.js', () => ({ register: vi.fn(), toItem: vi.fn() }));
vi.mock('../src/ui/tiles.js', () => ({ observeTiles: vi.fn(), posterCard: vi.fn(), tileCard: vi.fn() }));
vi.mock('../src/data/prefs', () => ({ getRegion: () => ({ code: 'FR' }) }));

describe('loadServices : services de streaming de la région', () => {
  beforeEach(() => { vi.resetModules(); tmdb.mockReset(); });

  it('regroupe les fournisseurs films et séries par service, logo du nom canonique', async () => {
    tmdb.mockImplementation(async (path: string) => ({
      results: path.endsWith('movie')
        ? [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png', display_priority: 1 }, { provider_id: 1796, provider_name: 'Netflix basic with Ads', logo_path: '/a.png', display_priority: 5 }]
        : [{ provider_id: 8, provider_name: 'Netflix' }, { provider_id: 337, provider_name: 'Disney Plus', logo_path: '/d.png' }],
    }));
    const { loadServices } = await import('../src/ui/services.js');
    const out = await loadServices();
    expect(out.map((s: { slug: string }) => s.slug)).toEqual(['netflix', 'disney-plus']);
    expect(out[0]).toMatchObject({ name: 'Netflix', ids: [8, 1796] });
    expect(out[0].logo).toContain('/n.png');
    expect(await loadServices()).toBe(out); // mis en cache
  });

  it('aucune réponse : erreur, puis nouvel essai possible', async () => {
    tmdb.mockRejectedValue(new Error('hors ligne'));
    const { loadServices } = await import('../src/ui/services.js');
    await expect(loadServices()).rejects.toThrow();
    tmdb.mockResolvedValue({ results: [{ provider_id: 8, provider_name: 'Netflix' }] });
    await new Promise((r) => setTimeout(r, 0));
    expect((await loadServices())[0].slug).toBe('netflix');
  });
});
