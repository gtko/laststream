import type { PlaybackState } from './party.js';
export declare const DRIFT_IGNORE_SEC = 0.3;
export declare const DRIFT_SEEK_SEC = 2;
export declare function expectedPosition(state: Pick<PlaybackState, 'playing' | 'pos' | 'at'> & {
    rev?: number;
}, now: number): number;
export declare function estimateOffset(t0: number, t1: number, serverTime: number): number;
