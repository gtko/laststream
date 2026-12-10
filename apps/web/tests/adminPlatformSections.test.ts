// Console d'administration, espace Plateforme : chargement, rendu et liaison de chaque section (sources, performance, caches,
// tâches) avec une console factice : tests de fournisseurs, choix de la période, purge d'un cache, relance de la tâche TV.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../src/data/adminApi';
import { platformSections } from '../src/ui/admin/platform';

vi.mock('../src/ui/admin-dialog', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('../src/data/adminApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/adminApi')>();
  const metrics = {
    range: '24h', from: 0, to: 3_600_000, stepSec: 300,
    totals: { requests: 10, status: { '2xx': 10, '3xx': 0, '4xx': 0, '5xx': 0 }, p50: 20, p95: 40, avgMs: 25 },
    groups: {}, series: [], upstreams: [], caches: [], errors: [],
  };
  return {
    ...actual,
    listProviders: vi.fn(async () => ({ providers: [{ id: 'tmdb', label: 'TMDB', successRate: 1, p95: 100, spark: [], lastFailureAt: null, status: 'ok', testable: true }] })),
    getMetrics: vi.fn(async () => metrics),
    testProvider: vi.fn(async (id: string) => ({ id, ok: true, status: 200, latencyMs: 80 })),
    ensureElevation: vi.fn(async () => undefined),
    getCaches: vi.fn(async () => ({ caches: [{ prefix: 'meta', keys: 3, exact: true, hits: 5, misses: 1, hitRate: 0.8 }] })),
    getPurges: vi.fn(async () => ({ jobs: [] })),
    getStorage: vi.fn(async () => ({ kv: { prefixes: [] }, r2: [], do: { sizeBytes: null, tables: [] }, cachedAt: '' })),
    purgeCache: vi.fn(async (prefix: string) => ({ id: 'j1', prefix, status: 'running', deleted: 0 })),
    getPurge: vi.fn(async () => ({ id: 'j1', prefix: 'meta', status: 'done', deleted: 3 })),
    getTv: vi.fn(async () => ({ lastCron: { ok: true, channels: 12 } })),
    getTasks: vi.fn(async () => ({ tv: { lastCron: null, nextRunAt: null, overdue: false }, purges: [] })),
    rerunTv: vi.fn(async () => ({})),
  };
});

type Sec = (typeof platformSections)[number];
const section = (id: string) => platformSections.find((s) => s.id === id) as Sec;
const flush = () => new Promise((r) => setTimeout(r, 0));

function makeCtx() {
  const ctx = {
    S: { range: '24h' as api.Range, purges: {} } as Parameters<Sec['render']>[0] & { range: api.Range; purges: Record<string, api.PurgeJob> },
    isCurrent: () => true, alive: () => false, paint: vi.fn(), refresh: vi.fn(), toast: vi.fn(),
    fetch: vi.fn(async (_key: string, fn: () => Promise<unknown>) => fn()),
  };
  return ctx;
}

/** Charge la section, l'affiche dans un conteneur et la lie à la console factice. */
async function mount(id: string) {
  const ctx = makeCtx();
  const sec = section(id);
  await sec.load(ctx, false);
  const root = document.createElement('div');
  root.innerHTML = sec.render(ctx.S);
  sec.bind(root, ctx);
  return { ctx, root };
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

describe('espace Plateforme : sections', () => {
  it('Sources : charge les fournisseurs, « Tester » et « Tester tout » lancent les tests', async () => {
    const { root } = await mount('sources');
    expect(api.listProviders).toHaveBeenCalled();
    expect(api.getMetrics).toHaveBeenCalledWith('24h');
    root.querySelector<HTMLElement>('[data-adm-test="tmdb"]')!.click();
    await flush();
    expect(api.testProvider).toHaveBeenCalledWith('tmdb');
    root.querySelector<HTMLElement>('[data-adm-testall]')!.click();
    await flush();
    await flush();
    expect(api.ensureElevation).toHaveBeenCalled();
    expect(api.testProvider).toHaveBeenCalledTimes(2);
  });

  it('Performance : charge la période choisie, un bouton de période la change et actualise', async () => {
    const { ctx, root } = await mount('performance');
    expect(ctx.fetch).toHaveBeenCalledWith('perf', expect.any(Function), false);
    expect(api.getMetrics).toHaveBeenCalledWith('24h');
    root.querySelector<HTMLElement>('[data-adm-range="7d"]')!.click();
    expect(ctx.S.range).toBe('7d');
    expect(ctx.refresh).toHaveBeenCalledWith(false);
  });

  it('Caches : affiche la dernière purge, « Vider » lance une purge suivie jusqu’au bout', async () => {
    const { ctx, root } = await mount('caches');
    expect(api.getStorage).toHaveBeenCalled();
    ctx.S.purges.meta = { id: 'j0', prefix: 'meta', status: 'done', deleted: 3 };
    root.innerHTML = section('caches').render(ctx.S);
    expect(root.querySelector('.adm-purge')).not.toBeNull();
    section('caches').bind(root, ctx);
    vi.useFakeTimers();
    root.querySelector<HTMLElement>('[data-adm-purge="meta"]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.purgeCache).toHaveBeenCalledWith('meta');
    expect(ctx.S.purges.meta!.id).toBe('j1');
    await vi.advanceTimersByTimeAsync(1600);
    expect(api.getPurge).not.toHaveBeenCalled();
  });

  it('Tâches : « Relancer maintenant » relance la tâche TV puis actualise', async () => {
    const { ctx, root } = await mount('tasks');
    expect(api.getTv).toHaveBeenCalled();
    vi.useFakeTimers();
    root.querySelector<HTMLElement>('[data-adm-tvrerun]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.rerunTv).toHaveBeenCalled();
    expect(root.querySelector('#adm-tv-msg')!.textContent).toBe('Relance demandée.');
    await vi.advanceTimersByTimeAsync(2600);
    expect(ctx.refresh).toHaveBeenCalledWith(true);
  });
});
