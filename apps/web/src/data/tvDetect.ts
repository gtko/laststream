/* TV en direct : ce que l'on peut trouver tout seul (Réglages > Sources > TV et chaînes).
 *
 *  - Les box et tuners du réseau local qui publient une playlist M3U ouverte : Freebox, tuner TNT HDHomeRun
 *    (`/lineup.m3u`, documenté par SiliconDust), Fritz!Box câble (`/dvb/m3u/tvhd.m3u`, la liste « HD » de son interface).
 *    Lus par l'app (pont `native-box-playlist` ou CapacitorHttp), jamais par le serveur ; un navigateur ne peut pas les joindre.
 *  - Ce que l'utilisateur colle dans le champ IPTV : un lien M3U ou un compte Xtream Codes (get.php / player_api.php),
 *    dont on déduit la playlist complète et le guide des programmes (xmltv.php).
 *  - Le guide annoncé par la playlist elle-même (`#EXTM3U x-tvg-url="…"` ou `url-tvg="…"`). */
import { type BoxChannel, BoxError, type BoxTransport, channelsFromText, FREEBOX_LIST_ID, FREEBOX_PLAYLIST_URL, fetchBytes, isHttpUrl } from './tvBox';

export type BoxModel = 'freebox' | 'hdhomerun' | 'fritzbox';

export interface BoxCandidate {
  id: BoxModel;
  /** Identifiant de la playlist une fois ajoutée. */
  listId: string;
  url: string;
}

export const BOX_CANDIDATES: readonly BoxCandidate[] = [
  { id: 'freebox', listId: FREEBOX_LIST_ID, url: FREEBOX_PLAYLIST_URL },
  { id: 'hdhomerun', listId: 'hdhr', url: 'http://hdhomerun.local/lineup.m3u' },
  { id: 'fritzbox', listId: 'fritz', url: 'http://fritz.box/dvb/m3u/tvhd.m3u' },
];

export interface BoxFound {
  id: BoxModel;
  /** Chaînes lues, vide si rien n'a répondu. */
  channels: BoxChannel[];
  /** Pourquoi rien : `web` (navigateur), `none` (rien sur le réseau). */
  missing?: 'web' | 'none';
}

type ReadPlaylist = (c: BoxCandidate) => Promise<BoxChannel[]>;

/** Interroge chaque box connue en parallèle ; une box absente n'empêche pas les autres de répondre. */
export async function detectBoxes(read: ReadPlaylist, candidates: readonly BoxCandidate[] = BOX_CANDIDATES): Promise<BoxFound[]> {
  return Promise.all(candidates.map(async (c): Promise<BoxFound> => {
    try {
      return { id: c.id, channels: await read(c) };
    } catch (err) {
      return { id: c.id, channels: [], missing: err instanceof BoxError && err.code === 'web_unavailable' ? 'web' : 'none' };
    }
  }));
}

export interface IptvInput {
  kind: 'm3u' | 'xtream' | 'invalid';
  /** Adresse de la playlist à lire. */
  url: string;
  /** Guide des programmes déduit (Xtream), sinon vide. */
  guideUrl: string;
}

/** Comprend ce que l'utilisateur a collé : lien M3U, ou compte Xtream Codes (get.php ou player_api.php). */
export function readIptvInput(raw: string): IptvInput {
  const text = String(raw || '').trim();
  if (!isHttpUrl(text)) return { kind: 'invalid', url: '', guideUrl: '' };
  const u = new URL(text);
  const user = u.searchParams.get('username');
  const pass = u.searchParams.get('password');
  const api = /\/(get|player_api)\.php$/i.test(u.pathname);
  if (!api || !user || !pass) return { kind: 'm3u', url: text, guideUrl: '' };
  const root = u.origin + u.pathname.replace(/\/(get|player_api)\.php$/i, '');
  const q = 'username=' + encodeURIComponent(user) + '&password=' + encodeURIComponent(pass);
  const type = u.pathname.toLowerCase().endsWith('/get.php') ? u.searchParams.get('type') : null;
  return {
    kind: 'xtream',
    url: root + '/get.php?' + q + '&type=' + encodeURIComponent(type || 'm3u_plus') + '&output=' + encodeURIComponent(u.searchParams.get('output') || 'ts'),
    guideUrl: root + '/xmltv.php?' + q,
  };
}

/** Guide annoncé dans l'en-tête de la playlist (`x-tvg-url` ou `url-tvg`), premier lien http(s), sinon vide. */
export function guideFromHeader(text: string): string {
  const head = String(text || '').replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  const m = /(?:x-tvg-url|url-tvg)\s*=\s*"([^"]+)"/i.exec(head);
  const first = (m?.[1] ?? '').split(',')[0]?.trim() ?? '';
  return isHttpUrl(first) ? first : '';
}

export interface IptvRead {
  channels: BoxChannel[];
  /** Guide : celui du compte Xtream, sinon celui de l'en-tête de la playlist. */
  guideUrl: string;
}

/** Lit une playlist IPTV (lien ou compte Xtream) et retrouve son guide des programmes. */
export async function readIptv(input: IptvInput, list: string, tr?: BoxTransport): Promise<IptvRead> {
  if (input.kind === 'invalid') throw new BoxError('invalid_url');
  const text = new TextDecoder().decode(await fetchBytes(input.url, tr));
  const channels = channelsFromText(text, { list });
  return { channels, guideUrl: input.guideUrl || guideFromHeader(text) };
}
