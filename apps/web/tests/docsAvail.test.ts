import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHE_NO_MS, DEADLINE_MS, CACHE_OLD_NO_MS, isOldRelease, clearDocsAvailMemory, docVerdict, filterDocsAvailable, keylessStreamUrl, MAX_PARALLEL, type DocsAvailDeps } from '../src/data/docsAvail';
import type { StreamsResult } from '../src/data/sources';

function memStore(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}

function deps(over: Partial<DocsAvailDeps> & { results?: Record<string, StreamsResult> } = {}): DocsAvailDeps & { calls: string[] } {
  const calls: string[] = [];
  const results = over.results ?? {};
  return {
    calls,
    imdbOf: async (_t, id) => `tt${id}`,
    streams: async (_t, imdb) => { calls.push(imdb); return results[imdb] ?? { streams: [], pending: [] }; },
    status: async () => ({ pending: [], count: 0 }),
    device: async () => 0,
    sharedRead: async () => ({}),
    sharedWrite: async () => {},
    wait: (ms) => (ms === DEADLINE_MS ? new Promise<void>(() => {}) : Promise.resolve()),
    now: () => 1_000_000_000,
    store: memStore(),
    ...over,
  };
}

const item = (id: number) => ({ type: 'movie' as const, id, key: `movie:${id}` });
const one = { streams: [{ name: 'x' }], pending: [] };

beforeEach(() => clearDocsAvailMemory());

describe('keylessStreamUrl', () => {
  it('retire les clés de débrideur d’une configuration Torrentio', () => {
    expect(keylessStreamUrl('https://torrentio.strem.fun/providers=yts,eztv|language=french|alldebrid=AbCdEf1234567890XyZ/stream/movie/tt123.json'))
      .toBe('https://torrentio.strem.fun/providers=yts,eztv%7Clanguage=french/stream/movie/tt123.json');
    expect(keylessStreamUrl('https://torrentio.strem.fun/realdebrid=ABCDEFGHIJKLMNOPQRSTUVWXYZ12/stream/movie/tt1.json'))
      .toBe('https://torrentio.strem.fun/stream/movie/tt1.json');
  });

  it('refuse une configuration opaque, un jeton inconnu ou des paramètres de requête', () => {
    expect(keylessStreamUrl('https://comet.example/eyJkZWJyaWRBcGlLZXkiOiJhYmMifQ/stream/movie/tt1.json')).toBeNull();
    expect(keylessStreamUrl('https://x.example/apikey=AbCdEf1234567890XyZ12345/stream/movie/tt1.json')).toBeNull();
    expect(keylessStreamUrl('https://x.example/stream/movie/tt1.json?key=1')).toBeNull();
    expect(keylessStreamUrl('pas une url')).toBeNull();
  });

  it('garde une adresse sans configuration', () => {
    expect(keylessStreamUrl('https://addon.example/stream/series/tt1%3A1%3A1.json')).toBe('https://addon.example/stream/series/tt1%3A1%3A1.json');
  });
});

describe('docVerdict', () => {
  it('disponible dès qu’un flux revient, et mémorisé', async () => {
    const d = deps({ results: { tt1: one } });
    expect(await docVerdict('movie', 1, d)).toBe('yes');
    clearDocsAvailMemory();
    expect(await docVerdict('movie', 1, d)).toBe('yes');
    expect(d.calls).toEqual(['tt1']);
  });

  it('absent revérifié après 24 h', async () => {
    let now = 1_000_000_000;
    const d = deps({ now: () => now });
    expect(await docVerdict('movie', 2, d)).toBe('no');
    now += CACHE_NO_MS + 1;
    clearDocsAvailMemory();
    await docVerdict('movie', 2, d);
    expect(d.calls).toEqual(['tt2', 'tt2']);
  });

  it('titre sorti depuis plus de 6 mois : absent gardé 30 jours, disponible 3 mois', async () => {
    let now = Date.parse('2026-12-07');
    const d = deps({ now: () => now, results: { tt8: one } });
    expect(await docVerdict('movie', 7, d, { date: '2020-01-01' })).toBe('no');
    expect(await docVerdict('movie', 8, d, { date: '2020-01-01' })).toBe('yes');
    now += CACHE_OLD_NO_MS - 1000;
    clearDocsAvailMemory();
    await docVerdict('movie', 7, d, { date: '2020-01-01' });
    expect(d.calls).toEqual(['tt7', 'tt8']);
    now += 2000;
    clearDocsAvailMemory();
    await docVerdict('movie', 7, d, { date: '2020-01-01' });
    await docVerdict('movie', 8, d, { date: '2020-01-01' });
    expect(d.calls).toEqual(['tt7', 'tt8', 'tt7']);
  });

  it('ancienneté : plus de 6 mois après la sortie, date inconnue comptée récente', () => {
    const now = Date.parse('2026-12-07');
    expect(isOldRelease('2026-05-01', now)).toBe(true);
    expect(isOldRelease('2026-10-01', now)).toBe(false);
    expect(isOldRelease(undefined, now)).toBe(false);
    expect(isOldRelease('n/a', now)).toBe(false);
  });

  it('interroge depuis l’appareil seulement les adresses sans clé', async () => {
    const seen: string[][] = [];
    const d = deps({
      results: { tt3: { streams: [], pending: [], deviceFetch: [
        { addonId: 'Torrentio', url: 'https://torrentio.strem.fun/alldebrid=AbCdEf1234567890XyZ/stream/movie/tt3.json' },
        { addonId: 'Comet', url: 'https://comet.example/eyJkZWJyaWRBcGlLZXkiOiJhYmMifQ/stream/movie/tt3.json' },
      ] } },
      device: async (targets) => { seen.push(targets.map((t) => t.url)); return 2; },
    });
    expect(await docVerdict('movie', 3, d)).toBe('yes');
    expect(seen).toEqual([['https://torrentio.strem.fun/stream/movie/tt3.json']]);
  });

  it('recherche lente : repasse voir l’état, incertain non mémorisé', async () => {
    const d = deps({ results: { tt4: { streams: [], pending: ['slow'] } }, status: async () => ({ pending: ['slow'], count: 0 }) });
    expect(await docVerdict('movie', 4, d)).toBe('unknown');
    const ok = deps({ results: { tt5: { streams: [], pending: ['slow'] } }, status: async () => ({ pending: [], count: 3 }) });
    expect(await docVerdict('movie', 5, ok)).toBe('yes');
  });

  it('sans identifiant IMDb : absent', async () => {
    expect(await docVerdict('movie', 6, deps({ imdbOf: async () => null }))).toBe('no');
  });
});

