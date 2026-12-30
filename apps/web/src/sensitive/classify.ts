import type { SensitiveCategory } from '../data/sensitivePrefs';

export const INPUT_SIZE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];

export function toTensor(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const n = INPUT_SIZE * INPUT_SIZE;
  if (rgba.length < n * 4) throw new Error('sensitive_bad_frame');
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[c * n + i] = ((rgba[i * 4 + c] ?? 0) / 255 - (MEAN[c] ?? 0)) / (STD[c] ?? 1);
  }
  return out;
}

interface Head { w: number[]; b: number; threshold: number }
export type Heads = Record<SensitiveCategory, Head>;
export type Scores = Record<SensitiveCategory, number>;

export function scoreEmbedding(emb: ArrayLike<number>, heads: Heads): Scores {
  let norm = 0;
  for (let i = 0; i < emb.length; i++) norm += (emb[i] ?? 0) ** 2;
  norm = Math.sqrt(norm) || 1;
  const out = {} as Scores;
  for (const cat of Object.keys(heads) as SensitiveCategory[]) {
    const h = heads[cat];
    let z = h.b;
    h.w.forEach((w, i) => { z += w * ((emb[i] ?? 0) / norm); });
    out[cat] = 1 / (1 + Math.exp(-z));
  }
  return out;
}

export function flagged(scores: Scores, heads: Heads, wanted: readonly SensitiveCategory[]): SensitiveCategory[] {
  return wanted.filter((c) => heads[c] && scores[c] >= heads[c].threshold);
}
