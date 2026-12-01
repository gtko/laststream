import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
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

let rangeHttp: ReturnType<typeof createRangeFetch> | null = null;
const browserFetch: FetchFn = (url, init) => fetch(url, init);

/** Le fichier peut-il être un Matroska lu par plages ? Les flux HLS / DASH et les adresses non http sont écartés. */
export function chapterCandidate(url: string): boolean {
  if (!/^https?:/i.test(url)) return false;
  try {
    const path = new URL(url, 'http://x').pathname.toLowerCase();
    return !/\.(m3u8|mpd|mp4|m4v|mov|ts|avi)$/.test(path);
  } catch { return false; }
}

async function chapterSegments(url: string, duration: number, signal?: AbortSignal): Promise<SkipSegment[]> {
  if (!chapterCandidate(url)) return [];
  // Hébergeur débridé : navigateur puis pont natif (CORS) ; ailleurs (relais local, serveur de médias) : le navigateur seul.
  const fetchFn: FetchFn = parseDebridUrl(url) ? ((rangeHttp ??= createRangeFetch()) as unknown as FetchFn) : browserFetch;
  const src = new ByteSource(directFetchRange(url, fetchFn), { headBytes: HEAD_BYTES });
  await src.open(signal);
  return segmentsFromChapters(await readMkvChapters(src, signal), duration);
}

async function serverSegments(stream: MarkerInput['stream'], duration: number, signal?: AbortSignal): Promise<SkipSegment[]> {
  const ref = stream?.mediaServer;
  if (!ref?.item || !ref.id || (ref.kind !== 'plex' && ref.kind !== 'jellyfin' && ref.kind !== 'emby')) return [];
  const { getServers } = await import('../mediaServers/store');
  const server = getServers().find((s) => s.id === ref.id);
  if (!server) return [];
  if (server.kind === 'plex') {
    const { plexMarkersMeta } = await import('../mediaServers/plex');
    return plexSegments(await plexMarkersMeta(server, ref.item, signal), duration);
  }
  const jf = await import('../mediaServers/jellyfin');
  if (server.kind === 'jellyfin') {
    const found = jellyfinSegments(await jf.jellyfinMediaSegments(server, ref.item, signal).catch(() => null));
    if (found.length) return found;
  }
  return embyChapterSegments(await jf.jellyfinItemChapters(server, ref.item, signal), duration);
}

/** Repères du fichier : serveur de médias, complétés par les chapitres du MKV. */
export async function loadFileSegments(input: MarkerInput, signal?: AbortSignal): Promise<SkipSegment[]> {
  const [server, chapters] = await Promise.all([
    serverSegments(input.stream, input.duration, signal).catch(() => []),
    chapterSegments(input.url, input.duration, signal).catch(() => []),
  ]);
  return mergeSegments(server, chapters);
}
