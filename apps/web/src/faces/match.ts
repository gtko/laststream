import { pointAt, val as v } from './num';

export interface FaceBox { x: number; y: number; width: number; height: number }

export interface CastPerson {
  id: number | string; name: string; role: string; photo?: string; photos?: string[]; stills?: string[];
  charKey?: string;
}

export interface CastRef { person: CastPerson; descriptors: Float32Array[] }

export interface FaceFound { box: FaceBox; descriptor: Float32Array; alt?: Float32Array[]; profile?: boolean; score?: number }

export interface FaceSpot { box: FaceBox; points: [number, number][] }

export interface Candidate { person: CastPerson; distance: number; likeness: number }

export interface FaceMatch { box: FaceBox; person: CastPerson | null; likely: boolean; distance: number; candidates: Candidate[]; prints: Float32Array[]; profile?: boolean;
  char?: boolean }

const PROFILE_RATIO = 0.1;
export const UNNAMED_MIN_SCORE = 0.5;

export function plausibleFace(points: { x: number; y: number }[], box: FaceBox): boolean {
  if (points.length < 68) return false;
  const mean = (a: number, b: number) => {
    let x = 0, y = 0;
    for (let i = a; i < b; i++) { const p = pointAt(points, i); x += p.x; y += p.y; }
    return { x: x / (b - a), y: y / (b - a) };
  };
  const eyeL = mean(36, 42), eyeR = mean(42, 48), nose = pointAt(points, 30), chin = pointAt(points, 8);
  const mouth = mean(48, 60);
  const eyes = Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y);
  if (eyes < box.width * 0.12 || eyes > box.width * 0.8) return false;
  const eyeY = (eyeL.y + eyeR.y) / 2;
  if (!(eyeY < nose.y && nose.y < mouth.y + eyes * 0.1 && mouth.y < chin.y)) return false;
  const height = chin.y - eyeY;
  if (height < eyes * 0.7 || height > eyes * 2.8) return false;
  const m0 = pointAt(points, 48), m1 = pointAt(points, 54);
  const mouthW = Math.hypot(m1.x - m0.x, m1.y - m0.y);
  return mouthW > eyes * 0.3 && mouthW < eyes * 1.6;
}

const PROFILE_OUTSIDE = 0.1;

export function isProfile(points: { x: number; y: number }[]): boolean {
  if (points.length < 46) return false;
  const nose = pointAt(points, 30).x;
  const left = pointAt(points, 36).x;
  const right = pointAt(points, 45).x;
  const a = Math.abs(nose - left);
  const b = Math.abs(right - nose);
  const big = Math.max(a, b);
  const lo = Math.min(left, right);
  const hi = Math.max(left, right);
  const margin = (hi - lo) * PROFILE_OUTSIDE;
  if (nose < lo - margin || nose > hi + margin) return true;
  return big > 0 && Math.min(a, b) / big < PROFILE_RATIO;
}

export const MAX_DISTANCE = 0.55;
const MIN_MARGIN = 0.1;
const LOOSE_DISTANCE = 0.6;
const LOOSE_MARGIN = 0.15;
const CANDIDATE_DISTANCE = 0.78;
const LIKELY_DISTANCE = 0.58;
const LIKELY_MARGIN = 0.048;
const MAX_CANDIDATES = 3;

export function likeness(d: number): number {
  return Math.round(Math.min(Math.max((0.8 - d) / 0.4, 0), 1) * 100);
}

const DLIB = 128;

function l2(a: ArrayLike<number>, b: ArrayLike<number>, n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = v(a, i) - v(b, i);
    s += d * d;
  }
  return Math.sqrt(s);
}

export function distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 2 * DLIB && b.length === 2 * DLIB) {
    let dot = 0;
    for (let i = DLIB; i < 2 * DLIB; i++) dot += v(a, i) * v(b, i);
    return (l2(a, b, DLIB) + 0.942 * (1 - dot)) / 2;
  }
  return l2(a, b, Math.min(a.length, b.length, DLIB));
}

