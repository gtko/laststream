import { describe, expect, it } from 'vitest';
import { pointAt, val } from '../src/faces/num';

describe('faces/num : lecture sûre des tableaux', () => {
  it('val rend la valeur ou le repli hors du tableau', () => {
    expect(val(new Uint8ClampedArray([7, 9]), 1)).toBe(9);
    expect(val([1], 3)).toBe(0);
    expect(val([1], 3, 1)).toBe(1);
  });

  it('pointAt rend le point ou l’origine hors du tableau', () => {
    expect(pointAt([{ x: 2, y: 3 }], 0)).toEqual({ x: 2, y: 3 });
    expect(pointAt([], 4)).toEqual({ x: 0, y: 0 });
  });
});
