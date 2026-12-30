import { userStore, type ProgressEntry } from '../data/userStore';

const STORAGE_KEY = 'laststream.externalWatch';
const EXTERNAL_WATCHED_RATIO = 0.8;
const CREDITS_TAIL_SEC = 120;
const MIN_ELAPSED_SEC = 60;

export interface ExternalWatch {
  entry: Omit<ProgressEntry, 'updatedAt' | 'position' | 'duration'>;
  duration: number;
  startedAt: number;
  offset: number;
  left: boolean;
}

export interface ExternalEstimate { position: number; duration: number; watched: boolean }

export function estimateExternal(w: ExternalWatch, now: number): ExternalEstimate | null {
  if (!w.left || !(w.duration > 0)) return null;
  const elapsed = (now - w.startedAt) / 1000;
  if (!(elapsed >= MIN_ELAPSED_SEC)) return null;
  const position = Math.min(w.duration, Math.max(0, w.offset) + elapsed);
  const watched = position >= w.duration * EXTERNAL_WATCHED_RATIO || w.duration - position <= CREDITS_TAIL_SEC;
  return { position, duration: w.duration, watched };
}

export function externalDuration(runtimeMin: number | null | undefined, sourceSec: number | null | undefined): number {
  if (typeof runtimeMin === 'number' && runtimeMin > 0) return runtimeMin * 60;
  if (typeof sourceSec === 'number' && Number.isFinite(sourceSec) && sourceSec > 0) return sourceSec;
  return 0;
}

function load(): ExternalWatch | null {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const w = JSON.parse(raw) as ExternalWatch;
    return w && w.entry && typeof w.entry.key === 'string' && typeof w.startedAt === 'number' ? w : null;
  } catch { return null; }
}

function save(w: ExternalWatch | null): void {
  try {
    if (w) globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(w));
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {}
}

export function beginExternalWatch(entry: ExternalWatch['entry'], duration: number, offset = 0, now = Date.now()): void {
  save({ entry, duration, startedAt: now, offset, left: false });
}

export function noteExternalLeft(now = Date.now()): void {
  const w = load();
  if (w && !w.left) save({ ...w, left: true, startedAt: now });
}

export function dropPendingExternalWatch(): void {
  const w = load();
  if (w && !w.left) save(null);
}

export function dropExternalWatch(): void {
  save(null);
}

export function settleExternalWatch(now = Date.now()): (ExternalEstimate & { watch: ExternalWatch }) | null {
  const w = load();
  if (!w || !w.left) return null;
  save(null);
  const est = estimateExternal(w, now);
  if (!est) return null;
  const { entry } = w;
  userStore.setProgress({ ...entry, position: est.watched ? est.duration : est.position, duration: est.duration });
  if (est.watched) {
    const refs = entry.type === 'tv' && entry.season != null && entry.episode != null ? [{ season: entry.season, episode: entry.episode }] : null;
    Promise.resolve(userStore.setWatched(entry.key, refs, true))
      .then(() => { if (userStore.inLater(entry.key)) void import('../data/watchLater').then((m) => m.leaveIfWatchedSoon(entry.key)); })
      .catch(() => undefined);
  }
  return { ...est, watch: w };
}
