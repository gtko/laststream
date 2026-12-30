import type { DecodeCap } from '../relay/protocol';
import type { OpenedMedia } from '../relay/player/demux';
import type { MediaInfo, RangeReader } from '../relay/player/types';
import { urlRangeSource } from '../relay/sources';
import type { FileCodecs, SourceLike } from './compat';

const VIDEO_KEYS = new Map<string, DecodeCap>([
  ['avc', 'h264'],
  ['hevc', 'hevc'],
  ['av1', 'av1'],
  ['vp9', 'vp9'],
]);

const AUDIO_KEYS = new Map<string, DecodeCap | 'truehd'>([
  ['aac', 'aac'],
  ['opus', 'opus'],
  ['flac', 'flac'],
  ['ac3', 'ac3'],
  ['eac3', 'eac3'],
  ['dts', 'dts'],
  ['truehd', 'truehd'],
]);

export function videoCodecKey(codec: string | null | undefined): DecodeCap | null {
  return codec ? (VIDEO_KEYS.get(codec) ?? null) : null;
}

export function audioCodecKey(codec: string | null | undefined): DecodeCap | 'truehd' | null {
  return codec ? (AUDIO_KEYS.get(codec) ?? null) : null;
}

export function fileCodecsFromMedia(info: Pick<MediaInfo, 'video' | 'audio'>): FileCodecs {
  return { video: videoCodecKey(info.video?.codec), audio: audioCodecKey(info.audio?.codec) };
}

export async function probeSource(reader: RangeReader): Promise<FileCodecs | null> {
  const { openMedia } = await import('../relay/player/demux');
  const media: OpenedMedia = await openMedia(reader);
  try {
    const codecs = fileCodecsFromMedia(media.info);
    return codecs.video || codecs.audio ? codecs : null;
  } finally {
    media.close();
  }
}

export function probeUrl(url: string): Promise<FileCodecs | null> {
  return probeSource(urlRangeSource({ url }));
}

const LS_PREFIX = 'laststream.codecs.';
const memory = new Map<string, FileCodecs>();

const VIDEO_CAP_KEYS = new Set<string>(VIDEO_KEYS.values());
const AUDIO_CAP_KEYS = new Set<string>(AUDIO_KEYS.values());

function isFileCodecs(v: unknown): v is FileCodecs {
  if (typeof v !== 'object' || v === null) return false;
  const { video, audio } = v as Record<string, unknown>;
  const okVideo = video === null || (typeof video === 'string' && VIDEO_CAP_KEYS.has(video));
  const okAudio = audio === null || (typeof audio === 'string' && AUDIO_CAP_KEYS.has(audio));
  return okVideo && okAudio;
}

export function getCodecs(key: string): FileCodecs | null {
  const hit = memory.get(key);
  if (hit) return hit;
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(LS_PREFIX + key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isFileCodecs(parsed)) return null;
    memory.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function putCodecs(key: string, codecs: FileCodecs): void {
  memory.set(key, codecs);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS_PREFIX + key, JSON.stringify(codecs));
  } catch {
  }
}

async function sha256Hex(text: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

export async function codecCacheKey(view: (Pick<SourceLike, 'filename' | 'stream'> & { sizeBytes?: number }) | null | undefined): Promise<string | null> {
  if (!view) return null;
  const stream = view.stream ?? null;
  const hash = (stream?.infoHash ?? '').trim().toLowerCase();
  if (hash) return 'h:' + hash.slice(0, 64) + ':' + (stream?.fileIdx ?? '');
  const name = (view.filename || stream?.behaviorHints?.filename || '').trim();
  if (!name) return null;
  const size = Math.round(view.sizeBytes || stream?.behaviorHints?.videoSize || 0);
  const digest = await sha256Hex(name + '\u0000' + size);
  return digest ? 'n:' + digest : null;
}
