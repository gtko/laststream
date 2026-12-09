/* Sources d'un titre sur les serveurs de l'utilisateur : fiche cherchée dans l'index de chaque serveur actif (TMDB, IMDb, TVDB),
 * épisodes lus à la demande (Plex, Jellyfin, Emby), puis chaque fichier devient une source comme celles des addons, en tête de
 * liste (fichier à soi, sans débrideur). Ne lève jamais : un serveur en panne n'empêche pas les autres sources. */
import type { Lang, Resolution, Stream } from '../data/stream';
import { normalizeDeviceStream } from '../sources/deviceFetch';
import { folderBase, folderStreamUrl } from './folder';
import { mixedContentBlocked } from './http';
import { jellyfinEpisodes, jellyfinItemChapters, jellyfinMediaSegments, jellyfinStreamUrl } from './jellyfin';
import { plexEpisodes, plexMarkersMeta, plexStreamUrl } from './plex';
import { findTitle, getServers } from './store';
import { refreshStale } from './sync';
import { davRelay, davStreamUrl } from './webdav';
import { debridLabel, debridLink } from './debridLibrary';
import { kodiRelay, kodiStreamUrl } from './kodi';
import { ftpRelay, ftpStreamUrl } from './ftp';
import { epKey, KIND_LABEL, type IndexedTitle, type MediaFile, type MediaServer } from './types';

export interface MediaRequest {
  type: 'movie' | 'tv';
  /** Identifiant TMDB. */
  id: string;
  season?: number | null;
  episode?: number | null;
}

/** Au-dessus de tout score d'addon : les fichiers de l'utilisateur passent en tête, dans l'ordre de ses serveurs. */
const OWN_SCORE = 5_000;
/** Serveur rangé sous une extension : sous tout score d'addon, ses fichiers restent proposés en dernier. */
const AFTER_SCORE = -5_000;
const EPISODES_MS = 10 * 60_000;
const LOOKUP_TIMEOUT_MS = 8_000;
const MAX_DEBRID_FILES = 4;

let staleChecked = false;
const episodeCache = new Map<string, { at: number; work: Promise<Record<string, MediaFile[]>> }>();

export function clearEpisodeCache(): void { episodeCache.clear(); }

function episodesOf(server: MediaServer, title: IndexedTitle, now = Date.now()): Promise<Record<string, MediaFile[]>> {
  if (title.episodes) return Promise.resolve(title.episodes);
  const key = server.id + ':' + title.key;
  const hit = episodeCache.get(key);
  if (hit && now - hit.at < EPISODES_MS) return hit.work;
  const work = server.kind === 'plex' ? plexEpisodes(server, title.key) : server.kind === 'folder' || server.kind === 'webdav' || server.kind === 'debrid' || server.kind === 'kodi' || server.kind === 'ftp' ? Promise.resolve({}) : jellyfinEpisodes(server, title.key);
  episodeCache.set(key, { at: now, work });
  work.catch(() => episodeCache.delete(key));
  return work;
}