function distanceTo(face: Float32Array[], ref: CastRef): number {
  let best = Infinity;
  for (const f of face) for (const d of ref.descriptors) best = Math.min(best, distance(f, d));
  return best;
}

export function matchFaces(faces: FaceFound[], refs: CastRef[]): FaceMatch[] {
  const usable = refs.filter((r) => r.descriptors.length > 0);
  const weak = new Set<FaceMatch>();
  const out: FaceMatch[] = faces.map((f) => {
    const prints = [f.descriptor, ...(f.alt || [])];
    const ranked = usable.map((r) => ({ r, d: distanceTo(prints, r) })).sort((a, b) => a.d - b.d);
    const first = ranked[0];
    const second = ranked[1];
    const gap = first && second ? second.d - first.d : Infinity;
    const sure = !!first && ((first.d <= MAX_DISTANCE && gap >= MIN_MARGIN) || (!!second && first.d <= LOOSE_DISTANCE && gap >= LOOSE_MARGIN));
    const likely = !f.profile && !sure && !!first && !!second && first.d <= LIKELY_DISTANCE && gap >= LIKELY_MARGIN;
    const candidates = f.profile ? [] : ranked.filter((x) => x.d <= CANDIDATE_DISTANCE).slice(0, MAX_CANDIDATES)
      .map((x) => ({ person: x.r.person, distance: x.d, likeness: likeness(x.d) }));
    const m: FaceMatch = { box: f.box, person: sure || likely ? first.r.person : null, likely, distance: first ? first.d : Infinity, candidates, prints };
    if (f.profile) m.profile = true;
    if (f.score !== undefined && f.score < UNNAMED_MIN_SCORE) weak.add(m);
    return m;
  });
  const byPerson = new Map<CastPerson, FaceMatch>();
  for (const m of out) {
    if (!m.person) continue;
    const prev = byPerson.get(m.person);
    if (!prev) { byPerson.set(m.person, m); continue; }
    const prevFirst = prev.likely === m.likely ? prev.distance <= m.distance : !prev.likely;
    const loser = prevFirst ? m : prev;
    if (loser === prev) byPerson.set(m.person, m);
    loser.person = null;
    loser.likely = false;
  }
  return out.filter((m) => m.person || !weak.has(m)).sort((a, b) => a.box.x - b.box.x);
}

export function tiles(width: number, height: number, size = 640, overlap = 0.25): FaceBox[] {
  if (width <= size * 1.2 && height <= size * 1.2) return [];
  const step = size * (1 - overlap);
  const along = (len: number) => {
    if (len <= size) return [0];
    const n = Math.ceil((len - size) / step) + 1;
    return Array.from({ length: n }, (_, i) => Math.round(i * (len - size) / (n - 1)));
  };
  const w = Math.min(size, width);
  const h = Math.min(size, height);
  const out: FaceBox[] = [];
  for (const y of along(height)) for (const x of along(width)) out.push({ x, y, width: w, height: h });
  return out;
}

export function overlapRatio(a: FaceBox, b: FaceBox): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.width * a.height, b.width * b.height);
}

export function largerPhoto(url: string): string {
  return url.replace(/\/t\/p\/w\d+\//, '/t/p/h632/');
}

export function boxOnScreen(box: FaceBox, src: { width: number; height: number }, el: { width: number; height: number }, fit: string): FaceBox {
  if (!src.width || !src.height) return { x: 0, y: 0, width: 0, height: 0 };
  const { sx, sy, ox, oy } = screenScale(src, el, fit);
  return { x: ox + box.x * sx, y: oy + box.y * sy, width: box.width * sx, height: box.height * sy };
}

function screenScale(src: { width: number; height: number }, el: { width: number; height: number }, fit: string): { sx: number; sy: number; ox: number; oy: number } {
  let sx = el.width / src.width;
  let sy = el.height / src.height;
  if (fit === 'contain' || fit === 'cover') {
    const s = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy);
    sx = s;
    sy = s;
  }
  return { sx, sy, ox: (el.width - src.width * sx) / 2, oy: (el.height - src.height * sy) / 2 };
}
