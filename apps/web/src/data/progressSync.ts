import { isServerMode, refreshRemote } from './auth';
import { onOwnSync, type OwnProgress, type OwnSyncEvent } from './ownSync';
import { getState as socialState } from './socialStore';
import { userStore, type UserStore } from './userStore';

export const REMOTE_PROGRESS_EVENT = 'ls:remote-progress';
export const FOREGROUND_GAP_MS = 3_000;
export const FALLBACK_POLL_MS = 20_000;

export function applyOwnSync(ev: OwnSyncEvent, store: Pick<UserStore, 'applyRemoteProgress' | 'hideRemoteContinue'> = userStore): boolean {
  if (ev.t === 'continue_hidden') return store.hideRemoteContinue?.((ev.type === 'series' ? 'tv:' : 'movie:') + ev.tmdbId) ?? false;
  const changed = store.applyRemoteProgress?.(ev.item) ?? false;
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<OwnProgress>(REMOTE_PROGRESS_EVENT, { detail: ev.item }));
  return changed;
}

export interface ProgressSyncDeps {
  now: () => number;
  visible: () => boolean;
  liveOpen: () => boolean;
  serverMode: () => boolean;
  pull: () => Promise<void>;
  every: (fn: () => void, ms: number) => void;
}

const browserDeps = (): ProgressSyncDeps => ({
  now: Date.now,
  visible: () => !document.hidden,
  liveOpen: () => socialState().live === 'open',
  serverMode: isServerMode,
  pull: refreshRemote,
  every: (fn, ms) => { setInterval(fn, ms); },
});

export function createPuller(d: ProgressSyncDeps): { foreground: () => void; tick: () => void } {
  let last = -Infinity;
  const pull = (): void => {
    if (!d.serverMode() || !d.visible() || d.now() - last < FOREGROUND_GAP_MS) return;
    last = d.now();
    d.pull().catch(() => undefined);
  };
  return { foreground: pull, tick: () => { if (!d.liveOpen()) pull(); } };
}

let started = false;

export function startProgressSync(d: ProgressSyncDeps = browserDeps()): void {
  if (started) return;
  started = true;
  onOwnSync((ev) => { applyOwnSync(ev); });
  const p = createPuller(d);
  document.addEventListener('resume', p.foreground);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) p.foreground(); });
  window.addEventListener('focus', p.foreground);
  d.every(p.tick, FALLBACK_POLL_MS);
}
