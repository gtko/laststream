import { ByteSource } from '../thumbs/bytes';
import { directFetchRange, type FetchFn } from '../thumbs/direct';
import { readMkvChapters } from '../thumbs/mkvChapters';
import { embyChapters, embyChapterSegments, jellyfinSegments, mergeSegments, plexChapters, plexSegments, segmentsFromChapters, type NamedChapter } from './fileMarkers';
import type { SkipSegment } from './skip';
import { httpFetch } from '../data/network';

export interface MarkerInput {
  url: string;
  stream: { mediaServer?: { kind?: string; id?: string; item?: string } } | null;
  duration: number;
}

const HEAD_BYTES = 64 * 1024;

const browserFetch: FetchFn = (url, init) => httpFetch(url, init);

export type DebridRange = (url: string) => FetchFn | null;

export function chapterCandidate(url: string): boolean {
  if (!/^https?:/i.test(url)) return false;
  try {
    const path = new URL(url, 'http://x').pathname.toLowerCase();
    return !/\.(m3u8|mpd|mp4|m4v|mov|ts|avi)$/.test(path);
  } catch { return false; }
}

export interface FileMarkers { segments: SkipSegment[]; named: NamedChapter[] }

const NONE: FileMarkers = { segments: [], named: [] };

async function mkvMarkers(url: string, duration: number, debrid: DebridRange, signal?: AbortSignal): Promise<FileMarkers> {
  if (!chapterCandidate(url)) return NONE;
  const fetchFn: FetchFn = debrid(url) ?? browserFetch;
  const src = new ByteSource(directFetchRange(url, fetchFn), { headBytes: HEAD_BYTES });
  await src.open(signal);
  const named = await readMkvChapters(src, signal);
  return { segments: segmentsFromChapters(named, duration), named };
}

async function serverMarkers(stream: MarkerInput['stream'], duration: number, signal?: AbortSignal): Promise<FileMarkers> {
  const ref = stream?.mediaServer;
  if (!ref?.item || !ref.id || (ref.kind !== 'plex' && ref.kind !== 'jellyfin' && ref.kind !== 'emby')) return NONE;
  const { mediaServerMarkers } = await import('../mediaServers/streams');
  const raw = await mediaServerMarkers(ref, signal);
  if (!raw) return NONE;
  if (raw.kind === 'plex') return { segments: plexSegments(raw.item, duration), named: plexChapters(raw.item) };
  const found = jellyfinSegments(raw.segments);
  return { segments: found.length ? found : embyChapterSegments(raw.item, duration), named: embyChapters(raw.item) };
}

export async function loadFileMarkers(input: MarkerInput, debrid: DebridRange = () => null, signal?: AbortSignal): Promise<FileMarkers> {
  const [server, mkv] = await Promise.all([
    serverMarkers(input.stream, input.duration, signal).catch(() => NONE),
    mkvMarkers(input.url, input.duration, debrid, signal).catch(() => NONE),
  ]);
  return { segments: mergeSegments(server.segments, mkv.segments), named: server.named.length ? server.named : mkv.named };
}
