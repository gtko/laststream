import { lowEndDevice } from './lowEnd';

export type BufferLevel = 'light' | 'standard' | 'large' | 'max';

const SMALL_MEMORY_GB = 4;

function defaultLevel(): BufferLevel {
  if (lowEndDevice()) return 'light';
  const mem = (globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory;
  return typeof mem === 'number' && mem > 0 && mem <= SMALL_MEMORY_GB ? 'standard' : 'large';
}

const STORAGE_KEY = 'laststream.bufferlevel';
const LEVELS: readonly BufferLevel[] = ['light', 'standard', 'large', 'max'];

const isBufferLevel = (v: unknown): v is BufferLevel => typeof v === 'string' && (LEVELS as readonly string[]).includes(v);

export function getBufferLevel(): BufferLevel {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return isBufferLevel(v) ? v : defaultLevel();
  } catch {
    return defaultLevel();
  }
}

export function setBufferLevel(level: BufferLevel): void {
  if (!isBufferLevel(level)) return;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, level);
  } catch {
  }
}

export interface HlsBuffer {
  maxBufferLength: number;
  maxMaxBufferLength: number;
  maxBufferSize: number;
  backBufferLength: number;
}

const HLS: Record<BufferLevel, HlsBuffer> = {
  light: { maxBufferLength: 20, maxMaxBufferLength: 60, maxBufferSize: 30e6, backBufferLength: 10 },
  standard: { maxBufferLength: 40, maxMaxBufferLength: 600, maxBufferSize: 60e6, backBufferLength: 30 },
  large: { maxBufferLength: 120, maxMaxBufferLength: 600, maxBufferSize: 200e6, backBufferLength: 30 },
  max: { maxBufferLength: 300, maxMaxBufferLength: 600, maxBufferSize: 400e6, backBufferLength: 60 },
};

export function hlsBuffer(level: BufferLevel): HlsBuffer {
  return { ...HLS[level] };
}

const MPV: Record<BufferLevel, Array<[string, string]>> = {
  light: [['cache', 'yes'], ['cache-secs', '3600'], ['demuxer-readahead-secs', '3600'], ['demuxer-max-bytes', '64MiB'], ['demuxer-max-back-bytes', '16MiB'], ['cache-pause-wait', '3']],
  standard: [['cache', 'yes'], ['cache-secs', '3600'], ['demuxer-readahead-secs', '3600'], ['demuxer-max-bytes', '150MiB'], ['demuxer-max-back-bytes', '50MiB'], ['cache-pause-wait', '2']],
  large: [['cache', 'yes'], ['cache-secs', '3600'], ['demuxer-readahead-secs', '3600'], ['demuxer-max-bytes', '512MiB'], ['demuxer-max-back-bytes', '64MiB'], ['cache-pause-wait', '5']],
  max: [['cache', 'yes'], ['cache-secs', '3600'], ['demuxer-readahead-secs', '3600'], ['demuxer-max-bytes', '1GiB'], ['demuxer-max-back-bytes', '128MiB'], ['cache-pause-wait', '10']],
};

export function mpvBufferProps(level: BufferLevel): Array<[string, string]> {
  return MPV[level].map(([k, v]) => [k, v]);
}

const VLC_CACHING_MS: Record<BufferLevel, number> = { light: 3000, standard: 3000, large: 8000, max: 30000 };

export function vlcNetworkCachingMs(level: BufferLevel): number {
  return VLC_CACHING_MS[level];
}
