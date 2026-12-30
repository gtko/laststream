const SIG_W = 16;
const SIG_H = 9;
const BINS = 8;

export interface FrameSig {
  luma: Float32Array;
  hist: Float32Array;
  mean: number;
}

function bump(a: Float32Array, i: number, x: number): void {
  a[i] = (a[i] ?? 0) + x;
}

const at = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;

export function frameSignature(rgba: ArrayLike<number>, w: number, h: number): FrameSig {
  const luma = new Float32Array(SIG_W * SIG_H);
  const count = new Float32Array(SIG_W * SIG_H);
  const hist = new Float32Array(BINS * 3);
  let n = 0;
  let total = 0;
  const step = w > 64 ? 2 : 1;
  for (let y = 0; y < h; y += step) {
    const cy = Math.min(SIG_H - 1, Math.floor((y * SIG_H) / h));
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const r = at(rgba, i);
      const g = at(rgba, i + 1);
      const b = at(rgba, i + 2);
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const c = cy * SIG_W + Math.min(SIG_W - 1, Math.floor((x * SIG_W) / w));
      bump(luma, c, l);
      bump(count, c, 1);
      bump(hist, (r * BINS) >> 8, 1);
      bump(hist, BINS + ((g * BINS) >> 8), 1);
      bump(hist, 2 * BINS + ((b * BINS) >> 8), 1);
      total += l;
      n += 1;
    }
  }
  for (let i = 0; i < luma.length; i++) { const k = at(count, i); luma[i] = k ? at(luma, i) / k : 0; }
  if (n) for (let i = 0; i < hist.length; i++) hist[i] = at(hist, i) / n;
  return { luma, hist, mean: n ? total / n : 0 };
}

export function sigDistance(a: FrameSig, b: FrameSig): number {
  let dl = 0;
  for (let i = 0; i < a.luma.length; i++) dl += Math.abs(at(a.luma, i) - at(b.luma, i));
  dl /= a.luma.length * 255;
  let dh = 0;
  for (let i = 0; i < a.hist.length; i++) dh += Math.abs(at(a.hist, i) - at(b.hist, i));
  dh /= 6;
  return Math.min(1, dl * 1.6 * 0.5 + dh * 0.5);
}

export interface Cut {
  t: number;
  s: number;
}

const MIN_DIST = 0.2;
const RATIO = 2.6;
const WINDOW = 9;
export const MAX_GAP = 3.2;
const DARK = 10;

export class CutDetector {
  private prev: { t: number; sig: FrameSig } | null = null;
  private recent: number[] = [];
  private lastCut = -Infinity;

  push(t: number, sig: FrameSig): Cut | null {
    const prev = this.prev;
    this.prev = { t, sig };
    if (!prev || t <= prev.t || t - prev.t > MAX_GAP) { this.recent = []; return null; }
    const d = sigDistance(prev.sig, sig);
    const base = median(this.recent);
    this.recent.push(d);
    if (this.recent.length > WINDOW) this.recent.shift();
    if (prev.sig.mean < DARK && sig.mean < DARK) return null;
    if (d < MIN_DIST || d < base * RATIO + 0.04 || t - this.lastCut < 1.5) return null;
    this.lastCut = t;
    return { t: Math.round(((prev.t + t) / 2) * 10) / 10, s: Math.round(Math.min(1, d * 1.4) * 100) / 100 };
  }

  reset(): void { this.prev = null; this.recent = []; }
}

function median(xs: readonly number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return at(s, s.length >> 1);
}

export function addRange(ranges: ReadonlyArray<readonly [number, number]>, a: number, b: number): Array<[number, number]> {
  const all: Array<[number, number]> = [...ranges.map((r): [number, number] => [r[0], r[1]]), [Math.min(a, b), Math.max(a, b)] as [number, number]].sort((x, y) => x[0] - y[0]);
  const out: Array<[number, number]> = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

export function coveredIn(ranges: ReadonlyArray<readonly [number, number]>, a: number, b: number): number {
  let s = 0;
  for (const [x, y] of ranges) s += Math.max(0, Math.min(b, y) - Math.max(a, x));
  return s;
}

export function mergeCuts(base: readonly Cut[], more: readonly Cut[]): Cut[] {
  const all = [...base, ...more].sort((a, b) => a.t - b.t);
  const out: Cut[] = [];
  for (const c of all) {
    const last = out[out.length - 1];
    if (last && c.t - last.t < 1) { if (c.s > last.s) out[out.length - 1] = c; } else out.push(c);
  }
  return out;
}

export interface StoredCuts { v: 1; c: number[]; r: number[] }

export function encodeCuts(cuts: readonly Cut[], ranges: ReadonlyArray<readonly [number, number]>): StoredCuts {
  return { v: 1, c: cuts.flatMap((x) => [Math.round(x.t * 10), Math.round(x.s * 100)]), r: ranges.flatMap((r) => [Math.floor(r[0]), Math.ceil(r[1])]) };
}

export function decodeCuts(raw: unknown): { cuts: Cut[]; ranges: Array<[number, number]> } {
  const o = raw as Partial<StoredCuts> | null;
  if (!o || o.v !== 1 || !Array.isArray(o.c) || !Array.isArray(o.r)) return { cuts: [], ranges: [] };
  const cuts: Cut[] = [];
  for (let i = 0; i + 1 < o.c.length; i += 2) {
    const t = Number(o.c[i]) / 10;
    const s = Number(o.c[i + 1]) / 100;
    if (Number.isFinite(t) && t >= 0 && Number.isFinite(s)) cuts.push({ t, s: Math.min(1, Math.max(0, s)) });
  }
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i + 1 < o.r.length; i += 2) {
    const a = Number(o.r[i]);
    const b = Number(o.r[i + 1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) ranges.push([a, b]);
  }
  return { cuts: cuts.sort((a, b) => a.t - b.t), ranges };
}
