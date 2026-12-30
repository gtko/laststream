import type { PlaybackState } from './party.js';

export const DRIFT_IGNORE_SEC = 0.3;
export const DRIFT_SEEK_SEC = 2;

export function expectedPosition(state: Pick<PlaybackState, 'playing' | 'pos' | 'at'> & { rev?: number }, now: number): number {
  if (!state.playing) return state.pos;
  return Math.max(0, state.pos + Math.max(0, now - state.at) / 1000);
}

export function estimateOffset(t0: number, t1: number, serverTime: number): number {
  return serverTime - (t0 + t1) / 2;
}
