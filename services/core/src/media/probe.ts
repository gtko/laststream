import { platform, type OutboundDispatcher } from '../platform/index.js';
import { CrossHostRedirectError, type FetchFn, fetchBytes } from '../sources/http.js';
import { type MkvProbe, isEbml, parseMkv } from './ebml.js';
import { type Mp4Info, isMp4Head, parseMoov, scanTopLevelBoxes } from './mp4.js';
import {
  type AudioTrack,
  type SubtitleTrack,
  buildAudioTrack,
  detectAtmos,
  mkvCodecName,
  mp4CodecName,
  normalizeLanguageTag,
} from './tracks.js';

export interface ProbeOptions {
  fetch?: FetchFn;
  rangeBytes?: number;
  tailBytes?: number;
  timeoutMs?: number;
  onCrossHostRedirect?: (host: string) => void;
}

export interface MediaProbe {
  container: 'mkv' | 'mp4';
  audio: AudioTrack[];
  subtitles: SubtitleTrack[];
  durationSec?: number;
}

const DEFAULT_RANGE_BYTES = 3_000_000;
const DEFAULT_TAIL_BYTES = 2_000_000;
const DEFAULT_TIMEOUT_MS = 4000;

let agent: OutboundDispatcher | undefined;

function probeDispatcher(): OutboundDispatcher | undefined {
  agent ??= platform().http.pinnedDispatcher();
  return agent;
}

async function readRange(
  fetchFn: FetchFn,
  url: string,
  start: number,
  length: number,
  timeoutMs: number,
): Promise<Buffer> {
  const headers = { Range: `bytes=${start}-${start + length - 1}`, 'Accept-Encoding': 'identity' };
  const result = await fetchBytes(fetchFn, url, { headers }, timeoutMs, {
    maxBytes: length,
    dispatcher: probeDispatcher(),
    sameHostOnly: true,
  });
  const offsetHonored = result.status === 206 || (result.status === 200 && start === 0);
  if (!offsetHonored) throw new Error('plage non servie');
  return Buffer.from(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength);
}

function fromMkv(probe: MkvProbe): MediaProbe | null {
  if (probe.tracks.length === 0) return null;
  const audio: AudioTrack[] = [];
  const subtitles: SubtitleTrack[] = [];
  for (const track of probe.tracks) {
    if (track.type === 'audio') {
      const codec = mkvCodecName(track.codecId, track.name);
      audio.push(
        buildAudioTrack({
          language: track.languageIetf ?? track.language,
          codec,
          channels: track.channels,
          name: track.name,
          atmos: detectAtmos(codec, track.name),
        }),
      );
    } else if (track.type === 'subtitle') {
      const lang = normalizeLanguageTag(track.languageIetf ?? track.language);
      subtitles.push(track.name ? { lang, name: track.name } : { lang });
    }
  }
  return withDuration({ container: 'mkv', audio, subtitles }, probe.durationSec);
}

function fromMp4(info: Mp4Info): MediaProbe | null {
  if (info.tracks.length === 0) return null;
  const audio: AudioTrack[] = [];
  const subtitles: SubtitleTrack[] = [];
  for (const track of info.tracks) {
    if (track.handler === 'soun') {
      audio.push(buildAudioTrack({ language: track.language, codec: mp4CodecName(track.codec), channels: track.channels }));
    } else if (track.handler === 'subt' || track.handler === 'text' || track.handler === 'sbtl') {
      subtitles.push({ lang: normalizeLanguageTag(track.language) });
    }
  }
  return withDuration({ container: 'mp4', audio, subtitles }, info.durationSec);
}

function withDuration(probe: Omit<MediaProbe, 'durationSec'>, durationSec: number | undefined): MediaProbe {
  return durationSec === undefined ? probe : { ...probe, durationSec };
}

async function readMp4Info(
  read: (start: number, length: number) => Promise<Buffer>,
  head: Buffer,
  tailBytes: number,
): Promise<Mp4Info | undefined> {
  const scan = scanTopLevelBoxes(head);
  if (scan.moov !== undefined) {
    if (scan.moov.complete) return parseMoov(head.subarray(scan.moov.offset));
    const length = scan.moov.size > 0 ? Math.min(scan.moov.size, tailBytes) : tailBytes;
    return parseMoov(await read(scan.moov.offset, length));
  }
  if (scan.nextOffset === undefined) return undefined;
  const tail = await read(scan.nextOffset, tailBytes);
  const tailScan = scanTopLevelBoxes(tail, scan.nextOffset);
  if (tailScan.moov === undefined) return undefined;
  return parseMoov(tail.subarray(tailScan.moov.offset - scan.nextOffset));
}

export async function probeMedia(url: string, options: ProbeOptions = {}): Promise<MediaProbe | null> {
  const fetchFn = options.fetch ?? fetch;
  const rangeBytes = options.rangeBytes ?? DEFAULT_RANGE_BYTES;
  const tailBytes = options.tailBytes ?? DEFAULT_TAIL_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    const head = await readRange(fetchFn, url, 0, rangeBytes, timeoutMs);
    if (isEbml(head)) return fromMkv(parseMkv(head));
    if (!isMp4Head(head)) return null;
    const read = (start: number, length: number): Promise<Buffer> =>
      readRange(fetchFn, url, start, length, timeoutMs);
    const info = await readMp4Info(read, head, tailBytes);
    return info === undefined ? null : fromMp4(info);
  } catch (error) {
    if (error instanceof CrossHostRedirectError) notifyCrossHost(options, url);
    return null;
  }
}

function notifyCrossHost(options: ProbeOptions, url: string): void {
  try {
    options.onCrossHostRedirect?.(new URL(url).hostname);
  } catch {
  }
}
