import { DRIFT_IGNORE_SEC, DRIFT_SEEK_SEC, estimateOffset, expectedPosition } from '@laststream/protocol/sync';

export type DriftAction = { kind: 'none' } | { kind: 'rate'; rate: number } | { kind: 'seek'; to: number };

export function driftAction(localPos: number, expected: number, playing: boolean): DriftAction {
  const diff = localPos - expected;
  const abs = Math.abs(diff);
  if (abs < DRIFT_IGNORE_SEC) return { kind: 'none' };
  if (!playing || abs >= DRIFT_SEEK_SEC) return { kind: 'seek', to: expected };
  return { kind: 'rate', rate: diff > 0 ? 0.95 : 1.05 };
}

export { estimateOffset, expectedPosition };
