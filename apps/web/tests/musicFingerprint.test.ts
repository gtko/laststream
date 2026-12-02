import { describe, expect, it } from 'vitest';
import { FingerprintIndex, identify, SAMPLE_RATE, stretch, verdict } from '../src/music/fingerprint';

/** Générateur pseudo-aléatoire reproductible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** « Morceau » synthétique : notes de 250 ms tirées d'une gamme, avec harmoniques. */
function song(seed: number, seconds: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(seconds * SAMPLE_RATE);
  const note = SAMPLE_RATE / 4;
  for (let n = 0; n * note < out.length; n++) {
    const f = 110 * 2 ** (Math.floor(r() * 36) / 12);
    const g = 220 * 2 ** (Math.floor(r() * 24) / 12);
    for (let i = 0; i < note && n * note + i < out.length; i++) {
      const t = (n * note + i) / SAMPLE_RATE;
      const env = Math.min(1, i / 80) * Math.exp(-i / (note * 0.8));
      out[n * note + i] = env * (0.5 * Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * g * t));
    }
  }
  return out;
}

function noise(seed: number, length: number, level: number): Float32Array {
  const r = rng(seed);
  return Float32Array.from({ length }, () => (r() * 2 - 1) * level);
}

const mix = (a: Float32Array, b: Float32Array) => a.map((x, i) => x + (b[i] ?? 0));

describe('empreinte sonore', () => {
  const index = new FingerprintIndex();
  const songs = [1, 2, 3, 4, 5].map((seed) => song(seed, 30));
  songs.forEach((s) => index.add(s));

  it('reconnaît un passage de 10 s sous du bruit, et sa position dans l’extrait', () => {
    const scene = mix(songs[2]!.slice(12 * SAMPLE_RATE, 22 * SAMPLE_RATE), noise(9, 10 * SAMPLE_RATE, 0.3));
    const v = verdict(index.match(scene));
    expect(v?.id).toBe(2);
    expect(v?.offset).toBeCloseTo(12, 0);
  });

  it('ne reconnaît rien dans un son étranger', () => {
    expect(verdict(index.match(song(42, 10)))).toBeNull();
    expect(verdict(index.match(noise(7, 10 * SAMPLE_RATE, 0.5)))).toBeNull();
  });

  it('retrouve un film joué 4 % plus vite (PAL)', () => {
    const fast = stretch(songs[4]!.slice(5 * SAMPLE_RATE, 15 * SAMPLE_RATE), 24 / 25);
    expect(identify(index, fast)?.id).toBe(4);
  });

  it('stretch allonge le son', () => {
    expect(stretch(new Float32Array(100), 1.5).length).toBe(150);
  });
});
