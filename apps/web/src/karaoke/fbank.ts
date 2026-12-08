/*
 * Banc de filtres mel « façon Kaldi » (80 bandes, fenêtre de 25 ms, pas de 10 ms), identique à kaldi-native-fbank avec les
 * réglages du modèle d'alignement : pas de bruit ajouté, bords non rognés (snip_edges = false), fenêtre de Povey,
 * pré-accentuation 0,97, FFT sur 512 points. Puis normalisation moyenne / écart-type par bande sur le passage entier.
 * Vérifié contre kaldi-native-fbank (tests/karaokeFbank.test.ts). Calcul pur, sans dépendance.
 */

import { val as v } from './num';

const SAMPLE_RATE = 16000;
const FRAME = 400; // 25 ms
const SHIFT = 160; // 10 ms
const NFFT = 512;
const BINS = 80;
const PREEMPH = 0.97;
const EPS = 1.1920928955078125e-7; // FLT_EPSILON, plancher du logarithme chez Kaldi

const melOf = (f: number): number => 1127 * Math.log(1 + f / 700);

let window: Float64Array | null = null;
let banks: Array<{ first: number; w: Float64Array }> | null = null;
let twiddle: { cos: Float64Array; sin: Float64Array } | null = null;

function setup(): void {
  if (window) return;
  window = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) window[i] = Math.pow(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)), 0.85);
  const half = NFFT / 2;
  const width = SAMPLE_RATE / NFFT;
  const lo = melOf(20);
  const hi = melOf(SAMPLE_RATE / 2);
  const delta = (hi - lo) / (BINS + 1);
  banks = [];
  for (let b = 0; b < BINS; b++) {
    const left = lo + b * delta;
    const center = lo + (b + 1) * delta;
    const right = lo + (b + 2) * delta;
    let first = -1;
    const w: number[] = [];
    for (let i = 0; i < half; i++) {
      const m = melOf(width * i);
      if (m > left && m < right) {
        if (first < 0) first = i;
        w.push(m <= center ? (m - left) / (center - left) : (right - m) / (right - center));
      } else if (first >= 0) break;
    }
    banks.push({ first: Math.max(0, first), w: Float64Array.from(w) });
  }
  twiddle = { cos: new Float64Array(half), sin: new Float64Array(half) };
  for (let i = 0; i < half; i++) {
    twiddle.cos[i] = Math.cos((-2 * Math.PI * i) / NFFT);
    twiddle.sin[i] = Math.sin((-2 * Math.PI * i) / NFFT);
  }
}

/** FFT radix 2 en place (NFFT points), parties réelle et imaginaire séparées. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = NFFT;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const r = v(re, i);
      re[i] = v(re, j);
      re[j] = r;
      const m = v(im, i);
      im[i] = v(im, j);
      im[j] = m;
    }
  }
  const tw = twiddle as { cos: Float64Array; sin: Float64Array };
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len;
    const halfLen = len >> 1;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < halfLen; k++) {
        const c = v(tw.cos, k * step);
        const s = v(tw.sin, k * step);
        const a = i + k;
        const b = a + halfLen;
        const reA = v(re, a);
        const imA = v(im, a);
        const reB = v(re, b);
        const imB = v(im, b);
        const tr = reB * c - imB * s;
        const ti = reB * s + imB * c;
        re[b] = reA - tr;
        im[b] = imA - ti;
        re[a] = reA + tr;
        im[a] = imA + ti;
      }
    }
  }
}

/** Nombre de trames pour `n` échantillons (bords non rognés, comme Kaldi). */
export function frameCount(n: number): number {
  return Math.floor((n + SHIFT / 2) / SHIFT);
}

/** Échantillon `i` avec réflexion aux bords (règle de Kaldi pour snip_edges = false). */
function at(x: Float32Array, i: number): number {
  const n = x.length;
  while (i < 0 || i >= n) i = i < 0 ? -i - 1 : 2 * n - 1 - i;
  return v(x, i);
}

/**
 * Banc de filtres de `samples` (16 kHz, mono, valeurs dans [-1, 1]) : tableau [trames × 80], ligne par ligne.
 * `normalize` : moyenne nulle et écart-type 1 par bande (ce qu'attend le modèle).
 */
export function fbank(samples: Float32Array, normalize = true): { data: Float32Array; frames: number } {
  setup();
  const w = window as Float64Array;
  const bk = banks as Array<{ first: number; w: Float64Array }>;
  const frames = frameCount(samples.length);
  const out = new Float32Array(frames * BINS);
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  for (let f = 0; f < frames; f++) {
    const start = f * SHIFT + SHIFT / 2 - FRAME / 2;
    let mean = 0;
    for (let i = 0; i < FRAME; i++) { const x = at(samples, start + i) * 32768; re[i] = x; mean += x; }
    mean /= FRAME;
    for (let i = 0; i < FRAME; i++) re[i] = v(re, i) - mean;
    for (let i = FRAME - 1; i > 0; i--) re[i] = v(re, i) - PREEMPH * v(re, i - 1);
    re[0] = v(re, 0) * (1 - PREEMPH);
    for (let i = 0; i < FRAME; i++) re[i] = v(re, i) * v(w, i);
    re.fill(0, FRAME);
    im.fill(0);
    fft(re, im);
    bk.forEach(({ first, w: weights }, b) => {
      let e = 0;
      for (let k = 0; k < weights.length; k++) {
        const r = v(re, first + k);
        const m = v(im, first + k);
        e += v(weights, k) * (r * r + m * m);
      }
      out[f * BINS + b] = Math.log(Math.max(e, EPS));
    });
  }
  if (normalize && frames > 0) {
    for (let b = 0; b < BINS; b++) {
      let m = 0;
      for (let f = 0; f < frames; f++) m += v(out, f * BINS + b);
      m /= frames;
      let sq = 0;
      for (let f = 0; f < frames; f++) { const d = v(out, f * BINS + b) - m; sq += d * d; }
      const sd = Math.sqrt(sq / frames) + 1e-5;
      for (let f = 0; f < frames; f++) out[f * BINS + b] = (v(out, f * BINS + b) - m) / sd;
    }
  }
  return { data: out, frames };
}

export const FBANK_BINS = BINS;
