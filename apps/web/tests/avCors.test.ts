// AVPlayer lit par fetch() (CORS) ; une source qui refuse la lecture par la page repasse par <video>.
import { beforeEach, describe, expect, it } from 'vitest';
import { corsReadable, isFetchRefusal, resetCorsMemo } from '../src/player/avSupport';

const ok = (async () => new Response('ab', { status: 206 })) as unknown as typeof fetch;
const refused = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
const never = ((_u: string, init: RequestInit) => new Promise((_r, reject) => {
  init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
})) as unknown as typeof fetch;

describe('corsReadable', () => {
  beforeEach(() => resetCorsMemo());

  it('vrai quand la page peut lire la source', async () => {
    expect(await corsReadable('https://cdn.example.org/a.mkv', { fetchImpl: ok })).toBe(true);
  });

  it('faux quand le navigateur refuse la lecture (lien de débrideur sans CORS)', async () => {
    expect(await corsReadable('https://mylumio.tv/play/x', { fetchImpl: refused })).toBe(false);
  });

  it('mémorise la réponse par adresse', async () => {
    await corsReadable('https://mylumio.tv/play/y', { fetchImpl: refused });
    expect(await corsReadable('https://mylumio.tv/play/y', { fetchImpl: ok })).toBe(false);
  });

  it('un délai dépassé laisse sa chance à AVPlayer', async () => {
    expect(await corsReadable('https://slow.example.org/a.mkv', { fetchImpl: never, timeoutMs: 20 })).toBe(true);
  });

  it('adresses non http : rien à vérifier', async () => {
    expect(await corsReadable('blob:https://app/1', { fetchImpl: refused })).toBe(true);
  });
});

describe('isFetchRefusal', () => {
  it('reconnaît un refus réseau ou CORS', () => {
    expect(isFetchRefusal(new TypeError('Failed to fetch'))).toBe(true);
    expect(isFetchRefusal(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(isFetchRefusal(new Error('Load failed'))).toBe(true);
  });
  it('ignore les autres erreurs', () => {
    expect(isFetchRefusal(new Error('av:decoder'))).toBe(false);
    expect(isFetchRefusal(null)).toBe(false);
  });
});
