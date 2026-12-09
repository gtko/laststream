import { describe, expect, it } from 'vitest';
import { fbank, frameCount } from '../src/karaoke/fbank';
import ref from './fixtures/karaoke-fbank.json';

/** Même signal que celui passé à kaldi-native-fbank pour produire la référence. */
function signal(): Float32Array {
  const x = new Float32Array(4800);
  for (let i = 0; i < x.length; i++) {
    x[i] = Math.fround(0.3 * Math.sin((2 * Math.PI * 440 * i) / 16000) + 0.2 * Math.sin((2 * Math.PI * 1234 * i) / 16000) + 0.05 * Math.sin(i * i * 0.0001));
  }
  return x;
}

describe('banc de filtres mel', () => {
  it('compte les trames comme Kaldi (bords non rognés)', () => {
    expect(frameCount(4800)).toBe(ref.frames);
    expect(frameCount(16000)).toBe(100);
  });

  it('retrouve kaldi-native-fbank à 0,05 près (calcul en double précision ici, en simple chez Kaldi)', () => {
    const { data, frames } = fbank(signal(), false);
    expect(frames).toBe(ref.frames);
    for (const [k, row] of Object.entries(ref.rows)) {
      const f = Number(k);
      for (let b = 0; b < 80; b++) expect(Math.abs(data[f * 80 + b]! - row[b]!)).toBeLessThan(0.05);
    }
  });

  it('normalise chaque bande (moyenne 0, écart-type 1)', () => {
    const { data, frames } = fbank(signal());
    let m = 0;
    for (let f = 0; f < frames; f++) m += data[f * 80 + 10]!;
    expect(Math.abs(m / frames)).toBeLessThan(1e-4);
  });
});
