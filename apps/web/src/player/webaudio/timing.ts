export const DRIFT_RESYNC_S = 0.08;
const DRIFT_HARD_S = 0.25;
export const START_AHEAD_S = 3;
export const UNDERRUN_S = 0.25;
export const MAX_AHEAD_S = 8;
export const LOOKAHEAD_S = 1;
export const PREFETCH_TARGET_S = 30;
const CONTIGUOUS_EPS_S = 0.002;

export interface Anchor {
  media: number;
  ctx: number;
  rate: number;
}

export function mappedMedia(a: Anchor, ctxNow: number): number {
  return a.media + (ctxNow - a.ctx) * a.rate;
}

export function whenFor(a: Anchor, ts: number, latency = 0): number {
  return a.ctx + (ts - a.media) / a.rate - latency;
}

export function driftSeconds(a: Anchor, ctxNow: number, videoTime: number): number {
  return mappedMedia(a, ctxNow) - videoTime;
}

export function needsRecalibration(drift: number, threshold = DRIFT_RESYNC_S): boolean {
  return Math.abs(drift) > threshold;
}

export function driftVerdict(drift: number, strikes: number): { strikes: number; resync: boolean } {
  if (!needsRecalibration(drift)) return { strikes: 0, resync: false };
  if (Math.abs(drift) > DRIFT_HARD_S || strikes + 1 >= 2) return { strikes: 0, resync: true };
  return { strikes: strikes + 1, resync: false };
}

export function aheadSeconds(lastEnd: number, videoTime: number): number {
  return Number.isFinite(lastEnd) ? Math.max(0, lastEnd - videoTime) : 0;
}

export function readyToPlay(ahead: number, eof: boolean, minAhead = START_AHEAD_S): boolean {
  return ahead >= minAhead || eof;
}

export function underrun(ahead: number, eof: boolean, min = UNDERRUN_S): boolean {
  return !eof && ahead < min;
}

export type Placement =
  | { kind: 'skip' }
  | { kind: 'start'; when: number; offset: number; gap: number };

export interface PlaceInput {
  ts: number;
  duration: number;
  anchor: Anchor;
  ctxNow: number;
  latency?: number;
  prev: { mediaEnd: number; whenEnd: number } | null;
}

export function placeChunk(i: PlaceInput): Placement {
  const { anchor: a, ctxNow } = i;
  const rate = a.rate;
  let when = whenFor(a, i.ts, i.latency ?? 0);
  let gap = 0;
  if (i.prev && Math.abs(i.ts - i.prev.mediaEnd) <= CONTIGUOUS_EPS_S) when = i.prev.whenEnd;
  else if (i.prev) gap = Math.max(0, when - i.prev.whenEnd);
  const span = i.duration / rate;
  if (when + span <= ctxNow) return { kind: 'skip' };
  if (when < ctxNow) return { kind: 'start', when: ctxNow, offset: (ctxNow - when) * rate, gap };
  return { kind: 'start', when, offset: 0, gap };
}
