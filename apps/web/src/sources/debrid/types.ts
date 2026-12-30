import { t } from '../../i18n';
export type ProviderId = 'alldebrid' | 'torbox' | 'realdebrid';

export const PROVIDER_IDS: readonly ProviderId[] = ['alldebrid', 'torbox', 'realdebrid'];
export const PROVIDER_LABEL: Record<ProviderId, string> = { alldebrid: 'AllDebrid', torbox: 'TorBox', realdebrid: t('Real-Debrid') };

export interface FileHint {
  fileIdx?: number;
  filename?: string;
  size?: number;
  season?: number;
  episode?: number;
}

export interface ResolvedLink {
  url: string;
  filename: string;
  size: number;
}

export type AccountState = 'ok' | 'suspended' | 'quota' | 'invalid_key' | 'not_premium' | 'unreachable' | 'unsupported';

export interface ProviderStatus {
  state: AccountState;
  premium?: boolean;
  detail?: string;
  until?: number;
}

export type ErrorKind = 'account' | 'content' | 'transient' | 'unsupported';

export class DebridError extends Error {
  constructor(
    readonly code: string,
    readonly kind: ErrorKind,
    readonly opts: { state?: AccountState; retryAfterMs?: number; until?: number; status?: number } = {},
  ) {
    super(code);
    this.name = 'DebridError';
  }
  get state(): AccountState | undefined { return this.opts.state; }
  get retryAfterMs(): number | undefined { return this.opts.retryAfterMs; }
  get until(): number | undefined { return this.opts.until; }
  get status(): number | undefined { return this.opts.status; }
}

export interface DebridProvider {
  readonly id: ProviderId;
  readonly label: string;
  checkCache(hashes: readonly string[], signal?: AbortSignal): Promise<Map<string, boolean>>;
  resolve(hash: string, hint: FileHint, signal?: AbortSignal): Promise<ResolvedLink>;
  status(signal?: AbortSignal): Promise<ProviderStatus>;
}

export interface ClientCopy {
  infoHash: string;
  fileIdx?: number;
  filename?: string;
  size?: number;
}

const HASH_RE = /^[0-9a-f]{40}$/;
export const normalizeHash = (value: string): string | null => {
  const h = value.trim().toLowerCase();
  return HASH_RE.test(h) ? h : null;
};
