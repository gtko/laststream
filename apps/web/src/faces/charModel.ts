import { val as v } from './num';

export const DINO_URL = 'https://huggingface.co/onnx-community/dinov2-small/resolve/8b1f705a3a7f6f062f6bdd21986c1583d3ef105d/onnx/model_quantized.onnx';
export const HEADS_URL = 'https://huggingface.co/deepghs/anime_head_detection/resolve/06604feee81983792a57c21081e539c0ae229833/head_detect_v2.0_n_yv11/model.onnx';

export const EMB_SIZE = 224;
export const HEAD_SIZE = 640;
const HIDDEN = 384;
export const EMB_DIM = 2 * HIDDEN;

const HEAD_THRESHOLD = 0.3;
const MAX_HEADS = 6;

const MARGIN = 0.04;
const SURE_MARGIN = 0.08;
const MIN_SCORE = 0.5;

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export function rgbaToChw(rgba: ArrayLike<number>, width: number, height: number, normalize: boolean): Float32Array {
  const n = width * height;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const x = v(rgba, i * 4 + c) / 255;
      out[c * n + i] = normalize ? (x - v(MEAN, c)) / v(STD, c, 1) : x;
    }
  }
  return out;
}

export function unit(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const k = s ? 1 / Math.sqrt(s) : 0;
  return v.map((x) => x * k);
}

export function pooled(hidden: Float32Array, tokens: number): Float32Array {
  const out = new Float32Array(EMB_DIM);
  for (let d = 0; d < HIDDEN; d++) out[d] = v(hidden, d);
  for (let t = 1; t < tokens; t++) {
    const base = t * HIDDEN;
    for (let d = 0; d < HIDDEN; d++) out[HIDDEN + d] = v(out, HIDDEN + d) + v(hidden, base + d);
  }
  for (let d = 0; d < HIDDEN; d++) out[HIDDEN + d] = v(out, HIDDEN + d) / Math.max(1, tokens - 1);
  return unit(out);
}

export interface HeadBox { x: number; y: number; width: number; height: number; score: number }

function iou(a: HeadBox, b: HeadBox): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.width * a.height + b.width * b.height - inter || 1);
}

export function parseHeads(out: ArrayLike<number>, n: number, scale: number, threshold = HEAD_THRESHOLD, max = MAX_HEADS): HeadBox[] {
  const found: HeadBox[] = [];
  for (let i = 0; i < n; i++) {
    const score = v(out, 4 * n + i);
    if (score < threshold) continue;
    const cx = v(out, i), cy = v(out, n + i), w = v(out, 2 * n + i), h = v(out, 3 * n + i);
    found.push({ x: (cx - w / 2) / scale, y: (cy - h / 2) / scale, width: w / scale, height: h / scale, score });
  }
  found.sort((a, b) => b.score - a.score);
  const kept: HeadBox[] = [];
  for (const b of found) {
    if (kept.every((k) => iou(b, k) < 0.5)) kept.push(b);
    if (kept.length >= max) break;
  }
  return kept;
}

export function headSquare(b: { x: number; y: number; width: number; height: number }, width: number, height: number, pad = 0.25) {
  const side = Math.max(b.width, b.height) * (1 + pad);
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const x = Math.max(0, cx - side / 2), y = Math.max(0, cy - side / 2);
  return { x, y, width: Math.min(width, cx + side / 2) - x, height: Math.min(height, cy + side / 2) - y };
}

function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += v(a, i) * v(b, i);
  return s;
}

export interface CharPrints { key: string; prints: Float32Array[] }
export interface CharScore { key: string; score: number }

export function rankChars(v: Float32Array, refs: CharPrints[]): CharScore[] {
  const out: CharScore[] = [];
  for (const r of refs) {
    let best = -1;
    for (const p of r.prints) best = Math.max(best, cosine(v, p));
    if (r.prints.length) out.push({ key: r.key, score: best });
  }
  return out.sort((a, b) => b.score - a.score);
}

export function verdict(ranked: CharScore[]): { key: string | null; likely: boolean; margin: number } {
  const top = ranked[0];
  if (!top) return { key: null, likely: false, margin: 0 };
  const margin = top.score - (ranked[1] ? ranked[1].score : 0);
  if (top.score < MIN_SCORE || margin < MARGIN) return { key: null, likely: false, margin };
  return { key: top.key, likely: margin < SURE_MARGIN, margin };
}

export function charLikeness(score: number): number {
  return Math.round(Math.max(0, Math.min(1, (score - 0.45) / 0.4)) * 100);
}
