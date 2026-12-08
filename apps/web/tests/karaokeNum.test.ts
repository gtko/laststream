import { describe, expect, it } from 'vitest';
import { val } from '../src/karaoke/num';

describe('karaoke/num : lecture sûre des tableaux du calcul audio', () => {
  it('rend la valeur dans le tableau', () => {
    expect(val(new Float32Array([0.5, 2]), 1)).toBe(2);
    expect(val([3, 4], 0, -1)).toBe(3);
  });

  it('rend la valeur de repli hors du tableau', () => {
    expect(val(new Float64Array(2), 5)).toBe(0);
    expect(val([1], -1, -Infinity)).toBe(-Infinity);
  });
});
