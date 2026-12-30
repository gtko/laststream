import type { ClientCopy } from '../sources/debrid/types';
import type { HttpFn } from '../sources/debrid/http';

export type { HttpFn };

export type DownloadState = 'pending' | 'running' | 'paused' | 'done' | 'error';

export type DownloadErrorCode =
  | 'link_expired'
  | 'resolve_failed'
  | 'account'
  | 'content'
  | 'network'
  | 'range_mismatch'
  | 'quota_exceeded'
  | 'store_full'
  | 'store_failed'
  | 'store_denied'
  | 'store_folder'
  | 'store_timeout'
  | 'cancelled';

export class DownloadError extends Error {
  constructor(
    readonly code: DownloadErrorCode,
    readonly retryable: boolean,
    override readonly cause?: unknown,
  ) {
    super(code);
    this.name = 'DownloadError';
  }
}

export interface DownloadRef {
  type: 'movie' | 'tv';
  id: string;
  name: string;
  key: string;
  season?: number;
  episode?: number;
  match: { infoHash?: string; fileIdx?: number; filename?: string; size?: number; addon?: string };
}

export interface DownloadSource {
  copies: ClientCopy[];
  ref?: DownloadRef;
  episode?: { season?: number; episode?: number };
  quality?: string;
  langs?: string[];
}

export interface DownloadItem {
  id: string;
  metaId: string;
  title: string;
  season?: number;
  episode?: number;
  source: DownloadSource;
  state: DownloadState;
  bytesDone: number;
  bytesTotal?: number;
  estimatedSize?: number;
  filename?: string;
  container?: string;
  etag?: string;
  lastModified?: string;
  error?: { code: DownloadErrorCode; message?: string };
  attempts: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  order?: number;
}

export interface EnqueueRequest {
  metaId: string;
  title: string;
  season?: number;
  episode?: number;
  source: DownloadSource;
  estimatedSize?: number;
}

export interface ResolvedFile {
  url: string;
  size?: number;
  filename?: string;
}

export interface LinkResolver {
  resolve(src: DownloadSource, signal: AbortSignal): Promise<ResolvedFile>;
}

export interface DownloadSink {
  size(): Promise<number>;
  write(offset: number, chunk: Uint8Array): Promise<void>;
  truncate(len: number): Promise<void>;
  finalize(): Promise<void>;
  close(): Promise<void>;
}

export interface DownloadStore {
  open(id: string): Promise<DownloadSink>;
  size(id: string): Promise<number>;
  remove(id: string): Promise<void>;
  usage(): Promise<{ used: number; available?: number }>;
}

export interface DownloadIndex {
  all(): Promise<DownloadItem[]>;
  put(item: DownloadItem): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface SpaceInfo {
  used: number;
  limit: number | null;
  ratio: number | null;
  warn: boolean;
  full: boolean;
  available?: number;
}

export const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
export const DEFAULT_CONCURRENCY = 2;
export const MAX_RESOLVES = 3;
export const MAX_NETWORK_RETRIES = 5;
export const MAX_FULL_BODY_BYTES = 512 * 1024 * 1024;
export const WARN_RATIO = 0.9;

export const downloadId = (metaId: string, season?: number, episode?: number): string =>
  season !== undefined && episode !== undefined ? `${metaId}:${season}:${episode}` : metaId;

export interface TransferProgress {
  bytesDone: number;
  bytesTotal?: number;
  etag?: string;
  lastModified?: string;
}

export interface TransferParams {
  http: HttpFn;
  sink: DownloadSink;
  url: string;
  chunkSize: number;
  bytesTotal?: number;
  etag?: string;
  signal: AbortSignal;
  maxBytes?: number;
  onProgress(p: TransferProgress): void | Promise<void>;
}
