// Port réseau de l'application (data/network.ts) et ports des domaines qui n'appellent pas le réseau eux-mêmes
// (ml/net.ts, faces/net.ts) : chaque requête passe par l'adaptateur branché par la racine de composition.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { wireNetwork } from '../src/composition';
import { httpFetch, openSocket } from '../src/data/network';
import { charModel, prepareChars } from '../src/faces/characters';
import { DINO_URL, HEADS_URL } from '../src/faces/charModel';
import * as facesNet from '../src/faces/net';
import { lookupWord } from '../src/karaoke/dict';
import { fetchFirst } from '../src/ml/modelCache';
import { fetchExternalSubtitles } from '../src/player/extsubs';
import { probeRange } from '../src/player/webaudio/policy';

vi.mock('onnxruntime-web/wasm', () => ({
  env: { wasm: {} },
  Tensor: class {},
  InferenceSession: { create: vi.fn(async () => ({ inputNames: ['x'], outputNames: ['y'], run: async () => ({}) })) },
}));

const globalFetch = (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init);

afterEach(() => {
  vi.unstubAllGlobals();
  wireNetwork(globalFetch);
});

describe('adaptateur réseau (data/network.ts)', () => {
  it('httpFetch transmet la requête au fetch du navigateur', async () => {
    const fetchMock = vi.fn(async () => new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
    const res = await httpFetch('https://exemple.test/a', { method: 'HEAD' });
    expect(await res.text()).toBe('ok');
    expect(fetchMock).toHaveBeenCalledWith('https://exemple.test/a', { method: 'HEAD' });
  });

  it('openSocket ouvre une WebSocket sur l’adresse donnée', () => {
    const opened: string[] = [];
    vi.stubGlobal('WebSocket', class { constructor(url: string) { opened.push(url); } });
    openSocket('wss://exemple.test/ws');
    expect(opened).toEqual(['wss://exemple.test/ws']);
  });
});

describe('ports réseau des domaines (ml/net.ts, faces/net.ts)', () => {
  it('les deux ports exposent la même forme', () => {
    expect(Object.keys(facesNet).sort()).toEqual(['netFetch', 'provideFetch']);
  });

  for (const path of ['../src/ml/net', '../src/faces/net']) {
    it(`${path} : refuse tant qu’aucun adaptateur n’est branché, puis passe par celui fourni`, async () => {
      vi.resetModules();
      const port = (await import(path)) as typeof import('../src/ml/net');
      await expect(port.netFetch('https://exemple.test/m')).rejects.toThrow('network_not_provided');
      const adapter = vi.fn(async () => new Response('modèle'));
      port.provideFetch(adapter);
      expect(await (await port.netFetch('https://exemple.test/m', { mode: 'cors' })).text()).toBe('modèle');
      expect(adapter).toHaveBeenCalledWith('https://exemple.test/m', { mode: 'cors' });
    });
  }

  it('la racine de composition branche data/network.ts par défaut', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([7])));
    vi.stubGlobal('fetch', fetchMock);
    wireNetwork();
    expect(new Uint8Array(await fetchFirst(['https://exemple.test/modele.bin']))).toEqual(new Uint8Array([7]));
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('domaines branchés sur le port', () => {
  it('modèles (ml) : premier fichier lisible, par l’adaptateur', async () => {
    const adapter = vi.fn(async (url: RequestInfo | URL) => (String(url).endsWith('/b') ? new Response(new Uint8Array([1, 2])) : new Response('', { status: 503 })));
    wireNetwork(adapter);
    expect(new Uint8Array(await fetchFirst(['https://exemple.test/a', 'https://exemple.test/b']))).toEqual(new Uint8Array([1, 2]));
    expect(adapter).toHaveBeenCalledTimes(2);
  });

  it('dictionnaire (karaoké) : Wiktionnaire français et anglais interrogés par l’adaptateur', async () => {
    const urls: string[] = [];
    wireNetwork(async (url) => { urls.push(String(url)); return new Response('', { status: 404 }); });
    expect(await lookupWord('maison', 'fr', 'fr')).toBeNull();
    expect(await lookupWord('house', 'en', 'en')).toBeNull();
    expect(urls.some((u) => u.startsWith('https://fr.wiktionary.org/'))).toBe(true);
    expect(urls.some((u) => u.startsWith('https://en.wiktionary.org/'))).toBe(true);
  });

  it('sous-titres externes et sonde Range : par le port de l’application', async () => {
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchExternalSubtitles({ imdbId: 'tt0000001', type: 'movie' } as never, null, 'fr')).toEqual([]);
    expect(await probeRange('https://exemple.test/film.mkv')).toBe('norange');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('modèle embarqué (floutage) : sonde HEAD par le port de l’application', async () => {
    vi.resetModules();
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { hasBundledModel } = await import('../src/sensitive/bundled');
    expect(await hasBundledModel()).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('lsmodel'), expect.objectContaining({ method: 'HEAD' }));
  });
});

describe('modèles des personnages : la page télécharge, le travailleur calcule', () => {
  it('charModel renvoie les octets du modèle, ou une erreur explicite sur un statut en échec', async () => {
    wireNetwork(async (url) => (String(url).endsWith('/ok') ? new Response(new Uint8Array([1, 2, 3])) : new Response('', { status: 404 })));
    expect(new Uint8Array(await charModel('https://exemple.test/ok'))).toEqual(new Uint8Array([1, 2, 3]));
    await expect(charModel('https://exemple.test/absent')).rejects.toThrow('model-http-404');
  });

  it('prepareChars transmet au travailleur les octets des deux modèles', async () => {
    const fetched: string[] = [];
    wireNetwork(async (url) => { fetched.push(String(url)); return new Response(new Uint8Array([9])); });
    const posted: Array<{ op: string; models?: { dino: ArrayBuffer; heads: ArrayBuffer } }> = [];
    vi.stubGlobal('Worker', class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      postMessage(msg: { id: number; op: string; models?: { dino: ArrayBuffer; heads: ArrayBuffer } }): void {
        posted.push(msg);
        queueMicrotask(() => this.onmessage?.({ data: { id: msg.id, ok: true } }));
      }
    });
    await prepareChars();
    expect(fetched.sort()).toEqual([DINO_URL, HEADS_URL].sort());
    const [load] = posted;
    expect(posted).toHaveLength(1);
    expect(load?.op).toBe('load');
    expect(new Uint8Array(load?.models?.dino ?? new ArrayBuffer(0))).toEqual(new Uint8Array([9]));
  });

  it('le travailleur ne télécharge rien : sans les octets des modèles, il refuse ; avec, il charge', async () => {
    const replies: Array<{ id: number; ok: boolean; error?: string }> = [];
    vi.spyOn(globalThis, 'postMessage').mockImplementation((msg: unknown) => { replies.push(msg as never); });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/faces/charWorker');
    const handler = (globalThis as unknown as { onmessage: (e: { data: unknown }) => Promise<void> }).onmessage;
    await handler({ data: { id: 1, op: 'load' } });
    await handler({ data: { id: 2, op: 'load', models: { dino: new ArrayBuffer(1), heads: new ArrayBuffer(1) } } });
    expect(replies).toEqual([{ id: 1, ok: false, error: 'char-models-missing' }, { id: 2, ok: true }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