describe('filterDocsAvailable', () => {
  it('garde l’ordre, ne vérifie que ce qu’il faut pour remplir la rangée', async () => {
    const d = deps({ results: { tt1: one, tt3: one, tt4: one, tt5: one } });
    const out = await filterDocsAvailable([1, 2, 3, 4, 5, 6, 7, 8].map(item), 2, d);
    expect(out.map((i) => i.id)).toEqual([1, 3]);
    expect(d.calls).toEqual(['tt1', 'tt2', 'tt3']);
  });

  it('serveur injoignable : rien n’est masqué', async () => {
    const d = deps({ streams: async () => { throw new Error('offline'); } });
    const out = await filterDocsAvailable([1, 2].map(item), 5, d);
    expect(out.map((i) => i.id)).toEqual([1, 2]);
  });

  it('mémoire partagée : aucune vérification pour les titres déjà connus du serveur', async () => {
    const now = 1_000_000_000_000;
    const d = deps({ now: () => now, sharedRead: async () => ({ 'movie:1': [0, now / 1000 - 60], 'movie:2': [1, now / 1000 - 60], 'movie:3': [1, now / 1000 - 60] }) });
    const out = await filterDocsAvailable([1, 2, 3].map(item), 5, d);
    expect(out.map((i) => i.id)).toEqual([2, 3]);
    expect(d.calls).toEqual([]);
  });

  it('verdict partagé trop vieux pour un titre récent : revérifié', async () => {
    const now = Date.parse('2026-12-07');
    const d = deps({ now: () => now, results: { tt1: one }, sharedRead: async () => ({ 'movie:1': [0, now / 1000 - 2 * 86_400] }) });
    const out = await filterDocsAvailable([{ ...item(1), date: '2026-12-01' }], 5, d);
    expect(out.map((i) => i.id)).toEqual([1]);
    expect(d.calls).toEqual(['tt1']);
  });

  it('au-delà du délai : affiche les titres en cours, puis signale ceux qui sont absents', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const absent: string[] = [];
    const d = deps({
      results: { tt1: one },
      streams: async (_t, imdb) => { if (imdb === 'tt2') await gate; return imdb === 'tt1' ? one : { streams: [], pending: [] }; },
      wait: (ms) => new Promise((r) => setTimeout(r, ms === 1000 ? 20 : 0)),
    });
    const out = await filterDocsAvailable([1, 2].map(item), 5, d, { deadlineMs: 1000, onAbsent: (k) => absent.push(k) });
    expect(out.map((i) => i.id)).toEqual([1, 2]);
    release();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(absent).toEqual(['movie:2']);
  });

  it('ne lance jamais plus de MAX_PARALLEL vérifications à la fois', async () => {
    let live = 0;
    let peak = 0;
    const d = deps({ streams: async () => { live += 1; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live -= 1; return one; } });
    const ids = Array.from({ length: 2 * MAX_PARALLEL }, (_, i) => i + 1);
    await Promise.all([filterDocsAvailable(ids.slice(0, MAX_PARALLEL).map(item), MAX_PARALLEL, d), filterDocsAvailable(ids.slice(MAX_PARALLEL).map(item), MAX_PARALLEL, d)]);
    expect(peak).toBeLessThanOrEqual(MAX_PARALLEL);
  });
});

describe('envoi au serveur', () => {
  it('regroupe les verdicts vérifiés ici et les envoie en un lot', async () => {
    vi.useFakeTimers();
    try {
      const sent: Array<Array<{ key: string; ok: boolean }>> = [];
      const d = deps({ results: { tt1: one }, sharedWrite: async (v) => { sent.push(v); } });
      await docVerdict('movie', 1, d);
      await docVerdict('movie', 2, d);
      expect(sent).toEqual([]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent).toEqual([[{ key: 'movie:1', ok: true }, { key: 'movie:2', ok: false }]]);
    } finally {
      vi.useRealTimers();
    }
  });
});
