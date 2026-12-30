import { contextVector, cosine, type RecoContext, type Vec } from './taste-core.js';

const EXPLORE_RATE = 0.15;
const FULL_CONFIDENCE_SIGNALS = 30;
const FATIGUE_STEP = 0.08;
const FATIGUE_MAX = 0.4;
const SEEN_PENALTY = 0.6;
const PROTECTED_HEAD = 2;

export interface RankCandidate {
  item: string;
  features: Vec;
}

export interface RankSignals {
  taste: Vec;
  signals: number;
  ctx: RecoContext;
  cf: Readonly<Record<string, number>>;
  pop: Readonly<Record<string, number>>;
  fatigue: Readonly<Record<string, number>>;
  seen: ReadonlySet<string>;
  rejected: ReadonlySet<string>;
}

type RankWhy = { kind: 'feature'; key: string } | { kind: 'cf' } | { kind: 'popular' } | { kind: 'explore' } | null;

export interface Ranked {
  item: string;
  score: number;
  explore: boolean;
  why: RankWhy;
}

export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function confidence(signals: number): number {
  return Math.max(0, Math.min(1, signals / FULL_CONFIDENCE_SIGNALS));
}

export function strongestMatch(taste: Vec, features: Vec): string | null {
  let best: string | null = null;
  let bestValue = 0;
  for (const [k, w] of Object.entries(features)) {
    if (k.startsWith('t:') || k.startsWith('x:')) continue;
    const value = w * (taste[k] ?? 0);
    if (value > bestValue) {
      best = k;
      bestValue = value;
    }
  }
  return best;
}

interface Parts {
  content: number;
  cf: number;
  pop: number;
}

function whyOf(parts: Parts, taste: Vec, features: Vec): RankWhy {
  if (parts.cf >= 0.5 && 0.35 * parts.cf > 0.55 * parts.content) return { kind: 'cf' };
  const key = parts.content > 0 ? strongestMatch(taste, features) : null;
  if (key !== null) return { kind: 'feature', key };
  return parts.pop >= 0.5 ? { kind: 'popular' } : null;
}

interface Place {
  index: number;
  count: number;
}

function scoreOne(c: RankCandidate, { index, count }: Place, s: RankSignals, maxPop: number): Ranked {
  const conf = confidence(s.signals);
  const full: Vec = { ...c.features, ...contextVector(c.item, s.ctx) };
  const parts: Parts = {
    content: cosine(s.taste, full),
    cf: Math.max(0, Math.min(1, s.cf[c.item] ?? 0)),
    pop: maxPop > 0 ? Math.log1p(s.pop[c.item] ?? 0) / Math.log1p(maxPop) : 0,
  };
  const prior = count <= 1 ? 1 : 1 - index / (count - 1);
  const fatigue = Math.min(FATIGUE_MAX, FATIGUE_STEP * (s.fatigue[c.item] ?? 0));
  const score =
    conf * 0.55 * parts.content +
    0.35 * parts.cf +
    0.1 * parts.pop +
    (0.05 + 0.25 * (1 - conf)) * prior -
    fatigue -
    (s.seen.has(c.item) ? SEEN_PENALTY : 0);
  return { item: c.item, score, explore: false, why: whyOf(parts, s.taste, full) };
}

export function explorePositions(count: number, rate: number = EXPLORE_RATE): number[] {
  const slots = Math.floor(count * rate);
  const out: number[] = [];
  for (let j = 0; j < slots; j += 1) {
    const at = Math.max(PROTECTED_HEAD, Math.floor(((j + 1) * count) / (slots + 1)));
    if (at < count && !out.includes(at)) out.push(at);
  }
  return out;
}

export function rankCandidates(candidates: readonly RankCandidate[], s: RankSignals, seed: number, rate: number = EXPLORE_RATE): Ranked[] {
  const unique = [...new Map(candidates.map((c) => [c.item, c])).values()].filter((c) => !s.rejected.has(c.item));
  const maxPop = Math.max(0, ...unique.map((c) => s.pop[c.item] ?? 0));
  const scored = unique.map((c, index) => scoreOne(c, { index, count: unique.length }, s, maxPop));
  const ordered = [...scored].sort((a, b) => b.score - a.score || (a.item < b.item ? -1 : 1));
  const positions = explorePositions(ordered.length, rate);
  if (positions.length === 0) return ordered;
  const half = Math.ceil(ordered.length / 2);
  const pool = ordered.slice(half).filter((r) => !s.seen.has(r.item));
  const random = prng(seed);
  const picked: Ranked[] = [];
  for (let j = 0; j < positions.length && pool.length > 0; j += 1) {
    const [chosen] = pool.splice(Math.floor(random() * pool.length), 1);
    picked.push({ ...(chosen as Ranked), explore: true, why: { kind: 'explore' } });
  }
  const rest = ordered.filter((r) => !picked.some((p) => p.item === r.item));
  picked.forEach((p, j) => rest.splice(Math.min(positions[j] as number, rest.length), 0, p));
  return rest;
}
