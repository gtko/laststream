export function plainWord(w: string): string {
  return w
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9']/g, '');
}

import { val as v } from './num';

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

export function parseTokens(text: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const line of text.split('\n')) {
    const m = /^(\S+)\s+(\d+)\s*$/.exec(line);
    if (m?.[1]) map.set(m[1], Number(m[2]));
  }
  return map;
}

export function tokenize(word: string, tokens: Map<string, number>): number[] {
  const plain = plainWord(word).replace(/[0-9]/g, (d) => DIGITS[Number(d)] ?? '');
  if (!plain) return [];
  const s = '▁' + plain;
  const out: number[] = [];
  let i = 0;
  while (i < s.length) {
    let found = false;
    for (let j = s.length; j > i; j--) {
      const id = tokens.get(s.slice(i, j));
      if (id !== undefined) { out.push(id); i = j; found = true; break; }
    }
    if (!found) i++;
  }
  return out;
}

export function ctcAlign(logp: Float32Array, frames: number, classes: number, seq: readonly number[], blank: number): { first: Int32Array; last: Int32Array } {
  const L = seq.length;
  const S = 2 * L + 1;
  const first = new Int32Array(L).fill(-1);
  const last = new Int32Array(L).fill(-1);
  if (L === 0 || frames === 0) return { first, last };
  const ext = new Int32Array(S);
  for (let s = 0; s < S; s++) ext[s] = s % 2 === 0 ? blank : v(seq, (s - 1) >> 1);
  const skip = new Uint8Array(S);
  for (let s = 2; s < S; s++) skip[s] = ext[s] !== blank && ext[s] !== ext[s - 2] ? 1 : 0;
  const NEG = -1e30;
  let prev = new Float64Array(S).fill(NEG);
  let cur = new Float64Array(S);
  const back = new Uint8Array(frames * S);
  prev[0] = v(logp, v(ext, 0));
  if (S > 1) prev[1] = v(logp, v(ext, 1));
  for (let t = 1; t < frames; t++) {
    const row = t * classes;
    const lo = Math.max(0, S - 2 * (frames - t));
    const hi = Math.min(S - 1, 2 * t + 1);
    cur.fill(NEG);
    for (let s = lo; s <= hi; s++) {
      let best = v(prev, s, NEG);
      let arg = 0;
      const stay = v(prev, s - 1, NEG);
      if (s >= 1 && stay > best) { best = stay; arg = 1; }
      const jump = v(prev, s - 2, NEG);
      if (skip[s] && jump > best) { best = jump; arg = 2; }
      cur[s] = best + v(logp, row + v(ext, s));
      back[t * S + s] = arg;
    }
    [prev, cur] = [cur, prev];
  }
  let s = S === 1 || v(prev, S - 1, NEG) >= v(prev, S - 2, NEG) ? S - 1 : S - 2;
  if (v(prev, s, NEG) <= NEG / 2) return { first, last };
  for (let t = frames - 1; t >= 0; t--) {
    if (s % 2 === 1) {
      const k = (s - 1) >> 1;
      if (v(last, k) < 0) last[k] = t;
      first[k] = t;
    }
    s -= v(back, t * S + s);
  }
  return { first, last };
}

export interface WordTime {
  start: number;
  end: number;
}

export function alignWords(
  logp: Float32Array, frames: number, classes: number, words: readonly string[], tokens: Map<string, number>, frameSec: number,
): WordTime[] {
  const blank = classes - 1;
  const seq: number[] = [];
  const span: Array<[number, number]> = [];
  for (const w of words) {
    const ids = tokenize(w, tokens);
    span.push([seq.length, seq.length + ids.length]);
    seq.push(...ids);
  }
  const { first, last } = ctcAlign(logp, frames, classes, seq, blank);
  const peak = (k: number): number => {
    const token = v(seq, k);
    const score = (t: number): number => v(logp, t * classes + token, -Infinity);
    let best = v(first, k);
    for (let t = best + 1; t <= v(last, k); t++) if (score(t) > score(best)) best = t;
    return best;
  };
  const out: WordTime[] = span.map(([a, b]) => {
    if (b === a || v(first, a) < 0) return { start: NaN, end: NaN };
    return { start: peak(a) * frameSec, end: (v(last, b - 1) + 1) * frameSec };
  });
  return fillGaps(out, 0, frames * frameSec);
}

export function fillGaps(times: WordTime[], t0: number, t1: number): WordTime[] {
  const out = times.map((t) => ({ ...t }));
  const placed = (k: number): boolean => Number.isFinite(out[k]?.start);
  let i = 0;
  while (i < out.length) {
    if (placed(i)) { i++; continue; }
    let j = i;
    while (j < out.length && !placed(j)) j++;
    const from = out[i - 1]?.end ?? t0;
    const to = out[j]?.start ?? t1;
    const step = Math.max(0, to - from) / (j - i);
    for (let k = i; k < j; k++) out[k] = { start: from + (k - i) * step, end: from + (k - i + 1) * step };
    i = j;
  }
  return out;
}
