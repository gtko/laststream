import type { RoomState } from './types';

export const DRIFT_SEEK_THRESHOLD_S = 0.5;

const FRAME_EPSILON_S = 0.005;

export function expectedPosition(room: RoomState, nowMs: number, duration = 0): number {
  const elapsed = room.playing ? Math.max(0, nowMs - room.at) / 1000 : 0;
  const max = duration > 0 ? duration : Infinity;
  return Math.min(Math.max(0, room.position + elapsed), max);
}

export function needsResync(localPos: number, targetPos: number, threshold = DRIFT_SEEK_THRESHOLD_S): boolean {
  return Math.abs(localPos - targetPos) > threshold;
}

export function mediaClock(anchorMedia: number, anchorClock: number, clockNow: number, playing: boolean): number {
  return playing ? anchorMedia + (clockNow - anchorClock) : anchorMedia;
}

export function pickFrame(timestamps: readonly number[], now: number): number {
  let idx = -1;
  for (let i = 0; i < timestamps.length; i++) {
    if ((timestamps[i] ?? Infinity) <= now + FRAME_EPSILON_S) idx = i;
    else break;
  }
  return idx;
}

export interface FeedLimits {
  maxQueue: number;
  maxDecodeQueue: number;
  maxAheadSec: number;
}

export interface FeedState {
  queued: number;
  decodeQueue: number;
  aheadSec: number;
}

export function canFeed(state: FeedState, limits: FeedLimits): boolean {
  return state.queued < limits.maxQueue && state.decodeQueue < limits.maxDecodeQueue && state.aheadSec < limits.maxAheadSec;
}

export function audioSchedule(
  mediaTs: number,
  anchorMedia: number,
  anchorClock: number,
  clockNow: number,
): { when: number; offset: number } {
  const when = anchorClock + (mediaTs - anchorMedia);
  if (when < clockNow) return { when: clockNow, offset: clockNow - when };
  return { when, offset: 0 };
}
