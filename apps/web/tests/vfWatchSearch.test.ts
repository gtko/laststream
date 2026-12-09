// « Prévenir quand la VF sort » : la recherche réelle (lastAddon, puis addons interrogés depuis l'appareil sans clé).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Stream } from '../src/data/stream';

const resolveImdbId = vi.fn(async (): Promise<{ imdb?: string; failed?: boolean }> => ({ imdb: 'tt1' }));
vi.mock('../src/data/imdbResolve', () => ({ resolveImdbId: () => resolveImdbId() }));
const fetchStreamsResult = vi.fn();
vi.mock('../src/data/sources', () => ({ fetchStreamsResult: (...a: unknown[]) => fetchStreamsResult(...a) }));
vi.mock('../src/data/series', () => ({
  fetchCanon: async () => null,
  episodeIds: async (req: { season: number; episode: number }, imdb: string) => ({ streamId: `${imdb}:${req.season}:${req.episode}`, season: req.season, episode: req.episode, altIds: ['kitsu:1'] }),
}));
const deviceStreams = vi.fn((): Stream[] => []);
const fetchDeviceStreams = vi.fn(async (targets: Array<{ addonId: string; url: string }>, hooks: { onAddon: (t: unknown, s: Stream[]) => void }) => { targets.forEach((t) => hooks.onAddon(t, deviceStreams())); });
vi.mock('../src/sources/deviceFetch', () => ({ fetchDeviceStreams: (t: never, h: never) => fetchDeviceStreams(t, h) }));

const dubDate = vi.fn(async (): Promise<unknown> => ({ ok: false }));
vi.mock('../src/data/lt', () => ({ dubDate: (...a: unknown[]) => dubDate(...(a as [])) }));

const { configureVfChecks, runVfChecks, searchDub } = await import('../src/data/vfWatch');
const { addWatch, vfFound, vfWatches } = await import('../src/data/vfWatchStore');

const w = { key: 'tv:73223', title: 'Black Clover', poster: '', season: 2, episode: 8, series: false, addedAt: 1 };
const res = (streams: Stream[], over: Record<string, unknown> = {}) => ({ streams, pending: [], ...over });

describe('searchDub', () => {
  beforeEach(() => { resolveImdbId.mockReset(); resolveImdbId.mockResolvedValue({ imdb: 'tt1' }); });

  it('sans IMDb : absence (null) ou échec réseau (undefined)', async () => {
    const deps = { streams: vi.fn(), device: vi.fn(), wait: vi.fn() };
    resolveImdbId.mockResolvedValueOnce({});
    expect(await searchDub(w, deps)).toBeNull();
    resolveImdbId.mockResolvedValueOnce({ failed: true });
    expect(await searchDub(w, deps)).toBeUndefined();
    expect(deps.streams).not.toHaveBeenCalled();
  });

  it('addons de l’appareil interrogés sans clé de débrideur ; config chiffrée ignorée', async () => {
    const device = vi.fn(async () => [{ name: 'Black Clover S02E08 VFF 1080p' }]);
    const streams = vi.fn(async () => res([{ name: 'VOSTFR' }], {
      deviceFetch: [
        { addonId: 'torrentio', url: 'https://torrentio.strem.fun/providers=yts|alldebrid=SECRETKEY123/stream/series/tt1:2:8.json' },
        { addonId: 'opaque', url: 'https://x.example/eyJhbGciOiJIUzI1NiJ9abcdefghijk/stream/series/tt1:2:8.json' },
      ],
    }));
    expect(await searchDub(w, { streams, device, wait: vi.fn() })).toBe('VFF');
    expect(device).toHaveBeenCalledWith([{ addonId: 'torrentio', url: 'https://torrentio.strem.fun/providers=yts/stream/series/tt1:2:8.json' }]);
  });

  it('recherche encore en cours : un second regard après 6 s', async () => {
    const wait = vi.fn(async () => undefined);
    const streams = vi.fn()
      .mockResolvedValueOnce(res([], { pending: ['torrentio'] }))
      .mockResolvedValueOnce(res([{ name: 'Show S02E08 MULTi 1080p WEB' }]));
    expect(await searchDub(w, { streams, device: vi.fn(), wait })).toBe('MULTI');
    expect(wait).toHaveBeenCalledWith(6_000);
    const none = vi.fn().mockResolvedValue(res([], { pending: ['x'] }));
    expect(await searchDub(w, { streams: none, device: vi.fn(), wait })).toBeNull();
  });
});

