// Lancement d'une source dans chaque moteur (lecteur natif Android, mpv de la coque, AVPlayer), fichier téléchargé, film libre de la démo,
// course perdue et moteur qui refuse le chargement. Lecture réelle (playBest de session.ts) ; moteurs, choix du moteur et réseau simulés.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';
import { clearCache } from '../src/data/transport';
import { toSourceViews, type SourceView } from '../src/sources/info';
import type { OfflineSource } from '../src/downloads/offline';

const h = vi.hoisted(() => ({
  load: vi.fn(async (_o: { url: string }) => undefined),
  closeNow: vi.fn(),
  created: [] as string[],
  choose: { engine: null as null | Record<string, unknown> | Error },
  offline: { src: null as null | object },
  demo: { on: false },
}));

/** Moteur simulé : toute méthode existe et ne fait rien ; `load` et `closeNow` sont suivis. */
function fakeEngine(kind: string) {
  h.created.push(kind);
  const base: Record<string, unknown> = { kind, load: h.load, closeNow: h.closeNow, state: () => ({ paused: false, time: 0, duration: 0, buffered: [], volume: 1, muted: false, buffering: false }), supportsPip: () => false };
  return new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : k === 'then' ? undefined : () => undefined) });
}

vi.mock('../src/player/engines.js', async (orig) => ({
  ...(await orig<object>()),
  NativeEngine: function NativeEngine() { return fakeEngine('native'); },
  MpvEngine: function MpvEngine() { return fakeEngine('mpv'); },
}));
vi.mock('../src/player/avEngine', () => ({ AvEngine: function AvEngine() { return fakeEngine('av'); } }));
vi.mock('../src/player/avSupport', async (orig) => ({ ...(await orig<object>()), corsReadable: async () => true }));
vi.mock('../src/player/engine', async (orig) => {
  const actual = await orig<typeof import('../src/player/engine')>();
  return {
    ...actual,
    chooseEngine: (i: Parameters<typeof actual.chooseEngine>[0]) => {
      const c = h.choose.engine;
      if (c instanceof Error) throw c;
      return c ? { viaServer: false, label: 'simulé', reason: '', ...c } : actual.chooseEngine(i);
    },
  };
});
vi.mock('../src/sources/debridClient', async (orig) => ({
  ...(await orig<object>()),
  debrid: () => ({ hasAny: () => true, setHandlers: () => undefined, resolve: async () => { throw Object.assign(new Error('x'), { code: 'not_ready' }); }, recoverShared: async () => { throw new Error('x'); } }),
}));
vi.mock('../src/downloads/offline', async (orig) => ({ ...(await orig<object>()), offlineSourceFor: async () => h.offline.src }));
vi.mock('../src/data/demo', async (orig) => ({ ...(await orig<object>()), isDemo: () => h.demo.on }));
vi.mock('../src/player/sessionFailover', async (orig) => ({ ...(await orig<object>()), failover: vi.fn(), localFailure: vi.fn() }));

