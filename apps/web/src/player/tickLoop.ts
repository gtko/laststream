export const UI_TICK_MS = 250;
export const SLOW_TICK_MS = 1000;

export interface TickContext {
  open: boolean;
  hidden: boolean;
  paused: boolean;
  settled: boolean;
  kind: string;
  party: boolean;
}

export interface TickPlan {
  fast: boolean;
  slow: boolean;
  show: boolean;
}

export function tickPlan(c: TickContext): TickPlan {
  if (!c.open) return { fast: false, slow: false, show: false };
  const show = !c.hidden;
  if (!c.settled) return { fast: true, slow: true, show };
  return { fast: show && !c.paused, slow: c.party || (!c.paused && (show || c.kind !== 'html')), show };
}

interface TickTimers {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

export interface TickLoopOptions {
  plan: () => TickPlan;
  fast: () => void;
  slow: () => void;
  nudge?: () => void;
  wake?: () => void;
  timers?: TickTimers;
}

export interface TickLoop {
  sync(): void;
  stop(): void;
  nudge(): void;
  running(): { fast: boolean; slow: boolean };
}

const browserTimers: TickTimers = {
  set: (fn, ms) => setInterval(fn, ms),
  clear: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

export function createTickLoop(o: TickLoopOptions): TickLoop {
  const timers = o.timers ?? browserTimers;
  let fastId: unknown = null;
  let slowId: unknown = null;
  let slept = false;
  let syncing = false;
  let again = false;
  const pass = () => {
      const want = o.plan();
      if (!want.slow && slowId !== null) { timers.clear(slowId); slowId = null; slept = true; o.slow(); }
      if (!want.fast && fastId !== null) { timers.clear(fastId); fastId = null; o.fast(); }
      if (want.slow && slowId === null) {
        slowId = timers.set(o.slow, SLOW_TICK_MS);
        if (slept) { slept = false; o.wake?.(); }
        o.slow();
      }
      if (want.fast && fastId === null) {
        fastId = timers.set(o.fast, UI_TICK_MS);
        o.fast();
      }
  };
  return {
    sync() {
      if (syncing) { again = true; return; }
      syncing = true;
      try {
        do { again = false; pass(); } while (again);
      } finally { syncing = false; again = false; }
    },
    stop() {
      if (fastId !== null) timers.clear(fastId);
      if (slowId !== null) timers.clear(slowId);
      fastId = null;
      slowId = null;
      slept = false;
    },
    nudge() {
      if (fastId === null && o.plan().show) o.nudge?.();
    },
    running: () => ({ fast: fastId !== null, slow: slowId !== null }),
  };
}