describe('searchDub en anglais', () => {
  it('cherche le doublage de la langue de l’attente', async () => {
    resolveImdbId.mockResolvedValue({ imdb: 'tt1' });
    const streams = vi.fn(async () => res([{ name: 'Show S02E08 VFF' }, { name: 'Show S02E08 English Dub 1080p' }]));
    expect(await searchDub({ ...w, lang: 'en' }, { streams, device: vi.fn(), wait: vi.fn() })).toBe('EN');
  });
});

describe('passage avec les vraies dépendances', () => {
  beforeEach(() => { localStorage.clear(); fetchStreamsResult.mockReset(); resolveImdbId.mockResolvedValue({ imdb: 'tt1' }); });

  it('demande les torrents (noms seulement) avec l’identifiant de flux de l’épisode, puis annonce', async () => {
    const onFound = vi.fn();
    configureVfChecks({ profile: () => 'p9', onFound });
    addWatch('p9', w, 1);
    fetchStreamsResult.mockResolvedValue(res([], { deviceFetch: [{ addonId: 'a', url: 'https://a.example/stream/series/tt1:2:8.json' }] }));
    deviceStreams.mockReturnValueOnce([{ name: 'Black Clover S02E08 TRUEFRENCH 1080p' }]);
    expect(await runVfChecks()).toBe(1);
    expect(fetchStreamsResult).toHaveBeenCalledWith('tv', 'tt1', 2, 8, { torrents: true, streamId: 'tt1:2:8', altIds: ['kitsu:1'] });
    expect(onFound).toHaveBeenCalledWith(expect.objectContaining({ tag: 'VF', season: 2, episode: 8 }));
    expect(vfFound('p9')[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('erreur de recherche : l’attente reste, rien n’est annoncé', async () => {
    const onFound = vi.fn();
    configureVfChecks({ profile: () => 'p9', onFound });
    addWatch('p9', w, 1);
    fetchStreamsResult.mockRejectedValue(new Error('réseau'));
    expect(await runVfChecks()).toBe(0);
    expect(onFound).not.toHaveBeenCalled();
  });
});

describe('prédiction avec les vraies dépendances', () => {
  beforeEach(() => { localStorage.clear(); fetchStreamsResult.mockReset(); fetchStreamsResult.mockResolvedValue(res([])); dubDate.mockReset(); });

  it('envoie série, langue et épisodes ; garde la date prévue', async () => {
    configureVfChecks({ profile: () => 'p8', onFound: () => undefined });
    addWatch('p8', { ...w, lang: 'en' }, 1);
    dubDate.mockResolvedValue({ ok: true, episodes: [{ season: 2, episode: 8, date: '2026-12-19', sure: true }], platform: 'Crunchyroll', source: 'https://x.fr' });
    await runVfChecks();
    expect(dubDate).toHaveBeenCalledWith({ tmdbId: 73223, lang: 'en', title: 'Black Clover', episodes: [{ season: 2, episode: 8, airDate: '', name: '' }] });
    expect(vfWatches('p8')[0]?.predicted).toMatchObject({ platform: 'Crunchyroll', episodes: [{ date: '2026-12-19' }] });
  });

  it('limite atteinte (429) : notée, pas reposée ; autre échec : reposée au passage suivant', async () => {
    configureVfChecks({ profile: () => 'p7', onFound: () => undefined });
    addWatch('p7', w, 1);
    dubDate.mockRejectedValueOnce(Object.assign(new Error('quota'), { status: 429 }));
    await runVfChecks();
    expect(vfWatches('p7')[0]?.predicted?.episodes).toEqual([]);
    localStorage.clear();
    addWatch('p7', w, 1);
    dubDate.mockRejectedValueOnce(new Error('réseau'));
    await runVfChecks();
    expect(vfWatches('p7')[0]?.predicted).toBeUndefined();
  });
});