const resOf = (h: number | undefined): Resolution => (!h ? 'unknown' : h >= 1800 ? '2160p' : h >= 1300 ? '1440p' : h >= 900 ? '1080p' : h >= 650 ? '720p' : h >= 400 ? '480p' : 'SD');
const CODEC: Record<string, string> = { hevc: 'HEVC', h265: 'HEVC', x265: 'HEVC', h264: 'AVC', avc: 'AVC', x264: 'AVC', av1: 'AV1', vp9: 'VP9', mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2' };
const AUDIO: Record<string, string> = { aac: 'AAC', ac3: 'AC3', eac3: 'EAC3', dca: 'DTS', dts: 'DTS', truehd: 'TrueHD', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis' };
const KNOWN: readonly string[] = ['fr', 'en', 'es', 'de', 'it'];

function originName(server: MediaServer): string {
  const kind = server.kind === 'webdav' && server.dav === 'nextcloud' ? 'Nextcloud' : server.kind === 'webdav' && server.dav === 'pcloud' ? 'pCloud'
    : server.kind === 'debrid' ? debridLabel(server.debrid) : KIND_LABEL[server.kind];
  return server.kind === 'folder' || server.name.toLowerCase().includes(kind.toLowerCase()) ? server.name : kind + ' · ' + server.name;
}

/** Fichier d'un serveur → source au format des addons (`laststream` complété avec ce que le serveur sait du fichier). */
export function fileToStream(server: MediaServer, file: MediaFile, url: string, rank: number): Stream | null {
  const name = originName(server);
  const quality = file.height ? resOf(file.height) : '';
  const base = normalizeDeviceStream({ name, title: [file.name, quality].filter(Boolean).join('\n'), url, behaviorHints: { filename: file.name, ...(file.size ? { videoSize: file.size } : {}) } }, name);
  if (!base) return null;
  const info = { ...(base.laststream as Record<string, unknown>) };
  if (file.height) { info.resolution = resOf(file.height); info.height = file.height; }
  const codec = CODEC[(file.codec ?? '').toLowerCase()];
  if (codec) info.codec = codec;
  if (file.hdr?.length) info.hdr = file.hdr;
  const audio = AUDIO[(file.audio ?? '').toLowerCase()];
  if (audio) info.audio = [audio];
  if (file.channels) info.channels = Number(file.channels) >= 8 ? '7.1' : Number(file.channels) >= 6 ? '5.1' : Number(file.channels) === 2 ? '2.0' : file.channels;
  if (file.langs?.length) {
    const langs = file.langs.filter((l) => KNOWN.includes(l)) as Lang[];
    const all: Lang[] = file.langs.length > 1 ? [...langs, 'multi'] : langs.length ? langs : ['original'];
    info.languages = [...new Set(all)];
    info.verifiedLanguages = true;
  }
  if (file.size) info.sizeBytes = file.size;
  if (file.bitrateKbps) { info.estBitrateKbps = file.bitrateKbps; info.bitrateMbps = Math.round(file.bitrateKbps / 100) / 10; }
  info.score = (server.afterAddons ? AFTER_SCORE : OWN_SCORE) - rank * 10 + (Number(info.height) || 0) / 10;
  info.origins = [{ kind: 'addon', name }];
  info.provider = server.kind === 'debrid' ? debridLabel(server.debrid) : KIND_LABEL[server.kind];
  // Fiche du serveur (Plex : ratingKey ; Jellyfin / Emby : identifiant de l'élément) : repères d'intro et de générique.
  const item = server.kind === 'plex' ? file.item : server.kind === 'jellyfin' || server.kind === 'emby' ? file.ref : undefined;
  const stream: Stream = { ...base, laststream: info, mediaServer: { kind: server.kind, id: server.id, ...(item ? { item } : {}) } };
  delete stream.viaDevice;
  // Conteneur que le navigateur ne lit pas (MKV, AVI) : signalé comme pour les addons.
  if (file.container && !/^(mp4|m4v|mov|webm)$/i.test(file.container)) stream.behaviorHints = { ...stream.behaviorHints, notWebReady: true };
  return stream;
}

function urlOf(server: MediaServer, file: MediaFile, folderUrl: string): string {
  if (server.kind === 'plex') return plexStreamUrl(server, file);
  if (server.kind === 'folder') return folderUrl ? folderStreamUrl(folderUrl, server, file) : '';
  if (server.kind === 'webdav') return folderUrl ? davStreamUrl(folderUrl, server, file) : '';
  if (server.kind === 'kodi') return folderUrl ? kodiStreamUrl(folderUrl, server, file) : '';
  if (server.kind === 'ftp') return folderUrl ? ftpStreamUrl(folderUrl, server, file) : '';
  return jellyfinStreamUrl(server, file);
}

async function forServer(server: MediaServer, rank: number, req: MediaRequest, imdb: string | undefined): Promise<Stream[]> {
  const tmdbId = Number(req.id);
  const title = await findTitle(server.id, { type: req.type, ...(Number.isInteger(tmdbId) && tmdbId > 0 ? { tmdb: tmdbId } : {}), ...(imdb ? { imdb } : {}) });
  if (!title) return [];
  let files: MediaFile[] = [];
  if (req.type === 'movie') files = title.files ?? [];
  else if (req.season != null && req.episode != null) files = (await episodesOf(server, title))[epKey(req.season, req.episode)] ?? [];
  if (!files.length) return [];
  if (server.kind === 'debrid') {
    // Lien débloqué à la demande : quelques fichiers au plus (versions d'un film, ou d'un épisode).
    const urls = await Promise.all(files.slice(0, MAX_DEBRID_FILES).map((f) => debridLink(server, f)));
    return files.slice(0, MAX_DEBRID_FILES).flatMap((f, i) => {
      const st = urls[i] ? fileToStream(server, f, urls[i], rank) : null;
      return st ? [st] : [];
    });
  }
  const folderUrl = server.kind === 'folder' ? await folderBase() : server.kind === 'webdav' ? await davRelay(server) : server.kind === 'kodi' ? await kodiRelay(server) : server.kind === 'ftp' ? await ftpRelay(server) : '';
  return files.flatMap((f) => {
    const url = urlOf(server, f, folderUrl);
    if (!url || mixedContentBlocked(url)) return [];
    const st = fileToStream(server, f, url, rank);
    return st ? [st] : [];
  });
}

/** Sources du titre sur tous les serveurs actifs de l'appareil, dans l'ordre des serveurs. */
export async function mediaServerStreams(req: MediaRequest, imdb?: string): Promise<Stream[]> {
  // Première recherche de la session : index de plus de 12 h relus en arrière-plan (la recherche en cours garde l'ancien).
  if (!staleChecked) { staleChecked = true; setTimeout(() => { void refreshStale(); }, 5_000); }
  const servers = getServers().filter((x) => x.enabled);
  if (!servers.length) return [];
  const timeout = <T>(p: Promise<T>, fallback: T): Promise<T> => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), LOOKUP_TIMEOUT_MS))]);
  const lists = await Promise.all(servers.map((sv, i) => timeout(forServer(sv, i, req, imdb).catch(() => []), [] as Stream[])));
  return lists.flat();
}

/**
 * Réponses brutes du serveur de médias pour les repères d'intro et de générique d'un fichier (lues par player/fileMarkers.ts).
 * Rangé ici pour partager le module chargé à la demande des sources de serveurs. null : pas de serveur connu.
 */
export async function mediaServerMarkers(ref: { kind?: string; id?: string; item?: string }, signal?: AbortSignal): Promise<{ kind: 'plex' | 'jellyfin' | 'emby'; segments?: unknown; item?: unknown } | null> {
  const server = ref.item && ref.id ? getServers().find((x) => x.id === ref.id) : undefined;
  if (!server || !ref.item) return null;
  if (server.kind === 'plex') return { kind: 'plex', item: await plexMarkersMeta(server, ref.item, signal) };
  if (server.kind !== 'jellyfin' && server.kind !== 'emby') return null;
  const segments = server.kind === 'jellyfin' ? await jellyfinMediaSegments(server, ref.item, signal).catch(() => null) : null;
  return { kind: server.kind, segments, item: await jellyfinItemChapters(server, ref.item, signal).catch(() => null) };
}
