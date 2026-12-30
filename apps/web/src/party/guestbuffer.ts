import { PARTY_RESUME_AHEAD_SEC } from './protocol';


export const BUFFER_UNDERRUN_SEC = 2;
export const BUFFER_REPORT_MS = 2000;
const END_TOLERANCE_SEC = 0.25;

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const nonNegative = (n: unknown): number => (finite(n) ? Math.max(0, n) : 0);

export interface BufferUpdate {
  ahead: number;
  playing: boolean;
  seeking: boolean;
  remaining?: number;
  resumeAhead?: number;
}

export interface BufferReporterDeps {
  send(ready: boolean, ahead: number): void;
  now(): number;
}

export interface BufferReporter {
  update(next: BufferUpdate): void;
  reset(): void;
  stop(): void;
}

export function readyThreshold(next: Pick<BufferUpdate, 'remaining' | 'resumeAhead'>): number {
  const base = finite(next.resumeAhead) ? Math.max(0, next.resumeAhead) : PARTY_RESUME_AHEAD_SEC;
  return finite(next.remaining) ? Math.min(base, Math.max(0, next.remaining)) : base;
}

function coversEnd(next: Pick<BufferUpdate, 'ahead' | 'remaining'>): boolean {
  return finite(next.remaining) && nonNegative(next.ahead) + END_TOLERANCE_SEC >= next.remaining;
}

export function isUnderrun(next: Pick<BufferUpdate, 'ahead' | 'playing' | 'remaining'>): boolean {
  if (!next.playing || coversEnd(next)) return false;
  return nonNegative(next.ahead) < BUFFER_UNDERRUN_SEC;
}

function reachesThreshold(next: BufferUpdate): boolean {
  return coversEnd(next) || nonNegative(next.ahead) >= readyThreshold(next);
}

export function createBufferReporter(deps: BufferReporterDeps): BufferReporter {
  let waiting = true;
  let stopped = false;
  let lastAhead = 0;
  let lastSentAt = 0;

  const send = (ready: boolean, ahead: number): void => {
    lastSentAt = deps.now();
    deps.send(ready, ahead);
  };
  const wait = (ahead: number): void => {
    waiting = true;
    send(false, ahead);
  };

  wait(0);

  return {
    update(next) {
      if (stopped) return;
      const ahead = nonNegative(next.ahead);
      lastAhead = ahead;
      const state: BufferUpdate = { ...next, ahead };
      if (!waiting) {
        if (next.seeking || isUnderrun(state)) wait(ahead);
        return;
      }
      if (!next.seeking && reachesThreshold(state)) {
        waiting = false;
        send(true, ahead);
        return;
      }
      if (deps.now() - lastSentAt >= BUFFER_REPORT_MS) send(false, ahead);
    },
    reset() {
      if (stopped) return;
      lastAhead = 0;
      wait(0);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (waiting) send(true, lastAhead);
    },
  };
}
