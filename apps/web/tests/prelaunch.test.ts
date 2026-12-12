// Lancement anticipé : sources, choix et lien préparés avant le clic, une préparation à la fois, valable 10 min.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRELAUNCH_TTL_MS, awaitPrepared, forgetPrepared, prelaunch, preparedFor, setPrelaunchDeps, type Prepared, type PrelaunchDeps } from '../src/player/prelaunch';
import type { SourceView } from '../src/sources/info';
import type { LoadedSources, SourceRequest } from '../src/sources/load';
import type { Recommendation } from '../src/sources/rank';

const req = (episode = 1): SourceRequest => ({ type: 'tv', id: '42', name: 'Série', season: 1, episode, key: 'tv:42' });
const view = { index: 0, stream: { url: 'https://x/a.mkv' } } as unknown as SourceView;
const loaded: LoadedSources = { imdb: 'tt1', views: [view], pending: [] };

function setup(over: Partial<PrelaunchDeps> = {}) {
  let clock = 1_000;
  const events: Prepared[] = [];
  const deps: Partial<PrelaunchDeps> = {
    now: () => clock,
    enabled: () => true,
    load: vi.fn(async () => loaded),
    choose: vi.fn(async () => ({ view, reason: 'Meilleure', languageFallback: false })),
    resolve: vi.fn(async () => undefined),
    emit: (p) => { events.push(p); },
    ...over,
  };
  setPrelaunchDeps(deps);
  return { deps, events, tick: (ms: number) => { clock += ms; } };
}

afterEach(() => setPrelaunchDeps());

describe('prelaunch', () => {
  it('cherche, choisit puis prépare le lien ; prête, la préparation est reprise au clic', async () => {
    const { deps, events } = setup();
    const out = await prelaunch(req());
    expect(out?.status).toBe('ready');
    expect(deps.resolve).toHaveBeenCalledWith(view, expect.any(AbortSignal));
    expect(events.map((e) => e.status)).toEqual(['searching', 'resolving', 'ready']);
    expect(preparedFor(req())?.view).toBe(view);
    expect(preparedFor(req())?.reason).toBe('Meilleure');
    expect(preparedFor(req(2))).toBeNull();
  });

  it('ne refait rien tant qu’elle tourne ou reste valable, et expire après 10 min', async () => {
    const { deps, tick } = setup();
    await prelaunch(req());
    await prelaunch(req());
    expect(deps.load).toHaveBeenCalledTimes(1);
    tick(PRELAUNCH_TTL_MS);
    expect(preparedFor(req())).toBeNull();
    await prelaunch(req());
    expect(deps.load).toHaveBeenCalledTimes(2);
  });

  it('désactivée (lecture auto coupée, démo, hors ligne) ou titre d’addon : rien', async () => {
    const { deps } = setup({ enabled: () => false });
    expect(await prelaunch(req())).toBeNull();
    setPrelaunchDeps({ ...deps, enabled: () => true });
    expect(await prelaunch({ ...req(), addon: { base: 'x' } })).toBeNull();
    expect(deps.load).not.toHaveBeenCalled();
  });

  it('aucune source qui convienne, ou lien impossible : échec', async () => {
    setup({ choose: vi.fn(async () => null) });
    expect((await prelaunch(req()))?.status).toBe('failed');
    setup({ resolve: vi.fn(async () => { throw new Error('no_provider'); }) });
    expect((await prelaunch(req()))?.status).toBe('failed');
    expect(preparedFor(req())).toBeNull();
  });

  it('une seule à la fois : une nouvelle abandonne celle en cours', async () => {
    let release: () => void = () => undefined;
    const signals: AbortSignal[] = [];
    const { events } = setup({
      resolve: vi.fn((_v: SourceView, signal: AbortSignal) => { signals.push(signal); return new Promise<void>((r) => { release = r; }); }),
    });
    const first = prelaunch(req(1));
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    const second = prelaunch(req(2));
    expect(signals[0]?.aborted).toBe(true);
    release();
    expect((await first)?.status).toBe('resolving');
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    release();
    expect((await second)?.status).toBe('ready');
    expect(preparedFor(req(1))).toBeNull();
    expect(events.filter((e) => e.status === 'ready').map((e) => e.key)).toEqual(['tv:42:1:2']);
  });

  it('abandon pendant la recherche ou le choix : pas d’échec affiché', async () => {
    let releaseLoad: (l: LoadedSources) => void = () => undefined;
    const { events } = setup({ load: vi.fn(() => new Promise<LoadedSources>((r) => { releaseLoad = r; })) });
    const first = prelaunch(req(1));
    forgetPrepared(req(1));
    releaseLoad(loaded);
    await first;
    expect(events.map((e) => e.status)).toEqual(['searching', 'failed']);
    let releaseChoose: (() => void) | null = null;
    setup({ choose: vi.fn(() => new Promise<Recommendation | null>((r) => { releaseChoose = () => r({ view, reason: '', languageFallback: false }); })) });
    const again = prelaunch(req(1));
    await vi.waitFor(() => expect(releaseChoose).not.toBeNull());
    forgetPrepared(req(1));
    (releaseChoose as unknown as () => void)();
    expect((await again)?.status).toBe('searching');
  });

  it('garde 6 préparations au plus', async () => {
    setup();
    for (let e = 1; e <= 8; e += 1) await prelaunch(req(e));
    expect(preparedFor(req(1))).toBeNull();
    expect(preparedFor(req(8))).not.toBeNull();
  });
});

describe('awaitPrepared', () => {
  it('rien de préparé : null tout de suite', async () => {
    setup();
    expect(await awaitPrepared(req(), 100)).toBeNull();
  });

  it('préparation en cours : attendue, puis reprise', async () => {
    let release: (() => void) | null = null;
    setup({ resolve: vi.fn(() => new Promise<void>((r) => { release = r; })) });
    void prelaunch(req());
    const wait = awaitPrepared(req(), 5_000);
    await vi.waitFor(() => expect(release).not.toBeNull());
    (release as unknown as () => void)();
    expect((await wait)?.status).toBe('ready');
  });

  it('préparation trop lente : null après le délai', async () => {
    vi.useFakeTimers();
    try {
      setup({ resolve: vi.fn(() => new Promise<void>(() => undefined)) });
      void prelaunch(req());
      const wait = awaitPrepared(req(), 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await wait).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe('forgetPrepared', () => {
  it('oublie la préparation et le signale', async () => {
    const { events } = setup();
    await prelaunch(req());
    forgetPrepared(req());
    expect(preparedFor(req())).toBeNull();
    expect(events.at(-1)?.status).toBe('failed');
    forgetPrepared(req(3)); // inconnue : sans effet
    expect(events.at(-1)?.key).toBe('tv:42:1:1');
  });
});

describe('dépendances de l’application', () => {
  it('émet un événement sur window à chaque changement d’état', async () => {
    setPrelaunchDeps();
    const seen: unknown[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener('ls:prelaunch', on);
    setPrelaunchDeps({ enabled: () => true, load: async () => { throw new Error('hors ligne'); } });
    await prelaunch(req());
    window.removeEventListener('ls:prelaunch', on);
    expect(seen).toEqual([{ key: 'tv:42:1:1', status: 'searching' }, { key: 'tv:42:1:1', status: 'failed' }]);
  });
});
