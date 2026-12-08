/* Bibliothèque Kodi (LAST-1677), app ordinateur pour l'instant :
 *  - liste : JSON-RPC de Kodi (« Autoriser le contrôle à distance par HTTP »), films, séries et épisodes en trois appels, avec
 *    leurs identifiants TMDB/IMDb/TVDB : pas de recherche par nom ;
 *  - lecture : le fichier est servi par Kodi (`/vfs/<chemin>`), relayé par le serveur local de l'app avec l'en-tête
 *    d'authentification (comme WebDAV) : le mot de passe n'apparaît dans aucune adresse.
 * Kodi doit rester allumé pendant la lecture. */
import { mediaJson } from './http';
import { davRelay } from './webdav';
import { epKey, imdbId, isObj, lang2, MediaServerError, pos, s, type IndexedTitle, type MediaFile, type MediaServer } from './types';
import { VIDEO_EXT } from './parseName';
import { t } from '../i18n';

const basicAuth = (user: string, pass: string): string => 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(user + ':' + pass)));

type KodiServer = Pick<MediaServer, 'url' | 'userId' | 'token'>;

async function rpc(server: KodiServer, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const body = await mediaJson(server.url + '/jsonrpc', {
    method: 'POST',
    timeoutMs: 60_000,
    headers: { 'Content-Type': 'application/json', ...(server.userId || server.token ? { Authorization: basicAuth(server.userId ?? '', server.token) } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!isObj(body) || isObj(body.error) || !('result' in body)) throw new MediaServerError('other', t('Réponse illisible de Kodi.'));
  return body.result;
}

/** Vérifie l'adresse et les identifiants (un « ping ») ; lève `MediaServerError` sinon. */
export async function checkKodi(server: KodiServer): Promise<void> {
  if ((await rpc(server, 'JSONRPC.Ping')) !== 'pong') throw new MediaServerError('unsupported', t('Cette adresse ne répond pas comme Kodi.'));
}

const PROPS = ['file', 'streamdetails', 'runtime'];

/** Fichier Kodi → fichier de la médiathèque. Les listes `stack://` (film en plusieurs parties) et les extensions ne se relaient pas. */
/** Conteneur d'après l'extension du fichier (« film.MKV » → `mkv`). */
function containerOf(name: string): { container?: string } {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1];
  return ext ? { container: ext.toLowerCase() } : {};
}

function fileOf(raw: Record<string, unknown>): MediaFile | null {
  const file = s(raw.file);
  if (!file || /^(stack|plugin|upnp|http|https):\/\//i.test(file) || !VIDEO_EXT.test(file)) return null;
  const sd = isObj(raw.streamdetails) ? raw.streamdetails : {};
  const video = Array.isArray(sd.video) && isObj(sd.video[0]) ? sd.video[0] : {};
  const audio = Array.isArray(sd.audio) ? sd.audio.filter(isObj) : [];
  const langs = [...new Set(audio.map((a) => lang2(a.language)).filter(Boolean))];
  const hdr = s(video.hdrtype);
  const name = file.split(/[\\/]/).pop() ?? file;
  return {
    ref: file,
    name,
    ...(pos(video.height) ? { height: pos(video.height) } : {}),
    ...(s(video.codec) ? { codec: s(video.codec) } : {}),
    ...(audio[0] && s(audio[0].codec) ? { audio: s(audio[0].codec) } : {}),
    ...(audio[0] && pos(audio[0].channels) ? { channels: String(pos(audio[0].channels)) } : {}),
    ...(langs.length ? { langs } : {}),
    ...containerOf(name),
    ...(pos(raw.runtime) ? { durationSec: pos(raw.runtime) } : {}),
    ...(hdr ? { hdr: [hdr.toUpperCase()] } : {}),
  };
}

function idsOf(raw: Record<string, unknown>): Pick<IndexedTitle, 'tmdb' | 'imdb' | 'tvdb'> {
  const u = isObj(raw.uniqueid) ? raw.uniqueid : {};
  const tmdb = pos(u.tmdb);
  const tvdb = pos(u.tvdb);
  const imdb = imdbId(u.imdb) ?? imdbId(raw.imdbnumber);
  return { ...(tmdb ? { tmdb } : {}), ...(imdb ? { imdb } : {}), ...(tvdb ? { tvdb } : {}) };
}

const list = (result: unknown, key: string): Record<string, unknown>[] => (isObj(result) && Array.isArray(result[key]) ? result[key].filter(isObj) : []);

/** Films et séries de la bibliothèque Kodi, épisodes compris (rangés par « saison:épisode »). */
export async function scanKodi(server: KodiServer, onProgress?: (done: number) => void): Promise<{ titles: IndexedTitle[] }> {
  const titles: IndexedTitle[] = [];
  for (const m of list(await rpc(server, 'VideoLibrary.GetMovies', { properties: ['title', 'year', 'imdbnumber', 'uniqueid', ...PROPS] }), 'movies')) {
    const ids = idsOf(m);
    const file = fileOf(m);
    if (!file || (!ids.tmdb && !ids.imdb)) continue;
    titles.push({ type: 'movie', ...ids, title: s(m.title) || s(m.label), ...(pos(m.year) ? { year: pos(m.year) } : {}), key: s(m.movieid), files: [file] });
  }
  onProgress?.(titles.length);
  const shows = new Map<string, IndexedTitle>();
  for (const sh of list(await rpc(server, 'VideoLibrary.GetTVShows', { properties: ['title', 'year', 'imdbnumber', 'uniqueid'] }), 'tvshows')) {
    const ids = idsOf(sh);
    if (!ids.tmdb && !ids.imdb && !ids.tvdb) continue;
    shows.set(s(sh.tvshowid), { type: 'tv', ...ids, title: s(sh.title) || s(sh.label), ...(pos(sh.year) ? { year: pos(sh.year) } : {}), key: s(sh.tvshowid), episodes: {} });
  }
  if (shows.size) {
    for (const ep of list(await rpc(server, 'VideoLibrary.GetEpisodes', { properties: ['season', 'episode', 'tvshowid', ...PROPS] }), 'episodes')) {
      const show = shows.get(s(ep.tvshowid));
      const file = fileOf(ep);
      const season = typeof ep.season === 'number' && ep.season >= 0 ? ep.season : undefined;
      const episode = pos(ep.episode);
      if (show && file && season !== undefined && episode) (show.episodes![epKey(season, episode)] ??= []).push(file);
    }
  }
  for (const sh of shows.values()) if (Object.keys(sh.episodes ?? {}).length) titles.push(sh);
  onProgress?.(titles.length);
  return { titles };
}

/** Confie Kodi au serveur local de l'app : rend l'adresse de ce serveur, vide en cas d'échec. */
export function kodiRelay(server: MediaServer): Promise<string> {
  return davRelay({ ...server, url: server.url.replace(/\/+$/, '') + '/vfs/' }, true);
}

export function kodiStreamUrl(relay: string, server: MediaServer, file: MediaFile): string {
  return relay.replace(/\/+$/, '') + '/dav/' + encodeURIComponent(server.id) + '/' + encodeURIComponent(file.ref);
}
