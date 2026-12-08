import { describe, expect, it } from 'vitest';
import { addAt, countAt, lastOf, swap } from '../src/data/arrays';

describe('arrays : opérations sûres hors du tableau', () => {
  it('countAt lit 0 hors du tableau', () => {
    expect(countAt([3, 4], 1)).toBe(4);
    expect(countAt([3, 4], 5)).toBe(0);
  });

  it('addAt ajoute à une case, même vide', () => {
    const counts = [1];
    addAt(counts, 0, 2);
    addAt(counts, 2, 5);
    expect(counts[0]).toBe(3);
    expect(counts[2]).toBe(5);
  });

  it('swap échange deux éléments et ignore un indice hors du tableau', () => {
    const items = ['a', 'b', 'c'];
    swap(items, 0, 2);
    expect(items).toEqual(['c', 'b', 'a']);
    swap(items, 0, 9);
    expect(items).toEqual(['c', 'b', 'a']);
  });

  it('lastOf rend le dernier élément ou undefined', () => {
    expect(lastOf([1, 2, 3])).toBe(3);
    expect(lastOf([])).toBeUndefined();
  });
});
