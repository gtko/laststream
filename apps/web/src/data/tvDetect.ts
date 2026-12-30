import { type BoxChannel, BoxError, type BoxTransport, channelsFromText, FREEBOX_LIST_ID, FREEBOX_PLAYLIST_URL, fetchBytes, isHttpUrl } from './tvBox';

export type BoxModel = 'freebox' | 'hdhomerun' | 'fritzbox';

export interface BoxCandidate {
  id: BoxModel;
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
  channels: BoxChannel[];
  missing?: 'web' | 'none';
}

type ReadPlaylist = (c: BoxCandidate) => Promise<BoxChannel[]>;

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
  url: string;
  guideUrl: string;
}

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

export function guideFromHeader(text: string): string {
  const head = String(text || '').replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  const m = /(?:x-tvg-url|url-tvg)\s*=\s*"([^"]+)"/i.exec(head);
  const first = (m?.[1] ?? '').split(',')[0]?.trim() ?? '';
  return isHttpUrl(first) ? first : '';
}

export interface IptvRead {
  channels: BoxChannel[];
  guideUrl: string;
}

export async function readIptv(input: IptvInput, list: string, tr?: BoxTransport): Promise<IptvRead> {
  if (input.kind === 'invalid') throw new BoxError('invalid_url');
  const text = new TextDecoder().decode(await fetchBytes(input.url, tr));
  const channels = channelsFromText(text, { list });
  return { channels, guideUrl: input.guideUrl || guideFromHeader(text) };
}
