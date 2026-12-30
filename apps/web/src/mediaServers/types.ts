export type MediaServerKind = 'plex' | 'jellyfin' | 'emby' | 'folder' | 'webdav' | 'debrid' | 'kodi' | 'ftp';

export interface MediaServer {
  id: string;
  kind: MediaServerKind;
  name: string;
  url: string;
  token: string;
  userId?: string;
  uris?: string[];
  dav?: 'webdav' | 'nextcloud' | 'pcloud';
  debrid?: 'realdebrid' | 'alldebrid' | 'torbox';
  path?: string;
  overrides?: Record<string, string>;
  enabled: boolean;
  addedAt: number;
  afterAddons?: boolean;
}

export interface MediaFile {
  ref: string;
  sourceId?: string;
  item?: string;
  name: string;
  size?: number;
  height?: number;
  codec?: string;
  audio?: string;
  channels?: string;
  langs?: string[];
  container?: string;
  durationSec?: number;
  bitrateKbps?: number;
  hdr?: string[];
}

export interface IndexedTitle {
  type: 'movie' | 'tv';
  tmdb?: number;
  imdb?: string;
  tvdb?: number;
  title: string;
  year?: number;
  key: string;
  files?: MediaFile[];
  episodes?: Record<string, MediaFile[]>;
}

export interface UnmatchedFile {
  ref: string;
  name: string;
  guess: string;
}

export interface ServerIndex {
  serverId: string;
  at: number;
  titles: IndexedTitle[];
  unmatched?: UnmatchedFile[];
}

export class MediaServerError extends Error {
  constructor(public code: 'network' | 'denied' | 'invalid' | 'unsupported' | 'other', message: string) {
    super(message);
    this.name = 'MediaServerError';
  }
}

export const KIND_LABEL: Record<MediaServerKind, string> = { plex: 'Plex', jellyfin: 'Jellyfin', emby: 'Emby', folder: 'Dossier', webdav: 'WebDAV', debrid: 'Débrideur', kodi: 'Kodi', ftp: 'FTP' };

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const s = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
export const n = (v: unknown): number | undefined => {
  const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
};
export const pos = (v: unknown): number | undefined => {
  const x = n(v);
  return x !== undefined && x > 0 && Number.isInteger(x) ? x : undefined;
};
export const imdbId = (v: unknown): string | undefined => {
  const m = /(tt\d{5,10})/.exec(s(v));
  return m ? m[1] : undefined;
};

export const epKey = (season: number, episode: number): string => season + ':' + episode;

export function lang2(code: unknown): string {
  const c = s(code).trim().toLowerCase();
  if (!c) return '';
  const map: Record<string, string> = {
    fre: 'fr', fra: 'fr', french: 'fr', français: 'fr', eng: 'en', english: 'en', spa: 'es', spanish: 'es', ger: 'de', deu: 'de', german: 'de',
    ita: 'it', italian: 'it', jpn: 'ja', japanese: 'ja', kor: 'ko', korean: 'ko', por: 'pt', portuguese: 'pt', dut: 'nl', nld: 'nl', rus: 'ru',
    chi: 'zh', zho: 'zh', ara: 'ar', pol: 'pl', tur: 'tr', swe: 'sv', dan: 'da', nor: 'no', fin: 'fi', hin: 'hi',
  };
  if (map[c]) return map[c];
  return /^[a-z]{2}$/.test(c) ? c : '';
}
