import { canDecode, decodeKeyframe, type CodecEnv } from './decode';
import { openVideoIndex } from './index';
import { directFetchRange, RangeAuthError, type FetchFn } from './direct';
import { MemoryThumbStore, thumbKey, type ThumbStore } from './store';
import type { ByteSource, ByteSourceOptions } from './bytes';
import type { VideoIndex } from './types';

const LOCAL_SLICE_SECONDS = 30;
const LOCAL_MAX_PARALLEL = 2;
export const IDLE_TIMEOUT_MS = 2000;
export const IDLE_FALLBACK_MS = 100;
export const BUFFER_RECHECK_MS = 1000;

export type ScheduleFn = (run: () => void) => () => void;

interface IdleHost {
  requestIdleCallback?: (run: () => void, options: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
}

export const idleSchedule: ScheduleFn = (run) => {
  const host = globalThis as unknown as IdleHost;
  if (typeof host.requestIdleCallback === 'function') {
    const id = host.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return () => host.cancelIdleCallback?.(id);
  }
  const timer = setTimeout(run, IDLE_FALLBACK_MS);
  return () => clearTimeout(timer);
};

const abortError = (): DOMException => new DOMException('aborted', 'AbortError');

interface TurnOptions {
  isBuffering: () => boolean;
  schedule: ScheduleFn;
  recheckMs: number;
}

function waitTurn(signal: AbortSignal, o: TurnOptions): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelIdle: (() => void) | undefined;
    let settled = false;

    const clear = (): void => {
      signal.removeEventListener('abort', onAbort);
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      if (cancelIdle !== undefined) { cancelIdle(); cancelIdle = undefined; }
    };
    const settle = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clear();
      if (ok) resolve();
      else reject(abortError());
    };
    const onAbort = (): void => settle(false);
    const check = (): void => {
      timer = undefined;
      if (settled) return;
      if (o.isBuffering()) { timer = setTimeout(check, o.recheckMs); return; }
      const cancel = o.schedule(() => {
        cancelIdle = undefined;
        if (settled) return;
        if (o.isBuffering()) { timer = setTimeout(check, o.recheckMs); return; }
        settle(true);
      });
      if (settled) cancel();
      else cancelIdle = cancel;
    };

    signal.addEventListener('abort', onAbort, { once: true });
    check();
  });
}

interface LocalSource {
  url: string;
}

export interface LocalFeedOptions {
  resolve(signal: AbortSignal): Promise<LocalSource | null>;
  sourceId: string;
  fetchFn: FetchFn;
  store?: ThumbStore;
  env?: CodecEnv;
  sliceSeconds?: number;
  source?: ByteSourceOptions;
  schedule?: ScheduleFn;
  isBuffering?: () => boolean;
}

export interface LocalFeed {
  register(signal: AbortSignal): Promise<string | null>;
  imageUrl(key: string, index: number): string;
  fetchFn(url: string, init: { signal: AbortSignal }): Promise<Pick<Response, 'status' | 'blob' | 'json'>>;
  maxParallel: number;
  stats(): { requests: number; bytes: number; thumbs: number };
}

const reply = (status: number, body?: Blob | Record<string, unknown>): Pick<Response, 'status' | 'blob' | 'json'> => ({
  status,
  blob: () => Promise.resolve(body instanceof Blob ? body : new Blob()),
  json: () => Promise.resolve(body instanceof Blob || body === undefined ? {} : body),
});

export function makeLocalFeed(o: LocalFeedOptions): LocalFeed {
  const slice = o.sliceSeconds ?? LOCAL_SLICE_SECONDS;
  const store = o.store ?? new MemoryThumbStore();
  let opened: { index: VideoIndex; source: ByteSource } | null = null;
  let thumbs = 0;
  let spent = { requests: 0, bytes: 0 };

  const open = async (signal: AbortSignal): Promise<boolean> => {
    if (opened !== null) spent = { requests: spent.requests + opened.source.requests, bytes: spent.bytes + opened.source.bytes };
    opened = null;
    const s = await o.resolve(signal);
    if (s === null) return false;
    const fetchRange = directFetchRange(s.url, o.fetchFn);
    const r = await openVideoIndex(fetchRange, o.source ?? {}, signal);
    if (r === null || !(await canDecode(r.index.info, o.env))) return false;
    opened = r;
    return true;
  };

  return {
    maxParallel: LOCAL_MAX_PARALLEL,
    register: async (signal) => {
      try {
        return (await open(signal)) ? 'local' : null;
      } catch {
        return null;
      }
    },
    imageUrl: (_key, index) => `local:${index}`,
    stats: () => ({
      requests: spent.requests + (opened?.source.requests ?? 0),
      bytes: spent.bytes + (opened?.source.bytes ?? 0),
      thumbs,
    }),
    fetchFn: async (url, { signal }) => {
      const index = Number(url.slice(url.lastIndexOf(':') + 1));
      if (!Number.isInteger(index) || index < 0) return reply(404, { error: 'not_found' });
      const key = thumbKey(o.sourceId, index);
      const cached = await store.get(key).catch(() => undefined);
      if (cached !== undefined) return reply(200, cached);
      if (opened === null) return reply(404, { error: 'unknown_source' });
      try {
        await waitTurn(signal, { isBuffering: o.isBuffering ?? (() => false), schedule: o.schedule ?? idleSchedule, recheckMs: BUFFER_RECHECK_MS });
      } catch {
        return reply(499);
      }
      if (opened === null) return reply(404, { error: 'unknown_source' });
      const { index: video } = opened;
      try {
        const duration = video.info.duration;
        if (duration > 0 && index * slice > duration) return reply(404, { error: 'not_found' });
        const ref = await video.keyframeAt(Math.min(index * slice, Math.max(0, duration - 1)), signal);
        if (ref === null) return reply(404, { error: 'not_found' });
        const sample = await video.readSample(ref, signal);
        if (sample === null) return reply(500);
        const blob = await decodeKeyframe(sample, video.info, { signal }, o.env);
        if (blob === null) return reply(signal.aborted ? 499 : 500);
        thumbs += 1;
        await store.set(key, blob).catch(() => undefined);
        return reply(200, blob);
      } catch (e) {
        if (e instanceof RangeAuthError) { opened = null; return reply(404, { error: 'unknown_source' }); }
        throw e;
      }
    },
  };
}
