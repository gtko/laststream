/* Jellyfin et Emby comme sources (même API, héritée d'Emby) : connexion par nom d'utilisateur et mot de passe, lecture des
 * films et séries avec leurs identifiants (TMDB, IMDb, TVDB), épisodes lus à la demande. Le mot de passe n'est pas gardé :
 * seul le jeton d'accès renvoyé par le serveur reste sur l'appareil. */
import { mediaJson } from './http';
import { epKey, imdbId, isObj, lang2, n, pos, s, MediaServerError, type IndexedTitle, type MediaFile, type MediaServer, type MediaServerKind } from './types';
import { t } from '../i18n';

const PAGE = 500;
const MAX_TITLES = 50_000;
const DEVICE_KEY = 'laststream.mediaDeviceId';
const VERSION = '1.0';

function deviceId(): string {
  try {
    const v = globalThis.localStorage?.getItem(DEVICE_KEY);
    if (v) return v;
    const id = 'laststream-' + (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2));
    globalThis.localStorage?.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return 'laststream';
  }
}

/** Racine de l'API : Emby sert son API sous `/emby`, Jellyfin à la racine. */
export function apiBase(kind: MediaServerKind, url: string): string {
  const base = url.replace(/\/+$/, '');
  return kind === 'emby' ? base.replace(/\/emby$/i, '') + '/emby' : base;
}

/** En-têtes d'authentification : `Authorization` pour Jellyfin (10.11 refuse l'ancien en-tête), `X-Emby-Authorization` pour Emby. */
export function authHeaders(kind: MediaServerKind, token = ''): Record<string, string> {
  const value = 'MediaBrowser Client="Laststream", Device="Laststream", DeviceId="' + deviceId() + '", Version="' + VERSION + '"' + (token ? ', Token="' + token + '"' : '');
  return kind === 'emby'
    ? { 'X-Emby-Authorization': value, ...(token ? { 'X-Emby-Token': token } : {}) }
    : { Authorization: value };
}

export interface JellyfinLogin { url: string; token: string; userId: string; serverName: string }

/** Ouvre une session sur le serveur ; le mot de passe n'est envoyé qu'au serveur lui-même. */
export async function loginJellyfin(kind: 'jellyfin' | 'emby', url: string, username: string, password: string): Promise<JellyfinLogin> {
  const api = apiBase(kind, url);
  let info: unknown = null;
  try { info = await mediaJson(api + '/System/Info/Public', { timeoutMs: 8_000 }); } catch (err) {
    if (err instanceof MediaServerError && err.code === 'unsupported') throw err;
    throw new MediaServerError('network', t('Aucun serveur {kind} ne répond à cette adresse.', { kind: kind === 'emby' ? 'Emby' : 'Jellyfin' }));
  }
  const data = await mediaJson(api + '/Users/AuthenticateByName', {
    method: 'POST', headers: { ...authHeaders(kind), 'Content-Type': 'application/json' }, body: JSON.stringify({ Username: username, Pw: password }),
  }).catch((err) => {
    if (err instanceof MediaServerError && err.code === 'denied') throw new MediaServerError('denied', t('Nom d’utilisateur ou mot de passe refusé par le serveur.'));
    throw err;
  });
  const token = isObj(data) ? s(data.AccessToken) : '';
  const userId = isObj(data) && isObj(data.User) ? s(data.User.Id) : '';
  if (!token || !userId) throw new MediaServerError('other', t('Le serveur n’a pas ouvert de session.'));
  return { url: url.replace(/\/+$/, ''), token, userId, serverName: isObj(info) ? s(info.ServerName) : '' };
}

const items = (data: unknown): Record<string, unknown>[] => (isObj(data) && Array.isArray(data.Items) ? data.Items.filter(isObj) : []);

/** Fichiers d'un élément (`MediaSources[]`) ; un film en plusieurs versions donne plusieurs fichiers. */
function jellyfinFiles(item: Record<string, unknown>): MediaFile[] {
  const id = s(item.Id);
  const sources = Array.isArray(item.MediaSources) ? item.MediaSources.filter(isObj) : [];
  return sources.flatMap((src) => {
    if (s(src.Protocol) && s(src.Protocol) !== 'File') return [];
    const streams = Array.isArray(src.MediaStreams) ? src.MediaStreams.filter(isObj) : [];
    const video = streams.find((x) => s(x.Type) === 'Video');
    const audios = streams.filter((x) => s(x.Type) === 'Audio');
    const audio = audios.find((x) => x.IsDefault === true) ?? audios[0];
    const langs = [...new Set(audios.map((a) => lang2(a.Language)).filter(Boolean))];
    const range = s(video?.VideoRangeType || video?.VideoRange);
    const hdr = /dovi|dolby/i.test(range) ? ['DV'] : /hdr10\+|hdr10plus/i.test(range) ? ['HDR10+'] : /hdr|hlg/i.test(range) ? ['HDR10'] : [];
    const path = s(src.Path);
    const ticks = n(src.RunTimeTicks ?? item.RunTimeTicks);
    const file: MediaFile = {
      ref: id,
      sourceId: s(src.Id) || id,
      name: path.split(/[\\/]/).pop() || s(src.Name) || s(item.Name),
      ...(n(src.Size) ? { size: n(src.Size) } : {}),
      ...(n(video?.Height) ? { height: n(video?.Height) } : {}),
      ...(s(video?.Codec) ? { codec: s(video?.Codec) } : {}),
      ...(s(audio?.Codec) ? { audio: s(audio?.Codec) } : {}),
      ...(n(audio?.Channels) ? { channels: String(n(audio?.Channels)) } : {}),
      ...(langs.length ? { langs } : {}),
      ...(s(src.Container) ? { container: s(src.Container).replace(/,.*$/s, '').toLowerCase() } : {}),
      ...(ticks ? { durationSec: Math.round(ticks / 1e7) } : {}),
      ...(n(src.Bitrate) ? { bitrateKbps: Math.round((n(src.Bitrate) as number) / 1000) } : {}),
      ...(hdr.length ? { hdr } : {}),
    };
    return [file];
  });
}

