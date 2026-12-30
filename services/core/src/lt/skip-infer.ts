import { median } from '../user/skip-segments.js';

const AGREE_SECONDS = 5;
const MIN_AGREEING = 2;

export interface Span {
  episode: number;
  a: number;
  b: number;
}

interface Consensus {
  a: number;
  b: number;
  support: number;
}

export function consensus(spans: readonly Span[]): Consensus | undefined {
  let best: Consensus | undefined;
  for (const anchor of spans) {
    const length = anchor.b - anchor.a;
    const group = spans.filter(
      (other) => Math.abs(other.a - anchor.a) <= AGREE_SECONDS && Math.abs(other.b - other.a - length) <= AGREE_SECONDS,
    );
    if (group.length < MIN_AGREEING) continue;
    const candidate: Consensus = {
      a: median(group.map((span) => span.a)),
      b: median(group.map((span) => span.b)),
      support: group.length,
    };
    if (
      best === undefined ||
      candidate.support > best.support ||
      (candidate.support === best.support && candidate.a < best.a)
    ) {
      best = candidate;
    }
  }
  return best;
}

export function inferIntro(spans: readonly Span[]): { start: number; end: number } | undefined {
  const found = consensus(spans);
  return found === undefined ? undefined : { start: found.a, end: found.b };
}

export function inferCredits(spans: readonly Span[], duration: number): { start: number; end: number } | undefined {
  const found = consensus(spans);
  if (found === undefined) return undefined;
  const start = duration - found.a;
  const end = duration - found.b;
  if (start < 0 || end > duration || start >= end) return undefined;
  return { start, end };
}
