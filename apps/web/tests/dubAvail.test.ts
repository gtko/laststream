// Pastilles « VF » d'une saison : déduction, et surtout nombre de recherches plafonné.
import { describe, expect, it, vi } from 'vitest';
import { inferDubs, nextProbe, noteSearch, PAUSE_MS, PER_DAY, PER_OPEN, probeDub, seasonDubs, type DubDeps, type DubMark, type DubState } from '../src/data/dubAvail';
import type { Stream } from '../src/data/stream';
import type { StreamsResult } from '../src/data/sources';

vi.mock('../src/data/imdbResolve', () => ({ resolveImdbId: async () => ({ imdb: 'tt1', tried: [] }) }));

const EPS = Array.from({ length: 13 }, (_, i) => ({ episode: i + 1, airDate: '2026-12-01' }));
const NOW = Date.parse('2026-12-30T12:00:00Z');

function harness(dubbedUpTo: number, over: Partial<DubDeps> = {}) {
  const data = new Map<string, string>();
  const clock = { now: NOW };
  const asked: number[] = [];
  const deps: DubDeps = {
    probe: async ({ episode: e }) => { asked.push(e); return e <= dubbedUpTo ? 1 : 0; },
    sharedRead: async () => ({}),
    sharedWrite: vi.fn(async () => undefined),
    wait: async () => undefined,
    now: () => clock.now,
    store: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } },
    ...over,
  };
  let marks = new Map<number, DubMark>();
  const open = (id = '73223', alive = () => true) => seasonDubs({ id, season: 2, lang: 'fr', eps: EPS, alive, onMarks: (m) => { marks = m; } }, deps);
  return { deps, asked, clock, open, marks: () => marks };
}

describe('déduction', () => {
  it('doublé avant un épisode doublé, pas doublé après un épisode qui ne l’est pas, inconnu entre les deux', () => {
    const m = inferDubs(new Map<number, DubState>([[5, 1], [9, 0]]), EPS);
    expect(m.get(5)).toEqual({ dubbed: true, sure: true });
    expect(m.get(2)).toEqual({ dubbed: true, sure: false });
    expect(m.get(13)).toEqual({ dubbed: false, sure: false });
    expect(m.has(7)).toBe(false);
  });
  it('demande le dernier diffusé, puis le milieu', () => {
    expect(nextProbe(new Map(), EPS)).toBe(13);
    expect(nextProbe(new Map<number, DubState>([[13, 0]]), EPS)).toBe(7);
    expect(nextProbe(new Map<number, DubState>([[13, 1]]), EPS)).toBeNull();
  });
});

describe('nombre de recherches', () => {
  it('saison entièrement doublée : une seule recherche, puis aucune à la réouverture', async () => {
    const h = harness(13);
    await h.open();
    expect(h.asked).toEqual([13]);
    expect([...h.marks().values()].every((m) => m.dubbed)).toBe(true);
    await h.open();
    expect(h.asked).toEqual([13]);
  });

  it('doublage en cours : au plus PER_OPEN par ouverture, la suite à l’ouverture suivante', async () => {
    const h = harness(10);
    await h.open();
    expect(h.asked).toHaveLength(PER_OPEN);
    await h.open();
    expect(h.asked.length).toBeLessThanOrEqual(5);
    expect(h.marks().get(10)?.dubbed).toBe(true);
    expect(h.marks().get(11)?.dubbed).toBe(false);
    expect(h.marks().size).toBe(13);
  });

  it('plafond par jour, toutes séries confondues', async () => {
    const h = harness(10);
    for (let i = 1; i <= 20; i += 1) await h.open(String(i));
    expect(h.asked).toHaveLength(PER_DAY);
  });

  it('échec : arrêt immédiat et pause pour toutes les séries', async () => {
    const probe = vi.fn(async (): Promise<DubState> => { throw new Error('429'); });
    const h = harness(0, { probe });
    await h.open('1');
    await h.open('2');
    expect(probe).toHaveBeenCalledTimes(1);
    h.clock.now += PAUSE_MS;
    await h.open('2');
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('fiche quittée : aucune recherche ; réponse partagée par le serveur : aucune recherche', async () => {
    const h = harness(13);
    await h.open('1', () => false);
    expect(h.asked).toEqual([]);
    const s = harness(13, { sharedRead: async () => ({ 'dub-fr:73223:2:13': [1, NOW / 1000 - 60] }) });
    await s.open();
    expect(s.asked).toEqual([]);
    expect(s.marks().get(13)).toEqual({ dubbed: true, sure: true });
  });

  it('sans doublage : redemandé après 12 h seulement', async () => {
    const h = harness(0);
    for (let i = 0; i < 4; i += 1) await h.open();
    const n = h.asked.length;
    await h.open();
    expect(h.asked).toHaveLength(n);
    h.clock.now += 13 * 3_600_000;
    await h.open();
    expect(h.asked.length).toBeGreaterThan(n);
  });
});

const stream = (title: string): Stream => ({ title, url: 'https://x/y' }) as Stream;

describe('réponses des extensions', () => {
  it('recherche faite pour lire : notée sans requête ; liste incomplète sans VF : on ne conclut pas', async () => {
    const h = harness(0);
    noteSearch({ id: '73223', season: 2, episode: 13, lang: 'fr' }, [stream('Show S02E13 MULTI VFF 1080p')], false, h.deps);
    await h.open();
    expect(h.asked).toEqual([]);
    const p = harness(0, { probe: async () => -1 });
    noteSearch({ id: '73223', season: 2, episode: 13, lang: 'fr' }, [stream('Show S02E13 VOSTFR 1080p')], false, p.deps);
    await p.open();
    expect(p.marks().size).toBe(0);
  });

  it('distingue « pas de VF » de « on ne sait pas »', async () => {
    const w = { key: 'tv:1', title: '', poster: '', season: 2, episode: 1, series: false, lang: 'fr', addedAt: 0 };
    const run = (res: Partial<StreamsResult>, dev: Stream[] = []) => probeDub(w, { wait: async () => undefined, device: async () => dev, streams: async () => ({ streams: [], pending: [], ...res }) });
    const target = [{ addonId: 'a', url: 'https://a.example/stream/series/tt1:2:1.json' }];
    expect(await run({ streams: [stream('Show S02E01 VOSTFR')] })).toBe(0);
    expect(await run({ streams: [stream('Show S02E01 VFF')] })).toBe(1);
    expect(await run({})).toBe(-1);
    expect(await run({ streams: [stream('Show S02E01 VOSTFR')], pending: ['x'] })).toBe(-1);
    expect(await run({ streams: [stream('Show S02E01 VOSTFR')], deviceFetch: target })).toBe(-1);
    expect(await run({ streams: [stream('Show S02E01 VOSTFR')], deviceFetch: target }, [stream('Show S02E01 VF')])).toBe(1);
  });
});
