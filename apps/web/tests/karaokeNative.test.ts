import { describe, expect, it } from 'vitest';
import { nativeCue, newlyPrecise } from '../src/karaoke/nativeBridge';
import { sensesLines } from '../src/karaoke/dict';

describe('karaoké du lecteur natif', () => {
  it('heures du fichier : décalage retiré, arrondies au centième', () => {
    const c = nativeCue({ start: 10, end: 12 }, ['Hello', 'there'], new Float32Array([11.5, 12.1, 12.3, 13.04]), 1.5, true);
    expect(c).toEqual({ s: 10, e: 12, w: ['Hello', 'there'], t: [10, 10.6, 10.8, 11.54], p: true });
  });

  it('sans heures : mots étalés sur la réplique, non calés', () => {
    const c = nativeCue({ start: 0, end: 2 }, ['a', 'b'], null, 3, true);
    expect(c.p).toBe(false);
    expect(c.t.length).toBe(4);
    expect(c.t[0]).toBeGreaterThanOrEqual(0);
    expect(c.t[3]).toBeLessThanOrEqual(2);
    expect(c.t[1]).toBeLessThanOrEqual(c.t[2]!);
  });

  it('envoie seulement la plage des répliques nouvellement calées', () => {
    const sent = new Uint8Array(6);
    sent[2] = 1;
    const precise = (i: number) => i >= 1 && i <= 4;
    expect(newlyPrecise(6, precise, sent)).toEqual([1, 4]);
    sent.fill(1, 1, 5);
    expect(newlyPrecise(6, precise, sent)).toBeNull();
  });

  it('sens de la bulle : deux par nature, quatre au plus', () => {
    const e = { word: 'x', lang: 'en', url: '', groups: [{ pos: 'Nom', senses: ['a', 'b', 'c'] }, { pos: '', senses: ['d', 'e'] }, { pos: 'Verbe', senses: ['f'] }] };
    expect(sensesLines(e)).toEqual(['Nom · a', 'Nom · b', 'd', 'e']);
    expect(sensesLines(null)).toEqual([]);
  });
});
