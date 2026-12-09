import { beforeEach, describe, expect, it } from 'vitest';
import { clearDocsAvailMemory, DEADLINE_MS, docVerdict, type DocsAvailDeps, type Ep } from '../src/data/docsAvail';
import { filterShowsAvailable, probeEpisodes, replayAvail, SHOW_NS } from '../src/data/showsAvail';
import type { ShowEntry } from '../src/data/showsApi';
import type { StreamsResult } from '../src/data/sources';

const none: StreamsResult = { streams: [], pending: [] };
const one: StreamsResult = { streams: [{ name: 'x' }], pending: [] } as StreamsResult;

function deps(has: (imdb: string, ep?: Ep) => StreamsResult | undefined, over: Partial<DocsAvailDeps> = {}): DocsAvailDeps & { calls: string[]; store: { data: Map<string, string> } } {
  const calls: string[] = [];
  const data = new Map<string, string>();
  return {
    calls,
    imdbOf: async (_t, id) => `tt${id}`,
    streams: async (_t, imdb, ep) => { calls.push(imdb + (ep ? `:${ep[0]}:${ep[1]}` : '')); return has(imdb, ep) ?? none; },
    status: async () => ({ pending: [], count: 0 }),
    device: async () => 0,
    sharedRead: async () => ({}),
    sharedWrite: async () => {},
    wait: (ms) => (ms === DEADLINE_MS ? new Promise<void>(() => {}) : Promise.resolve()),
    now: () => 1_000_000_000,
    store: { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } },
    ...over,
  } as DocsAvailDeps & { calls: string[]; store: { data: Map<string, string> } };
}

const show = (id: number | string, epg = false): ShowEntry => ({
  id, name: 'É' + id, poster: '', backdrop: '', overview: '', popularity: 1, firstAir: '', genres: [], aliases: [], airings: [], platform: '', next: null, ...(epg ? { epg: true } : {}),
});
const last = (season: number, episode: number) => ({ season, episode, name: '', date: '', still: '', runtime: 0, overview: '' });

beforeEach(() => clearDocsAvailMemory());

describe('probeEpisodes', () => {
  it('3 derniers diffusés puis 3 premiers de la première saison', () => {
    expect(probeEpisodes({ last: last(2025, 80), seasons: [{ number: 2024, air: '', count: 150 }, { number: 2025, air: '', count: 90 }] }))
      .toEqual([[2025, 80], [2025, 79], [2025, 78], [2024, 1], [2024, 2], [2024, 3]]);
  });

  it('sans doublon quand la série est courte, S1E1 à défaut de tout', () => {
    expect(probeEpisodes({ last: last(1, 2), seasons: [{ number: 1, air: '', count: 2 }] })).toEqual([[1, 2], [1, 1]]);
    expect(probeEpisodes({ last: null, seasons: [] })).toEqual([[1, 1]]);
  });
});

describe('docVerdict sur plusieurs épisodes', () => {
  it('s’arrête au premier épisode qui a une copie, sous sa propre clé', async () => {
    const d = deps((_i, ep) => (ep && ep[1] === 79 ? one : undefined));
    expect(await docVerdict('tv', 5, d, { ns: SHOW_NS, episodes: async () => [[3, 80], [3, 79], [3, 78]] })).toBe('yes');
    expect(d.calls).toEqual(['tt5:3:80', 'tt5:3:79']);
    expect([...d.store.data.keys()]).toEqual(['laststream.docAvail:show:5']);
  });

  it('absent quand aucun épisode n’a de copie', async () => {
    const d = deps(() => undefined);
    expect(await docVerdict('tv', 6, d, { ns: SHOW_NS, episodes: async () => [[1, 1], [1, 2]] })).toBe('no');
    expect(d.calls).toEqual(['tt6:1:1', 'tt6:1:2']);
  });

  it('recherche encore en cours : repasse voir l’état de chaque épisode en attente', async () => {
    const asked: string[] = [];
    const d = deps(() => ({ streams: [], pending: ['idx'] }), {
      status: async (_t, imdb, ep) => { asked.push(`${imdb}:${ep?.[1]}`); return { pending: [], count: ep?.[1] === 2 ? 1 : 0 }; },
    });
    expect(await docVerdict('tv', 7, d, { ns: SHOW_NS, episodes: async () => [[1, 1], [1, 2]] })).toBe('yes');
    expect(asked).toEqual(['tt7:1', 'tt7:2']);
  });
});

describe('filterShowsAvailable', () => {
  it('garde l’ordre, retire les absentes et les émissions du guide sans fiche', async () => {
    const d = deps((imdb) => (imdb === 'tt1' || imdb === 'tt3' ? one : undefined));
    const out = await filterShowsAvailable([show(1), show(2), show('epg:x', true), show(3)], {
      deps: d, detail: async () => ({ last: last(1, 3), seasons: [{ number: 1, air: '', count: 3 }] }),
    });
    expect(out.map((s) => s.id)).toEqual([1, 3]);
  });
});

describe('replayAvail', () => {
  it('filtre la page et prévient une fois par salve des émissions trouvées absentes après coup', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const d = deps((imdb) => (imdb === 'tt1' ? one : undefined), {
      wait: (ms) => (ms === 50 ? Promise.resolve() : new Promise<void>(() => {})),
      streams: async (_t, imdb) => { if (imdb !== 'tt1') await gate; return imdb === 'tt1' ? one : none; },
    });
    const avail = replayAvail(10, { deps: d, deadlineMs: 50, detail: async () => ({ last: null, seasons: [] }) });
    let changes = 0;
    avail.onChange = () => { changes += 1; };
    const list = [show(1), show(2), show(3), show('epg:y', true)];
    await avail.keep(list);
    expect(avail.visible(list).map((s) => s.id)).toEqual([1, 2, 3]); // 2 et 3 pas encore vérifiées : montrées
    release();
    await new Promise((r) => setTimeout(r, 40));
    expect(avail.visible(list).map((s) => s.id)).toEqual([1]);
    expect(changes).toBe(1);
  });
});
