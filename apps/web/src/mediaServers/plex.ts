/* Plex comme source : connexion par code PIN plex.tv (même autorisation que l'import d'historique), lecture des bibliothèques
 * Films et Séries avec leurs identifiants (TMDB, IMDb, TVDB), épisodes lus à la demande. Le jeton reste sur l'appareil. */
import { plexClientId, refOfPlexMeta } from '../data/migration/plex';
import { mediaJson } from './http';
import { epKey, isObj, n, pos, s, MediaServerError, type IndexedTitle, type MediaFile, type MediaServer } from './types';
import { t } from '../i18n';

const PAGE = 500;
const MAX_TITLES = 50_000;

const headers = (token: string): Record<string, string> => ({
  'X-Plex-Product': 'Laststream', 'X-Plex-Client-Identifier': plexClientId(), 'X-Plex-Token': token,
});

const container = (data: unknown): Record<string, unknown> => (isObj(data) && isObj(data.MediaContainer) ? data.MediaContainer : {});
const listOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** Première adresse du serveur qui répond (locale https, distante, relais), sinon erreur. */
export async function plexReachable(uris: readonly string[], token: string): Promise<string> {
  for (const uri of uris) {
    const base = uri.replace(/\/+$/, '');
    try {
      await mediaJson(base + '/identity', { headers: headers(token), timeoutMs: 6_000 });
      return base;
    } catch { /* adresse suivante */ }
  }
  throw new MediaServerError('network', t('Le serveur Plex ne répond à aucune de ses adresses depuis cet appareil.'));
}

const RES_HEIGHT: Record<string, number> = { '4k': 2160, '2160': 2160, '1080': 1080, '720': 720, '576': 576, '480': 480, sd: 480 };

/** Fichiers d'une fiche Plex (`Media[].Part[]`), avec ce que Plex sait de la qualité. */
function plexFiles(meta: Record<string, unknown>): MediaFile[] {
  const out: MediaFile[] = [];
  for (const media of listOf(meta.Media)) {
    const height = n(media.height) ?? RES_HEIGHT[s(media.videoResolution).toLowerCase()];
    for (const part of listOf(media.Part)) {
      const key = s(part.key);
      if (!key.startsWith('/library/parts/')) continue;
      const file = s(part.file);
      out.push({
        ref: key,
        ...(s(meta.ratingKey) ? { item: s(meta.ratingKey) } : {}),
        name: file.split(/[\\/]/).pop() || s(meta.title),
        ...(n(part.size) ? { size: n(part.size) } : {}),
        ...(height ? { height } : {}),
        ...(s(media.videoCodec) ? { codec: s(media.videoCodec) } : {}),
        ...(s(media.audioCodec) ? { audio: s(media.audioCodec) } : {}),
        ...(n(media.audioChannels) ? { channels: String(n(media.audioChannels)) } : {}),
        ...(s(part.container || media.container) ? { container: s(part.container || media.container).toLowerCase() } : {}),
        ...(n(part.duration ?? media.duration) ? { durationSec: Math.round((n(part.duration ?? media.duration) as number) / 1000) } : {}),
        ...(n(media.bitrate) ? { bitrateKbps: n(media.bitrate) } : {}),
      });
    }
  }
  return out;
}

/** Fiche Plex (film ou série) → titre de l'index ; null sans identifiant exploitable. */
export function plexTitle(meta: Record<string, unknown>, type: 'movie' | 'tv'): IndexedTitle | null {
  const ref = refOfPlexMeta(meta);
  const key = s(meta.ratingKey);
  if (!key || (!ref.tmdb && !ref.imdb && !ref.tvdb)) return null;
  const files = type === 'movie' ? plexFiles(meta) : undefined;
  if (type === 'movie' && !files?.length) return null;
  return {
    type, key, title: s(meta.title), ...(pos(meta.year) ? { year: pos(meta.year) } : {}),
    ...(ref.tmdb ? { tmdb: ref.tmdb } : {}), ...(ref.imdb ? { imdb: ref.imdb } : {}), ...(ref.tvdb ? { tvdb: ref.tvdb } : {}),
    ...(files ? { files } : {}),
  };
}

export interface PlexScan { titles: IndexedTitle[]; skipped: number }

/** Lit toutes les bibliothèques Films et Séries du serveur. `onProgress` : titres lus. */
export async function scanPlex(server: MediaServer, onProgress?: (count: number) => void): Promise<PlexScan> {
  const h = headers(server.token);
  const sections = listOf(container(await mediaJson(server.url + '/library/sections', { headers: h })).Directory)
    .filter((d) => s(d.type) === 'movie' || s(d.type) === 'show');
  const titles: IndexedTitle[] = [];
  let skipped = 0;
  for (const sec of sections) {
    const type = s(sec.type) === 'movie' ? 'movie' : 'tv';
    for (let start = 0; titles.length < MAX_TITLES; start += PAGE) {
      const q = new URLSearchParams({ includeGuids: '1', 'X-Plex-Container-Start': String(start), 'X-Plex-Container-Size': String(PAGE) });
      const page = listOf(container(await mediaJson(server.url + '/library/sections/' + encodeURIComponent(s(sec.key)) + '/all?' + q, { headers: h, timeoutMs: 60_000 })).Metadata);
      for (const m of page) {
        const title = plexTitle(m, type);
        if (title) titles.push(title); else skipped += 1;
      }
      onProgress?.(titles.length);
      if (page.length < PAGE) break;
    }
  }
  return { titles, skipped };
}

/** Épisodes d'une série Plex, par « saison:épisode ». */
export async function plexEpisodes(server: MediaServer, showKey: string): Promise<Record<string, MediaFile[]>> {
  const data = await mediaJson(server.url + '/library/metadata/' + encodeURIComponent(showKey) + '/allLeaves', { headers: headers(server.token), timeoutMs: 30_000 });
  const out: Record<string, MediaFile[]> = {};
  for (const ep of listOf(container(data).Metadata)) {
    const season = n(ep.parentIndex);
    const episode = n(ep.index);
    if (season === undefined || episode === undefined) continue;
    const files = plexFiles(ep);
    if (files.length) (out[epKey(season, episode)] ??= []).push(...files);
  }
  return out;
}

/** Fiche d'un film ou d'un épisode avec ses repères (intro, générique) et ses chapitres, pour les boutons « Passer ». */
export function plexMarkersMeta(server: MediaServer, item: string, signal?: AbortSignal): Promise<unknown> {
  return mediaJson(server.url + '/library/metadata/' + encodeURIComponent(item) + '?includeMarkers=1&includeChapters=1', { headers: headers(server.token), timeoutMs: 10_000, signal });
}

/** Adresse de lecture directe d'une partie (fichier d'origine, sans transcodage). */
export function plexStreamUrl(server: MediaServer, file: MediaFile): string {
  return server.url + file.ref + (file.ref.includes('?') ? '&' : '?') + 'download=0&X-Plex-Token=' + encodeURIComponent(server.token);
}
