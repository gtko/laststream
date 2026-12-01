import { describe, expect, it, beforeEach } from 'vitest';
import { NightRoute } from '../src/player/nightAudio';
import { mpvNightAf, nightStored, routableSource, storeNight } from '../src/player/nightPref';

/* Mode nuit (LAST-1683) : mémorisation, valeur envoyée à mpv, sources que Web Audio peut traiter sans couper le son,
 * branchement du compresseur. */

class FakeNode {
  links = new Set<FakeNode>();
  constructor(readonly name: string) {}
  connect(n: FakeNode): FakeNode { this.links.add(n); return n; }
  disconnect(n?: FakeNode): void { if (n) this.links.delete(n); else this.links.clear(); }
}

function fakeCtx() {
  const param = () => ({ value: 0 });
  return {
    created: [] as string[],
    createDynamicsCompressor() {
      this.created.push('comp');
      return Object.assign(new FakeNode('comp'), { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
    },
    createGain() { this.created.push('gain'); return Object.assign(new FakeNode('gain'), { gain: param() }); },
  };
}

describe('mode nuit', () => {
  beforeEach(() => { globalThis.localStorage?.clear(); });

  it('mémorise le choix sur l’appareil', () => {
    expect(nightStored()).toBe(false);
    storeNight(true);
    expect(nightStored()).toBe(true);
    storeNight(false);
    expect(nightStored()).toBe(false);
  });

  it('envoie un préréglage à la coque, jamais un filtre', () => {
    expect(mpvNightAf(true)).toBe('night');
    expect(mpvNightAf(false)).toBe('');
  });

  it('ne passe par Web Audio que si le son resterait audible', () => {
    const base = 'https://app.laststream.app/play';
    expect(routableSource('blob:https://app.laststream.app/abc', null, base)).toBe(true);
    expect(routableSource('/media/a.mp4', null, base)).toBe(true);
    expect(routableSource('https://cdn.debrid.example/a.mp4', null, base)).toBe(false);
    expect(routableSource('https://cdn.debrid.example/a.mp4', 'anonymous', base)).toBe(true);
    expect(routableSource('', null, base)).toBe(false);
  });

  it('insère puis retire le compresseur sans débrancher les autres sorties', () => {
    const ctx = fakeCtx();
    const from = new FakeNode('src');
    const out = new FakeNode('out');
    const probe = new FakeNode('probe');
    const route = new NightRoute(ctx as unknown as BaseAudioContext, from as unknown as AudioNode, out as unknown as AudioNode);
    from.connect(probe);
    expect([...from.links].map((n) => n.name).sort()).toEqual(['out', 'probe']);

    route.set(true);
    expect([...from.links].map((n) => n.name).sort()).toEqual(['comp', 'probe']);
    route.set(true); // sans effet
    expect(ctx.created).toEqual(['comp', 'gain']);

    route.set(false);
    expect([...from.links].map((n) => n.name).sort()).toEqual(['out', 'probe']);
    route.set(true); // chaîne réutilisée
    expect(ctx.created).toEqual(['comp', 'gain']);
  });
});
