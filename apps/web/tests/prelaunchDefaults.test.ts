// Lancement anticipé, dépendances réelles : choix comme la lecture automatique (sources en échec écartées), débridage sur l'appareil.
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  resolve: vi.fn(async () => ({ url: 'https://dl/x.mkv', provider: 'alldebrid' })),
  hasAny: vi.fn(() => true),
  awaitLaunchable: vi.fn(),
  recommendFor: vi.fn(),
  bad: new Map<string, string>(),
}));

vi.mock('../src/sources/debridClient', () => ({ debrid: () => ({ resolve: h.resolve, hasAny: h.hasAny }) }));
vi.mock('../src/data/sources', () => ({ measureBandwidthKbps: async () => 20_000 }));
vi.mock('../src/player/memory', async (orig) => ({ ...(await orig<typeof import('../src/player/memory')>()), badSources: () => h.bad }));
vi.mock('../src/sources/load', async (orig) => ({
  ...(await orig<typeof import('../src/sources/load')>()),
  loadSources: vi.fn(async () => ({ imdb: 'tt1', views: [], pending: [] })),
  knownBandwidthKbps: () => 20_000,
  awaitLaunchable: h.awaitLaunchable,
  recommendFor: h.recommendFor,
}));

const { prelaunch, setPrelaunchDeps } = await import('../src/player/prelaunch');

const http = { index: 0, playable: true, stream: { url: 'https://cdn/a.mkv' } };
const client = { index: 1, playable: true, client: true, status: 'cached', stream: { infoHash: 'abc', behaviorHints: { lastDebrid: 'client' }, laststream: { client: { copies: [{ infoHash: 'abc', fileIdx: 2 }], season: 1, episode: 3 } } } };
const req = { type: 'tv', id: '7', name: 'S', season: 1, episode: 3, key: 'tv:7', model: { key: 'tv:7', origLang: 'English' } };

afterEach(() => { setPrelaunchDeps(); vi.clearAllMocks(); h.bad.clear(); });

describe('prelaunch (dépendances réelles)', () => {
  it('écarte les sources en échec, puis débride la source « client » sur l’appareil', async () => {
    setPrelaunchDeps({ enabled: () => true, emit: () => undefined });
    h.bad.set('h:abc', 'mort');
    h.awaitLaunchable.mockImplementation(async (_loaded, opts) => {
      expect(opts.readable([http])).toBe(true);
      expect(opts.good(null)).toBe(false);
      expect(opts.stop()).toBe(false);
      opts.recommend([http, client]);
      return { loaded: _loaded, rec: { view: client, reason: 'VF', languageFallback: false } };
    });
    h.recommendFor.mockReturnValue(null);
    const out = await prelaunch(req as never);
    expect(h.recommendFor.mock.calls[0]?.[0]).toEqual([http]);
    expect(out?.status).toBe('ready');
    expect(h.resolve).toHaveBeenCalledWith([{ infoHash: 'abc', fileIdx: 2 }], { season: 1, episode: 3 }, expect.any(AbortSignal));
  });

  it('toutes en échec : on choisit quand même parmi toutes ; lien HTTP ou sans débrideur : rien à débrider', async () => {
    setPrelaunchDeps({ enabled: () => true, emit: () => undefined });
    h.bad.set('u:https://cdn/a.mkv', 'mort');
    h.awaitLaunchable.mockImplementation(async (loaded, opts) => { opts.recommend([http]); return { loaded, rec: { view: http, reason: '', languageFallback: false } }; });
    await prelaunch({ ...req, episode: 4 } as never);
    expect(h.resolve).not.toHaveBeenCalled();
    h.hasAny.mockReturnValue(false);
    h.awaitLaunchable.mockImplementation(async (loaded) => ({ loaded, rec: { view: client, reason: '', languageFallback: false } }));
    expect((await prelaunch({ ...req, episode: 5, model: null } as never))?.status).toBe('ready');
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('copie « client » pas en cache : rien n’est ajouté au débrideur sur un survol', async () => {
    setPrelaunchDeps({ enabled: () => true, emit: () => undefined });
    h.hasAny.mockReturnValue(true);
    const uncached = { ...client, status: 'uncached' };
    h.awaitLaunchable.mockImplementation(async (loaded) => ({ loaded, rec: { view: uncached, reason: '', languageFallback: false } }));
    expect((await prelaunch({ ...req, episode: 6 } as never))?.status).toBe('ready');
    expect(h.resolve).not.toHaveBeenCalled();
  });
});
