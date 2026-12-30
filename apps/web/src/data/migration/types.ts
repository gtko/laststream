import { t as tr } from '../../i18n';
export type MigrationSource = 'stremio' | 'stremio-file' | 'nuvio' | 'simkl' | 'plex';

export type MigrationAction = 'library' | 'list' | 'watched' | 'progress';

export type MigrationList = 'favorites' | 'watchlist';

export interface EpisodeRef {
  season: number;
  episode: number;
}

export interface TitleRef {
  tmdb?: number;
  imdb?: string;
  tvdb?: number;
}

export interface MigrationItem {
  uid: string;
  action: MigrationAction;
  list?: MigrationList;
  type: 'movie' | 'tv';
  ref: TitleRef;
  title: string;
  year?: string;
  season?: number;
  episode?: number;
  positionSec?: number;
  durationSec?: number;
  at?: number;
  episodes?: EpisodeRef[];
  stremioWatched?: string;
  anime?: boolean;
  typeUnknown?: boolean;
  skipReason?: string;
}

export interface MigrationAddon {
  manifestUrl: string;
  name: string;
  official?: boolean;
}

export interface MigrationBundle {
  source: MigrationSource;
  items: MigrationItem[];
  addons: MigrationAddon[];
  notes: string[];
}

export type ItemStatus = 'ok' | 'skipped' | 'failed';

export interface ItemResult {
  uid: string;
  status: ItemStatus;
  action: MigrationAction;
  title: string;
  reason?: string;
}

export const ACTION_LABEL: Record<MigrationAction, string> = {
  library: tr('Bibliothèque'),
  list: tr('Listes'),
  watched: tr('Vus'),
  progress: tr('Progression'),
};

export const LIST_NAME: Record<MigrationList, string> = {
  favorites: tr('Favoris'),
  watchlist: tr('À voir'),
};

export const SOURCE_LABEL: Record<MigrationSource, string> = {
  stremio: 'Stremio',
  'stremio-file': tr('Stremio (fichier)'),
  nuvio: 'Nuvio',
  simkl: 'Simkl',
  plex: 'Plex',
};

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
export const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};
export const posInt = (v: unknown): number | undefined => {
  const n = num(v);
  return n !== undefined && Number.isSafeInteger(n) && n > 0 ? n : undefined;
};
export const imdbOf = (v: unknown): string | undefined => {
  const s = str(v);
  return /^tt\d{1,12}$/.test(s) ? s : undefined;
};
export function timeOf(v: unknown): number {
  const n = num(v);
  if (n !== undefined) return n > 1e12 ? n : n > 1e9 ? n * 1000 : 0;
  const t = Date.parse(str(v));
  return Number.isFinite(t) ? t : 0;
}
export const yearOf = (v: unknown): string | undefined => {
  const m = /\b(\d{4})\b/.exec(String(v ?? ''));
  return m ? m[1] : undefined;
};

export function refOfMediaId(id: string): TitleRef {
  const imdb = imdbOf(id.split(':')[0]);
  if (imdb) return { imdb };
  const m = /^(tmdb|tvdb):(\d+)/.exec(id);
  if (m) return m[1] === 'tmdb' ? { tmdb: Number(m[2]) } : { tvdb: Number(m[2]) };
  return {};
}

export const hasRef = (r: TitleRef): boolean => !!(r.tmdb || r.imdb || r.tvdb);

export function typeOf(t: unknown): 'movie' | 'tv' | null {
  const s = str(t).toLowerCase();
  if (s === 'movie' || s === 'movies' || s === 'film') return 'movie';
  if (s === 'series' || s === 'show' || s === 'shows' || s === 'anime' || s === 'episode') return 'tv';
  return null;
}
