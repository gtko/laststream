import { describe, expect, it } from 'vitest';
import { alignWords, ctcAlign, fillGaps, parseTokens, plainWord, tokenize } from '../src/karaoke/ctc';

const TOKENS = parseTokens(['<unk> 0', '▁he 1', 'llo 2', '▁wor 3', 'ld 4', '▁c 5', 'a 6', 'fe 7', '▁t 8', 'w 9', 'o 10', 's 11'].join('\n'));

/** Sortie de modèle factice : le jeton `tok` est sûr à la trame `f`, le vide partout ailleurs (classe 12). */
function fake(frames: number, marks: Array<[number, number]>): Float32Array {
  const C = 13;
  const lp = new Float32Array(frames * C).fill(-8);
  for (let t = 0; t < frames; t++) lp[t * C + 12] = -0.05;
  for (const [tok, f] of marks) { lp[f * C + tok] = -0.01; lp[f * C + 12] = -6; }
  return lp;
}

describe('alignement CTC', () => {
  it('ramène un mot à sa forme comparable', () => {
    expect(plainWord('Café,')).toBe('cafe');
    expect(plainWord('L’œuvre')).toBe("l'oeuvre");
  });

  it('découpe un mot en jetons connus, les chiffres épelés', () => {
    expect(tokenize('Hello!', TOKENS)).toEqual([1, 2]);
    expect(tokenize('café', TOKENS)).toEqual([5, 6, 7]);
    expect(tokenize('2', TOKENS)).toEqual([8, 9, 10]);
  });

  it('trouve la trame de chaque jeton', () => {
    const lp = fake(30, [[1, 3], [2, 6], [3, 15], [4, 18]]);
    const { first, last } = ctcAlign(lp, 30, 13, [1, 2, 3, 4], 12);
    expect(Array.from(first)).toEqual([3, 6, 15, 18]);
    expect(Array.from(last)).toEqual([3, 6, 15, 18]);
  });

  it('place les mots et comble ceux sans jeton', () => {
    const lp = fake(30, [[1, 3], [2, 6], [3, 15], [4, 18]]);
    const w = alignWords(lp, 30, 13, ['Hello', '…', 'world'], TOKENS, 0.04);
    expect(w[0]!.start).toBeCloseTo(0.12);
    expect(w[2]!.start).toBeCloseTo(0.6);
    expect(w[1]!.start).toBeGreaterThanOrEqual(w[0]!.end);
    expect(w[1]!.end).toBeLessThanOrEqual(w[2]!.start + 1e-9);
  });

  it('ne place rien si le texte est trop long pour l’extrait', () => {
    const { first } = ctcAlign(fake(2, []), 2, 13, [1, 2, 3, 4], 12);
    expect(Array.from(first)).toEqual([-1, -1, -1, -1]);
  });

  it('répartit les trous à parts égales', () => {
    const out = fillGaps([{ start: NaN, end: NaN }, { start: NaN, end: NaN }], 1, 3);
    expect(out).toEqual([{ start: 1, end: 2 }, { start: 2, end: 3 }]);
  });
});
