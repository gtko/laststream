import { describe, expect, it } from 'vitest';
import { createDocsAvailStore, parseKeys, parseVerdicts, sourceProfile } from '../src/lt/docs-avail.js';
import type { MetaBlob, MetaBlobStore } from '../src/lt/meta.js';

const up = (url: string, enabled = true) => ({ type: 'upstream' as const, name: 'x', url, enabled });

function blobStore(): MetaBlobStore & { data: Map<string, MetaBlob>; reads: number } {
  const data = new Map<string, MetaBlob>();
  const store = { data, reads: 0, get: async (k: string) => { store.reads += 1; return data.get(k); }, put: async (k: string, b: MetaBlob) => { data.set(k, b); } };
  return store;
}

describe('sourceProfile', () => {
  it('même profil pour les mêmes origines, sans tenir compte des clés ni de l’ordre', () => {
    const a = sourceProfile({ sources: [up('https://torrentio.strem.fun/alldebrid=KEY1/manifest.json'), up('https://b.example/x/manifest.json')] } as never);
    const b = sourceProfile({ sources: [up('https://b.example/y/manifest.json'), up('https://torrentio.strem.fun/realdebrid=KEY2/manifest.json')] } as never);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(sourceProfile({ sources: [up('https://b.example/manifest.json')] } as never));
  });

  it('sans source activée : null', () => {
    expect(sourceProfile({ sources: [] } as never)).toBeNull();
    expect(sourceProfile({ sources: [up('https://a.example/manifest.json', false)] } as never)).toBeNull();
  });
});

describe('parseKeys / parseVerdicts', () => {
  it('ne garde que les clés valides, distinctes, 60 au plus', () => {
    expect(parseKeys('movie:12,tv:3,movie:12,film:1,movie:0,tv:abc')).toEqual(['movie:12', 'tv:3']);
    expect(parseKeys(Array.from({ length: 80 }, (_, i) => `movie:${i + 1}`).join(',')).length).toBe(60);
    expect(parseVerdicts({ verdicts: [{ key: 'movie:1', ok: true }, { key: 'x', ok: true }, { key: 'tv:2', ok: 'oui' }, null] })).toEqual([{ key: 'movie:1', ok: true }]);
    expect(parseVerdicts({})).toEqual([]);
  });
});

describe('createDocsAvailStore', () => {
  it('écrit puis relit les verdicts d’un profil, partagés entre instances par le store', async () => {
    const blobs = blobStore();
    let now = 1_800_000_000_000;
    const a = createDocsAvailStore(blobs, () => now);
    await a.write('p1', [{ key: 'movie:1', ok: true }, { key: 'tv:2', ok: false }]);
    const b = createDocsAvailStore(blobs, () => now);
    expect(await b.read('p1', ['movie:1', 'tv:2', 'movie:3'])).toEqual({ 'movie:1': [1, 1_800_000_000], 'tv:2': [0, 1_800_000_000] });
    expect(await b.read('p2', ['movie:1'])).toEqual({});
    now += 93 * 24 * 3_600_000;
    const c = createDocsAvailStore(blobs, () => now);
    expect(await c.read('p1', ['movie:1'])).toEqual({});
  });

  it('relit le store au plus une fois par minute', async () => {
    const blobs = blobStore();
    const now = 1_800_000_000_000;
    const s = createDocsAvailStore(blobs, () => now);
    await s.read('p', ['movie:1']);
    await s.read('p', ['movie:1']);
    expect(blobs.reads).toBe(1);
  });

  it('sans store : mémoire seule', async () => {
    const s = createDocsAvailStore(undefined, () => 1_800_000_000_000);
    await s.write('p', [{ key: 'movie:9', ok: true }]);
    expect(await s.read('p', ['movie:9'])).toEqual({ 'movie:9': [1, 1_800_000_000] });
  });
});
