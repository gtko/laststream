/* Lecteur natif Android : choix faits dans son panneau, options d'ouverture et sources arrivées après le démarrage. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const playView = vi.hoisted(() => vi.fn());
vi.mock('../src/player/sessionPlay', () => ({ playView }));
vi.mock('../src/player/sessionWho', () => ({ whoOffered: () => false }));
vi.mock('../src/player/sessionTracks', () => ({ effectiveSubMode: () => 'auto' }));
const poll = vi.hoisted(() => ({ next: [] as unknown[] }));
vi.mock('../src/sources/load', async (orig) => ({
  ...(await orig<typeof import('../src/sources/load')>()),
  pollSources: vi.fn(async (_req: unknown, prev: unknown) => (poll.next.length ? poll.next.shift() : prev)),
}));

const { S } = await import('../src/player/sessionState');
const { nativeOptions, offerLangUpgrade, onNativeSource, pollMoreSources, syncNative } = await import('../src/player/sessionNative');
const { toSourceViews } = await import('../src/sources/info');
const { sourceKey } = await import('../src/player/memory');
const { POLL_EVERY_MS } = await import('../src/sources/load');
import type { PlayerSession } from '../src/player/sessionTypes';

const src = (index: number) => ({ index, quality: '1080p', langs: [{ label: 'VF' }], provider: 'P', origins: [], status: index === 1 ? 'cached' : 'uncached', group: 'other' });
function session(over: Record<string, unknown> = {}): PlayerSession {
  const views = [src(0), src(1)];
  return {
    token: 1, views, view: views[0], req: { type: 'tv', key: 'tv:9', name: 'Série', season: 1 }, meta: { title: 'Série' },
    cur: { season: 1, episode: 1 }, seasons: [{ season: 1, count: 2 }],
    episodes: new Map([[1, [{ episode: 1, name: 'Début' }, { episode: 2, name: 'Suite', still: 'x.jpg' }]]]),
    probeTracks: { durationSec: 1200 }, segments: [{ kind: 'intro', start: 5, end: 60 }], model: null, lateNote: '',
    engine: { kind: 'native', update: vi.fn() }, attempts: 3, tried: new Set([0]),
    ...over,
  } as unknown as PlayerSession;
}

beforeEach(() => { playView.mockClear(); poll.next = []; });
afterEach(() => { vi.useRealTimers(); S.P = null; });

describe('lecteur natif', () => {
  it('source choisie dans le panneau : bascule à la position courante, sauf la source déjà lue', () => {
    S.P = session();
    onNativeSource({ id: '0', position: 100 });
    onNativeSource({ id: '7' });
    onNativeSource(null);
    expect(playView).not.toHaveBeenCalled();
    onNativeSource({ id: '1', position: 100 });
    expect(playView).toHaveBeenCalledWith(S.P.views[1], 100);
    expect(S.P.attempts).toBe(0);
    onNativeSource({ id: '1', position: 2 });
    expect(playView).toHaveBeenLastCalledWith(S.P.views[1], 0);
  });

  it('options d’ouverture : titre, épisode suivant, sources et épisodes', () => {
    S.P = session();
    const o = nativeOptions();
    expect(o.title).toBe('Série');
    expect(o.subtitle).toContain('Début');
    expect(o.durationSec).toBe(1200);
    expect(o.subMode).toBe('auto');
    expect(o.nextEpisode).toEqual({ title: 'S1:É2 « Suite »', still: 'x.jpg', note: '' });
    expect(o.sources.map((s) => s.current)).toEqual([true, false]);
    expect(o.sources[1]!.label).toContain('⚡');
    expect(o.episodes!.items.length).toBe(2);
    S.P = session({ req: { type: 'movie', key: 'movie:1', name: 'Film' }, view: null, probeTracks: {} });
    const m = nativeOptions();
    expect(m.episodes).toBeNull();
    expect(m.nextEpisode).toBeNull();
    expect(m.durationSec).toBe(0);
  });

  it('pousse les mises à jour au lecteur natif seulement', () => {
    const p = session();
    S.P = p;
    syncNative();
    expect((p.engine as unknown as { update: ReturnType<typeof vi.fn> }).update).toHaveBeenCalledWith(expect.objectContaining({ title: 'Série' }));
    S.P = session({ engine: { kind: 'html', update: vi.fn() } });
    syncNative();
    expect((S.P.engine as unknown as { update: ReturnType<typeof vi.fn> }).update).not.toHaveBeenCalled();
  });

  it('complète la liste avec les sources trouvées après le démarrage', async () => {
    vi.useFakeTimers();
    const p = session();
    const more = { views: [src(0), src(1), src(2)], pending: [] };
    p.loaded = { views: p.views, pending: ['x'] } as unknown as PlayerSession['loaded'];
    S.P = p;
    poll.next = [more];
    const run = pollMoreSources(p);
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS);
    await run;
    expect(p.views.length).toBe(3);
    expect(p.ranked!.length).toBe(3);
    expect((p.engine as unknown as { update: ReturnType<typeof vi.fn> }).update).toHaveBeenCalled();
  });

  it('s’arrête quand la session change ou qu’une autre boucle prend le relais', async () => {
    vi.useFakeTimers();
    const p = session();
    p.loaded = { views: p.views, pending: ['x'] } as unknown as PlayerSession['loaded'];
    S.P = p;
    const first = pollMoreSources(p);
    const second = pollMoreSources(p);
    S.P = session({ token: 2 });
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS);
    await Promise.all([first, second]);
    expect(p.views.length).toBe(2);
  });
});

describe('repli de langue : passage proposé quand la VF arrive', () => {
  const stream = (n: number, languages: string[]) => ({
    url: 'https://x/play/c/' + n,
    laststream: { resolution: '1080p', height: 1080, source: 'WEB-DL', codec: 'AVC', hdr: [], languages, cached: true, score: 50 + n, estBitrateKbps: 5000 },
  });
  function fallbackSession() {
    const [en, fr] = toSourceViews([stream(1, ['en']), stream(2, ['fr'])]);
    const toast = vi.fn();
    S.ui = { toast } as unknown as typeof S.ui;
    const p = session({
      req: { type: 'movie', key: 'movie:1', name: 'Film' }, views: [en], view: en, langFallback: sourceKey(en!),
      engine: { kind: 'html', update: vi.fn(), state: () => ({ time: 300 }) },
    });
    S.P = p;
    return { p, en: en!, fr: fr!, toast };
  }

  it('VF arrivée pendant la lecture en VO : une seule proposition, qui bascule à la même position', () => {
    const { p, en, fr, toast } = fallbackSession();
    offerLangUpgrade(p);
    expect(toast).not.toHaveBeenCalled();
    p.views = [en, fr];
    offerLangUpgrade(p);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]![0]).toBe('Une source en VF vient d’arriver');
    const action = toast.mock.calls[0]![2] as { label: string; run: () => void };
    expect(action.label).toBe('Passer en VF');
    offerLangUpgrade(p);
    expect(toast).toHaveBeenCalledTimes(1);
    action.run();
    expect(playView).toHaveBeenCalledWith(fr, 300);
    expect(p.attempts).toBe(0);
  });

  it('session fermée entre-temps : rien ne bascule', () => {
    const { p, en, fr, toast } = fallbackSession();
    p.views = [en, fr];
    offerLangUpgrade(p);
    S.P = null;
    (toast.mock.calls[0]![2] as { run: () => void }).run();
    expect(playView).not.toHaveBeenCalled();
  });
});
