import { ByteSource } from '../thumbs/bytes';
import { directFetchRange, type FetchFn } from '../thumbs/direct';
import { readMkvChapters } from '../thumbs/mkvChapters';
import { embyChapterSegments, jellyfinSegments, mergeSegments, plexSegments, segmentsFromChapters } from './fileMarkers';
import type { SkipSegment } from './skip';

/* Chargement des repères propres au fichier lu (voir fileMarkers.ts), depuis l'appareil, quel que soit le moteur (mpv, libVLC,
 * lecteur web, TV LG) : le serveur de médias d'abord, puis les chapitres du MKV lus par plages. Toute erreur donne [] : les
 * boutons retombent sur les bases communautaires. */

export interface MarkerInput {
  /** Adresse réellement lue par le moteur (serveur de streaming local, relais, lien débridé, serveur de médias…). */
  url: string;
  /** Source au format des addons : `mediaServer` est présent pour un Plex / Jellyfin / Emby. */
  stream: { mediaServer?: { kind?: string; id?: string; item?: string } } | null;
  /** Durée connue (secondes), 0 sinon. */
  duration: number;
}

/** Les chapitres sont dans l'en-tête : 64 Ko suffisent presque toujours, et une seule requête de plus au besoin. */
const HEAD_BYTES = 64 * 1024;

const browserFetch: FetchFn = (url, init) => fetch(url, init);

/** Lecture de plages chez un hébergeur débridé (navigateur puis pont natif), fournie par l'appelant ; null ailleurs. */
export type DebridRange = (url: string) => FetchFn | null;

/** Le fichier peut-il être un Matroska lu par plages ? Les flux HLS / DASH et les adresses non http sont écartés. */
export function chapterCandidate(url: string): boolean {
  if (!/^https?:/i.test(url)) return false;
  try {
    const path = new URL(url, 'http://x').pathname.toLowerCase();
    return !/\.(m3u8|mpd|mp4|m4v|mov|ts|avi)$/.test(path);
  } catch { return false; }
}

async function chapterSegments(url: string, duration: number, debrid: DebridRange, signal?: AbortSignal): Promise<SkipSegment[]> {
  if (!chapterCandidate(url)) return [];
  // Hébergeur débridé : navigateur puis pont natif (CORS) ; ailleurs (relais local, serveur de médias) : le navigateur seul.
  const fetchFn: FetchFn = debrid(url) ?? browserFetch;
  const src = new ByteSource(directFetchRange(url, fetchFn), { headBytes: HEAD_BYTES });
  await src.open(signal);
  return segmentsFromChapters(await readMkvChapters(src, signal), duration);
}

async function serverSegments(stream: MarkerInput['stream'], duration: number, signal?: AbortSignal): Promise<SkipSegment[]> {
  const ref = stream?.mediaServer;
  if (!ref?.item || !ref.id || (ref.kind !== 'plex' && ref.kind !== 'jellyfin' && ref.kind !== 'emby')) return [];
  const { mediaServerMarkers } = await import('../mediaServers/streams');
  const raw = await mediaServerMarkers(ref, signal);
  if (!raw) return [];
  if (raw.kind === 'plex') return plexSegments(raw.item, duration);
  const found = jellyfinSegments(raw.segments);
  return found.length ? found : embyChapterSegments(raw.item, duration);
}

/** Repères du fichier : serveur de médias, complétés par les chapitres du MKV. */
export async function loadFileSegments(input: MarkerInput, debrid: DebridRange = () => null, signal?: AbortSignal): Promise<SkipSegment[]> {
  const [server, chapters] = await Promise.all([
    serverSegments(input.stream, input.duration, signal).catch(() => []),
    chapterSegments(input.url, input.duration, debrid, signal).catch(() => []),
  ]);
  return mergeSegments(server, chapters);
}
