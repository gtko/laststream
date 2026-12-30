export type Vec = Record<string, number>;

export interface TitleFeatures {
  g?: readonly number[];
  l?: string;
  y?: number;
  c?: readonly string[];
  p?: readonly number[];
  k?: readonly number[];
}

export const RECO_KINDS = [
  'impression',
  'open',
  'trailer',
  'play',
  'stop',
  'finish',
  'rewatch',
  'list',
  'later',
  'like',
  'dislike',
  'hide',
  'swipe_yes',
  'swipe_no',
  'search',
] as const;
export type RecoKind = (typeof RECO_KINDS)[number];

export const POSITIVE_KINDS: readonly RecoKind[] = ['finish', 'rewatch', 'like', 'list'];
export const REJECT_KINDS: readonly RecoKind[] = ['hide', 'dislike'];

const KIND_WEIGHT: Record<RecoKind, number> = {
  impression: 0,
  open: 0.5,
  trailer: 0.3,
  play: 1,
  stop: 0,
  finish: 2,
  rewatch: 2.5,
  list: 1.2,
  later: 1,
  like: 2.5,
  dislike: -2,
  hide: -2.5,
  swipe_yes: 0.8,
  swipe_no: -0.5,
  search: 0.4,
};

const ABANDON_RATIO = 0.15;

export function signalWeight(kind: RecoKind, value: number | null): number {
  if (kind !== 'stop') return KIND_WEIGHT[kind];
  const ratio = value === null || !Number.isFinite(value) ? 0 : Math.min(1, Math.max(0, value));
  return ratio < ABANDON_RATIO ? -0.7 : ratio;
}

const FAMILY_WEIGHT = { g: 1, l: 0.6, d: 0.4, c: 0.4, p: 0.8, k: 0.7, t: 0.3 } as const;

export function typeOfItem(item: string): 'movie' | 'tv' {
  return item.startsWith('tv:') ? 'tv' : 'movie';
}

function addAll(out: Vec, prefix: string, values: readonly (string | number)[] | undefined, weight: number): void {
  if (values === undefined || values.length === 0) return;
  const each = weight / Math.sqrt(values.length);
  for (const v of values) out[`${prefix}:${v}`] = (out[`${prefix}:${v}`] ?? 0) + each;
}

export function norm(v: Vec): number {
  let sum = 0;
  for (const w of Object.values(v)) sum += w * w;
  return Math.sqrt(sum);
}

export function scale(v: Vec, factor: number): Vec {
  const out: Vec = {};
  for (const [k, w] of Object.entries(v)) out[k] = w * factor;
  return out;
}

export function featureVector(item: string, f: TitleFeatures): Vec {
  const out: Vec = { [`t:${typeOfItem(item)}`]: FAMILY_WEIGHT.t };
  addAll(out, 'g', f.g, FAMILY_WEIGHT.g);
  if (f.l !== undefined && f.l !== '') out[`l:${f.l}`] = FAMILY_WEIGHT.l;
  if (f.y !== undefined && Number.isFinite(f.y)) out[`d:${Math.floor(f.y / 10) * 10}`] = FAMILY_WEIGHT.d;
  addAll(out, 'c', f.c, FAMILY_WEIGHT.c);
  addAll(out, 'p', f.p, FAMILY_WEIGHT.p);
  addAll(out, 'k', f.k, FAMILY_WEIGHT.k);
  const n = norm(out);
  return n === 0 ? {} : scale(out, 1 / n);
}

export function hourBucket(hour: number): 'morning' | 'afternoon' | 'evening' | 'night' {
  if (hour >= 6 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 23) return 'evening';
  return 'night';
}

export interface RecoContext {
  hour?: number | null;
  device?: string | null;
}

export function contextVector(item: string, ctx: RecoContext): Vec {
  const out: Vec = {};
  const type = typeOfItem(item);
  if (typeof ctx.hour === 'number' && ctx.hour >= 0 && ctx.hour < 24) out[`x:${hourBucket(ctx.hour)}|${type}`] = 0.25;
  if (typeof ctx.device === 'string' && ctx.device !== '') out[`x:${ctx.device}|${type}`] = 0.25;
  return out;
}

export const HALF_LIFE_MS = 60 * 86_400_000;
export const MAX_FEATURES = 300;
const EPSILON = 1e-3;

export function decay(v: Vec, elapsedMs: number, halfLifeMs: number = HALF_LIFE_MS): Vec {
  if (!(elapsedMs > 0)) return { ...v };
  return scale(v, Math.pow(0.5, elapsedMs / halfLifeMs));
}

export function accumulate(taste: Vec, features: Vec, weight: number): Vec {
  const out: Vec = { ...taste };
  for (const [k, w] of Object.entries(features)) out[k] = (out[k] ?? 0) + w * weight;
  return prune(out);
}

export function prune(v: Vec, max: number = MAX_FEATURES): Vec {
  const entries = Object.entries(v).filter(([, w]) => Number.isFinite(w) && Math.abs(w) >= EPSILON);
  entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || (a[0] < b[0] ? -1 : 1));
  return Object.fromEntries(entries.slice(0, max));
}

export function dot(a: Vec, b: Vec): number {
  const [small, big] = Object.keys(a).length <= Object.keys(b).length ? [a, b] : [b, a];
  let sum = 0;
  for (const [k, w] of Object.entries(small)) sum += w * (big[k] ?? 0);
  return sum;
}

export function cosine(a: Vec, b: Vec): number {
  const na = norm(a);
  const nb = norm(b);
  if (na === 0 || nb === 0) return 0;
  return Math.max(-1, Math.min(1, dot(a, b) / (na * nb)));
}

export function blend(tastes: readonly Vec[]): Vec {
  const out: Vec = {};
  const parts = tastes.filter((t) => norm(t) > 0);
  for (const t of parts) {
    const unit = scale(t, 1 / norm(t) / parts.length);
    for (const [k, w] of Object.entries(unit)) out[k] = (out[k] ?? 0) + w;
  }
  return out;
}

export interface TopFeature {
  key: string;
  weight: number;
}

export function topFeatures(v: Vec, limit: number): { liked: TopFeature[]; disliked: TopFeature[] } {
  const entries = Object.entries(v).map(([key, weight]) => ({ key, weight }));
  const liked = entries.filter((e) => e.weight > 0).sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1));
  const disliked = entries.filter((e) => e.weight < 0).sort((a, b) => a.weight - b.weight || (a.key < b.key ? -1 : 1));
  return { liked: liked.slice(0, limit), disliked: disliked.slice(0, limit) };
}