/** Élément Jellyfin (Movie ou Series) → titre de l'index ; null sans identifiant ou sans fichier. */
export function jellyfinTitle(item: Record<string, unknown>): IndexedTitle | null {
  const type = s(item.Type) === 'Movie' ? 'movie' : s(item.Type) === 'Series' ? 'tv' : null;
  const key = s(item.Id);
  if (!type || !key) return null;
  const ids = isObj(item.ProviderIds) ? item.ProviderIds : {};
  const pick = (name: string): unknown => Object.entries(ids).find(([k]) => k.toLowerCase() === name)?.[1];
  const tmdb = pos(pick('tmdb'));
  const imdb = imdbId(pick('imdb'));
  const tvdb = pos(pick('tvdb'));
  if (!tmdb && !imdb && !tvdb) return null;
  const files = type === 'movie' ? jellyfinFiles(item) : undefined;
  if (type === 'movie' && !files?.length) return null;
  return {
    type, key, title: s(item.Name), ...(pos(item.ProductionYear) ? { year: pos(item.ProductionYear) } : {}),
    ...(tmdb ? { tmdb } : {}), ...(imdb ? { imdb } : {}), ...(tvdb ? { tvdb } : {}), ...(files ? { files } : {}),
  };
}

const FIELDS = 'ProviderIds,MediaSources,ProductionYear,Path';

export async function scanJellyfin(server: MediaServer, onProgress?: (count: number) => void): Promise<{ titles: IndexedTitle[]; skipped: number }> {
  const api = apiBase(server.kind, server.url);
  const h = authHeaders(server.kind, server.token);
  const titles: IndexedTitle[] = [];
  let skipped = 0;
  for (let start = 0; titles.length < MAX_TITLES; start += PAGE) {
    const q = new URLSearchParams({ Recursive: 'true', IncludeItemTypes: 'Movie,Series', Fields: FIELDS, StartIndex: String(start), Limit: String(PAGE), EnableImages: 'false', EnableUserData: 'false' });
    const data = await mediaJson(api + '/Users/' + encodeURIComponent(server.userId ?? '') + '/Items?' + q, { headers: h, timeoutMs: 60_000 });
    const page = items(data);
    for (const it of page) {
      const title = jellyfinTitle(it);
      if (title) titles.push(title); else skipped += 1;
    }
    onProgress?.(titles.length);
    const total = isObj(data) ? n(data.TotalRecordCount) : undefined;
    if (page.length < PAGE || (total !== undefined && start + PAGE >= total)) break;
  }
  return { titles, skipped };
}

export async function jellyfinEpisodes(server: MediaServer, seriesId: string): Promise<Record<string, MediaFile[]>> {
  const api = apiBase(server.kind, server.url);
  const q = new URLSearchParams({ UserId: server.userId ?? '', Fields: 'MediaSources,Path' });
  const data = await mediaJson(api + '/Shows/' + encodeURIComponent(seriesId) + '/Episodes?' + q, { headers: authHeaders(server.kind, server.token), timeoutMs: 30_000 });
  const out: Record<string, MediaFile[]> = {};
  for (const ep of items(data)) {
    const season = n(ep.ParentIndexNumber);
    const episode = n(ep.IndexNumber);
    if (season === undefined || episode === undefined) continue;
    const files = jellyfinFiles(ep);
    if (!files.length) continue;
    (out[epKey(season, episode)] ??= []).push(...files);
    // Fichier double (`S01E01-E02`) : aussi rangé sous le second épisode.
    const end = n(ep.IndexNumberEnd);
    if (end !== undefined && end > episode) for (let e = episode + 1; e <= end; e += 1) (out[epKey(season, e)] ??= []).push(...files);
  }
  return out;
}

/** Jellyfin 10.10+ : segments de l'élément (intro, générique, récap, aperçu) ; lève une erreur sur un serveur plus ancien ou Emby. */
export function jellyfinMediaSegments(server: MediaServer, itemId: string, signal?: AbortSignal): Promise<unknown> {
  return mediaJson(apiBase(server.kind, server.url) + '/MediaSegments/' + encodeURIComponent(itemId), { headers: authHeaders(server.kind, server.token), timeoutMs: 10_000, signal });
}

/** Élément avec ses chapitres (marqueurs Emby IntroStart / IntroEnd / CreditsStart, chapitres nommés du fichier). */
export function jellyfinItemChapters(server: MediaServer, itemId: string, signal?: AbortSignal): Promise<unknown> {
  const q = new URLSearchParams({ Fields: 'Chapters', EnableImages: 'false', EnableUserData: 'false' });
  return mediaJson(apiBase(server.kind, server.url) + '/Users/' + encodeURIComponent(server.userId ?? '') + '/Items/' + encodeURIComponent(itemId) + '?' + q, { headers: authHeaders(server.kind, server.token), timeoutMs: 10_000, signal });
}

/** Lecture du fichier d'origine (`static=true` : ni transcodage ni remux). */
export function jellyfinStreamUrl(server: MediaServer, file: MediaFile): string {
  const q = new URLSearchParams({ static: 'true', MediaSourceId: file.sourceId ?? file.ref, api_key: server.token, ApiKey: server.token });
  return apiBase(server.kind, server.url) + '/Videos/' + encodeURIComponent(file.ref) + '/stream' + (file.container ? '.' + file.container : '') + '?' + q;
}
