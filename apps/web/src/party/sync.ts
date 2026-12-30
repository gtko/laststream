import { DRIFT_IGNORE_SEC, DRIFT_SEEK_SEC, estimateOffset } from '@laststream/protocol/sync';

export type { PlaybackState } from '@laststream/protocol/party';
export { estimateOffset, expectedPosition } from '@laststream/protocol/sync';

const CLOCK_SAMPLE_MAX_AGE_MS = 120_000;

export class ClockEstimator {
  offset = 0;
  rtt = Infinity;
  samples = 0;
  private at = 0;
  add(t0: number, t1: number, serverTime: number): void {
    const rtt = Math.max(0, t1 - t0);
    this.samples += 1;
    const stale = t1 - this.at > CLOCK_SAMPLE_MAX_AGE_MS || t1 < this.at;
    if (rtt <= this.rtt || stale) {
      this.rtt = rtt;
      this.at = t1;
      this.offset = estimateOffset(t0, t1, serverTime);
    }
  }
}

export type DriftAction = { kind: 'none' } | { kind: 'rate'; rate: number } | { kind: 'seek'; to: number };

const DRIFT_SETTLE_SEC = 0.15;
const RATE_SLOW = 0.95;
const RATE_FAST = 1.05;

export interface DriftOptions {
  canRate?: boolean;
  correcting?: boolean;
}

export function driftAction(localPos: number, expected: number, playing: boolean, opts: DriftOptions = {}): DriftAction {
  const diff = localPos - expected;
  const abs = Math.abs(diff);
  const canRate = opts.canRate !== false;
  const ignore = opts.correcting && canRate ? DRIFT_SETTLE_SEC : DRIFT_IGNORE_SEC;
  if (abs < ignore) return { kind: 'none' };
  if (!playing || abs >= DRIFT_SEEK_SEC) return { kind: 'seek', to: expected };
  if (!canRate) return abs >= 1 ? { kind: 'seek', to: expected } : { kind: 'none' };
  return { kind: 'rate', rate: diff > 0 ? RATE_SLOW : RATE_FAST };
}
