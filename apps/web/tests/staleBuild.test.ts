import { describe, expect, it, vi } from 'vitest';
import { reloadIfNewBuild } from '../src/ui/staleBuild';

const fetchBuild = (build: string | null) =>
  vi.fn(async () => (build === null ? new Response('nope', { status: 500 }) : new Response(JSON.stringify({ build }), { status: 200 }))) as unknown as typeof fetch;

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

describe('reloadIfNewBuild', () => {
  it('recharge une seule fois par version déployée différente', async () => {
    const storage = store();
    const apply = vi.fn();
    const deps = { fetchImpl: fetchBuild('b2'), storage, current: 'b1', online: true, demo: false, apply };
    expect(await reloadIfNewBuild(deps)).toBe(true);
    expect(await reloadIfNewBuild(deps)).toBe(false); // même version : pas de boucle
    expect(apply).toHaveBeenCalledTimes(1);
    expect(await reloadIfNewBuild({ ...deps, fetchImpl: fetchBuild('b3') })).toBe(true); // version encore plus récente
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('ne recharge pas sur la même version, hors ligne, en démo, en dev ou si version.json échoue', async () => {
    const apply = vi.fn();
    const base = { storage: store(), current: 'b1', online: true, demo: false, apply };
    expect(await reloadIfNewBuild({ ...base, fetchImpl: fetchBuild('b1') })).toBe(false);
    expect(await reloadIfNewBuild({ ...base, fetchImpl: fetchBuild('b2'), online: false })).toBe(false);
    expect(await reloadIfNewBuild({ ...base, fetchImpl: fetchBuild('b2'), demo: true })).toBe(false);
    expect(await reloadIfNewBuild({ ...base, fetchImpl: fetchBuild('b2'), current: 'dev' })).toBe(false);
    expect(await reloadIfNewBuild({ ...base, fetchImpl: fetchBuild(null) })).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });
});