const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
document.body.innerHTML = indexHtml.slice(indexHtml.indexOf('<body>') + 6, indexHtml.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
const { clearSourceCache } = await import('../src/sources/load');
const { playBest, searchInstead, searchAndPlay } = await import('../src/player/session');
const { S } = await import('../src/player/sessionState');
const { failover, localFailure } = await import('../src/player/sessionFailover');

const URL_A = 'https://archive.org/download/n/a.mp4';
const REQUEST = { type: 'movie' as const, id: '10', name: 'Nosferatu', key: 'movie:10', imdb: 'tt0013442' };
const H2 = 'b2'.repeat(20);
const stream = (url: string | undefined) => ({
  url, infoHash: url ? undefined : H2,
  behaviorHints: { filename: 'a.mp4', videoSize: 1e9, ...(url ? {} : { lastDebrid: 'client' }) },
  laststream: { ...(url ? {} : { client: { copies: [{ infoHash: H2, fileIdx: 0 }] } }), resolution: '1080p', height: 1080, source: 'WEB-DL', codec: 'AVC', hdr: [], languages: ['fr'], cached: true, score: 60, estBitrateKbps: 5000 },
});
const loadedOf = (streams: unknown[]) => ({ imdb: 'tt0013442', views: toSourceViews(streams as never), pending: [] as string[] });
const playChosen = (url: string | undefined) => {
  const loaded = loadedOf([stream(url)]);
  void playBest({ ...REQUEST }, null, { force: true, resume: 'none', partyLang: 'fr', chosen: loaded.views[0] as SourceView, chosenLoaded: loaded }).catch(() => undefined);
};
const loadedUrl = () => vi.waitFor(() => { expect(h.load).toHaveBeenCalled(); return h.load.mock.calls[0]![0].url; }, { timeout: 10_000 });
const offlineSource = (): OfflineSource => ({ id: 'movie:10', platform: 'web', url: 'blob:film', filename: 'Film.mkv', container: 'mkv', quality: '1080p', size: 1e9, release: () => undefined });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  reloadSettings(); clearCache(); clearSourceCache();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  h.load.mockReset(); h.load.mockResolvedValue(undefined);
  h.closeNow.mockClear();
  h.choose.engine = null; h.offline.src = null; h.demo.on = false;
  vi.mocked(failover).mockClear(); vi.mocked(localFailure).mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('lancement dans chaque moteur', () => {
  it('lecteur natif Android : le fichier téléchargé est chargé tel quel, puis la recherche referme le lecteur natif', async () => {
    h.offline.src = offlineSource();
    h.choose.engine = { engine: 'native' };
    void playBest({ ...REQUEST }, null, { force: true, resume: 'none' }).catch(() => undefined);
    expect(await loadedUrl()).toBe('blob:film');
    await vi.waitFor(() => expect(S.P && S.P.engine && S.P.engine.kind).toBe('native'));
    expect(document.body.textContent).toContain('Lecture du fichier téléchargé');
    h.choose.engine = null;
    void searchInstead(S.P!, 0);
    expect(h.closeNow).toHaveBeenCalled();
    expect(document.body.textContent).toContain('Recherche de la meilleure source');
  });

  it('mpv de la coque : la source est chargée dans mpv', async () => {
    h.choose.engine = { engine: 'mpv', backend: 'mpv' };
    playChosen(URL_A);
    expect(await loadedUrl()).toBe(URL_A);
    expect(S.P!.engine!.kind).toBe('mpv');
  });

  it('AVPlayer : chargé à la demande, la source y est lue', async () => {
    h.choose.engine = { engine: 'av' };
    playChosen(URL_A);
    expect(await loadedUrl()).toBe(URL_A);
    expect(h.created).toContain('av');
  });

  it('film libre de la démo : lu comme une copie locale depuis le serveur', async () => {
    h.demo.on = true;
    h.choose.engine = { engine: 'native' };
    void playBest({ ...REQUEST, key: 'movie:133701', id: '133701' }, null, { force: true, resume: 'none' }).catch(() => undefined);
    expect(await loadedUrl()).toBe('http://localhost:7000/demo/media/tears-of-steel-1080p.mp4');
  });
});

describe('échecs au lancement', () => {
  it('moteur qui refuse le chargement : bascule automatique avec le message du moteur', async () => {
    h.choose.engine = { engine: 'native' };
    h.load.mockRejectedValue(new Error('fichier illisible'));
    playChosen(URL_A);
    await vi.waitFor(() => expect(failover).toHaveBeenCalledWith('fichier illisible'), { timeout: 10_000 });
  });

  it('aucune source préparée : le panneau des sources liste les échecs', async () => {
    playChosen(undefined);
    await vi.waitFor(() => expect(document.body.textContent).toContain('pas encore prête chez le débrideur'), { timeout: 10_000 });
    expect(S.P!.view).toBeNull();
  });

  it('fichier téléchargé dont le moteur ne peut être choisi : échec local avec la raison', async () => {
    h.offline.src = offlineSource();
    h.choose.engine = new Error('moteur absent');
    void playBest({ ...REQUEST }, null, { force: true, resume: 'none' }).catch(() => undefined);
    await vi.waitFor(() => expect(localFailure).toHaveBeenCalledWith('error', 'moteur absent'), { timeout: 10_000 });
  });

  it('titre pas encore diffusé sans source : la date de diffusion est annoncée', async () => {
    h.choose.engine = { engine: 'mpv', backend: 'mpv' };
    playChosen(URL_A);
    await loadedUrl();
    await searchAndPlay(S.P!, { ...REQUEST }, { noCache: true, notYetAired: '2027-03-01' });
    expect(document.body.textContent).toContain('Pas encore disponible');
  });
});
