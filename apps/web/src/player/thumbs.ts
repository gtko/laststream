const BUCKET_SECONDS = 10;
export const CACHE_FRAMES = 60;
export const IDLE_TEARDOWN_MS = 8000;
export const IDLE_TEARDOWN_HLS_MS = 45000;
export const MIN_SEEK_INTERVAL_MS = 150;
export const REST_MS = 90;
const MIN_BANDWIDTH_KBPS = 4000;

export const bucketOf = (t: number, size = BUCKET_SECONDS): number => Math.max(0, Math.floor(t / size));

export function bucketTime(bucket: number, duration: number, size = BUCKET_SECONDS): number {
  const mid = bucket * size + size / 2;
  return duration > 1 ? Math.min(mid, duration - 1) : mid;
}

export class FrameCache<T> {
  private readonly map = new Map<number, T>();

  constructor(private readonly capacity = CACHE_FRAMES) {}

  get size(): number { return this.map.size; }

  has(bucket: number): boolean { return this.map.has(bucket); }

  get(bucket: number): T | undefined {
    const v = this.map.get(bucket);
    if (v !== undefined) { this.map.delete(bucket); this.map.set(bucket, v); }
    return v;
  }

  set(bucket: number, value: T): void {
    this.map.delete(bucket);
    this.map.set(bucket, value);
    while (this.map.size > this.capacity) {
      const oldest = this.map.keys().next().value as number;
      this.map.delete(oldest);
    }
  }

  nearest(bucket: number): { bucket: number; value: T } | null {
    let best: number | null = null;
    for (const k of this.map.keys()) if (best === null || Math.abs(k - bucket) < Math.abs(best - bucket)) best = k;
    return best === null ? null : { bucket: best, value: this.map.get(best) as T };
  }

  clear(): void { this.map.clear(); }
}

export interface SeekState {
  now: number;
  bucket: number;
  lastMoveAt: number;
  lastSeekAt: number;
  pendingBucket: number | null;
  cached: boolean;
}

export function shouldSeek(s: SeekState): boolean {
  if (s.cached || s.pendingBucket === s.bucket) return false;
  if (s.now - s.lastMoveAt < REST_MS) return false;
  return s.now - s.lastSeekAt >= MIN_SEEK_INTERVAL_MS;
}

export interface ThumbContext {
  enabled: boolean;
  hasSource: boolean;
  duration: number;
  bandwidthKbps: number | null;
  torrentBuffering: boolean;
}

export function thumbsAllowed(c: ThumbContext): boolean {
  if (!c.enabled || !c.hasSource || !(c.duration > 30)) return false;
  if (c.bandwidthKbps !== null && c.bandwidthKbps < MIN_BANDWIDTH_KBPS) return false;
  return !c.torrentBuffering;
}

export function clampTooltip(center: number, barWidth: number, tipWidth: number): number {
  const half = tipWidth / 2;
  return Math.min(Math.max(center, half), Math.max(half, barWidth - half));
}

const THUMB_W = 240;
const THUMB_H = 135;
const THUMB_MAX_H = 180;

export function thumbSize(videoWidth: number, videoHeight: number): { w: number; h: number } {
  if (!(videoWidth > 0) || !(videoHeight > 0)) return { w: THUMB_W, h: THUMB_H };
  const h = Math.round((THUMB_W * videoHeight) / videoWidth);
  if (h <= THUMB_MAX_H) return { w: THUMB_W, h: Math.max(1, h) };
  return { w: Math.max(1, Math.round((THUMB_MAX_H * videoWidth) / videoHeight)), h: THUMB_MAX_H };
}

export const THUMB_HLS_WIDTH = 320;
export const MAX_THUMB_FAILURES = 3;

export type ThumbSource = { mode: 'direct' } | { mode: 'hls'; forceTranscoding: boolean; maxWidth: number } | { mode: 'addon' } | { mode: 'range' } | { mode: 'none' };

export interface ThumbSourceInput {
  engine: string | null | undefined;
  hasMedia: boolean;
  serverUp: boolean;
  forceHls?: boolean;
  addon?: boolean;
  range?: boolean;
}

export function thumbSource(i: ThumbSourceInput): ThumbSource {
  if (!i.hasMedia) return { mode: 'none' };
  if (i.range) return { mode: 'range' };
  if (i.engine === 'direct') return { mode: 'direct' };
  if (i.engine === 'hls') return i.serverUp ? { mode: 'hls', forceTranscoding: !!i.forceHls, maxWidth: THUMB_HLS_WIDTH } : { mode: 'none' };
  if (i.engine === 'mpv') return i.addon ? { mode: 'addon' } : { mode: 'none' };
  return { mode: 'none' };
}
