import { describe, expect, it } from 'vitest';
import { val } from '../src/thumbs/num';

describe('thumbs/num : lecture sûre des octets', () => {
  it('rend l’octet ou le repli hors du tableau', () => {
    expect(val(new Uint8Array([1, 255]), 1)).toBe(255);
    expect(val(new Uint8Array(2), 9)).toBe(0);
    expect(val([], 0, 7)).toBe(7);
  });
});
