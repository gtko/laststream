export type SyncService = 'trakt' | 'simkl';

export interface SyncOptions {
  history: boolean;
  watchlist: boolean;
  scrobble: boolean;
  playback: boolean;
}

export const DEFAULT_SYNC_OPTIONS: SyncOptions = { history: true, watchlist: true, scrobble: true, playback: true };

export interface SyncTokens {
  access: string;
  refresh?: string;
  expiresAt: number;
}

export interface SyncState {
  localList?: string[];
  remoteList?: string[];
  remoteActivity?: string;
  localPrint?: string;
}

export interface SyncLinkRecord {
  profileId: string;
  service: SyncService;
  sealed: string;
  username: string | null;
  options: SyncOptions;
  state: SyncState;
  lastSyncAt: string | null;
  lastError: string | null;
  connectedAt: string;
  updatedAt: string;
}

export interface SyncLinkView {
  service: SyncService;
  connected: true;
  username: string | null;
  options: SyncOptions;
  lastSyncAt: string | null;
  lastError: string | null;
  connectedAt: string;
}

export function viewOf(link: SyncLinkRecord): SyncLinkView {
  return {
    service: link.service,
    connected: true,
    username: link.username,
    options: link.options,
    lastSyncAt: link.lastSyncAt,
    lastError: link.lastError,
    connectedAt: link.connectedAt,
  };
}

export function parseOptions(raw: unknown): SyncOptions {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const flag = (k: keyof SyncOptions): boolean => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_SYNC_OPTIONS[k]);
  return { history: flag('history'), watchlist: flag('watchlist'), scrobble: flag('scrobble'), playback: flag('playback') };
}

export function parseState(raw: unknown): SyncState {
  if (typeof raw !== 'object' || raw === null) return {};
  const o = raw as Record<string, unknown>;
  const list = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
  const out: SyncState = {};
  const localList = list(o.localList);
  const remoteList = list(o.remoteList);
  if (localList) out.localList = localList;
  if (remoteList) out.remoteList = remoteList;
  if (typeof o.remoteActivity === 'string') out.remoteActivity = o.remoteActivity;
  if (typeof o.localPrint === 'string') out.localPrint = o.localPrint;
  return out;
}
