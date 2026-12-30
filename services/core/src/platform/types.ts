import type { AutoDetectOptions, AutoDetector } from './node/media/detect/index.js';
import type { ThumbOptions, ThumbService } from './node/media/thumbs/index.js';
import type { IssuedUrls } from '../lt/thumbs/source.js';
import type { CacheAdmin, MetaAdmin } from '../admin/cache-types.js';
import type { MetricsService } from '../metrics/core.js';
import type { PartyBackend } from '../party/backend.js';
import type { RemoteBackend } from '../remote/backend.js';
import type { TvBlobStore } from '../lt/tv-build.js';
import type { MetaBlobStore } from '../lt/meta.js';
import type { RowBlobStore } from '../lt/rows.js';
import type { SkipRepo, UserBackend } from '../user/repo.js';

export type { UserBackend } from '../user/repo.js';
export type { PartyBackend } from '../party/backend.js';

export type EnvLike = Readonly<Record<string, string | undefined>>;

export interface RuntimeEnv {
  get(name: string): string | undefined;
  all(): EnvLike;
  set?(name: string, value: string): void;
}

export interface KvCache {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export type HostLookup = (hostname: string) => Promise<readonly string[]>;

export type OutboundDispatcher = object;

export interface RawResponse {
  statusCode: number;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: AsyncIterable<Uint8Array>;
  dump(): Promise<void>;
}

export interface StreamRequestOptions {
  method: 'GET' | 'HEAD';
  headers: Readonly<Record<string, string>>;
  allowLocal: boolean;
  headersTimeoutMs: number;
  bodyTimeoutMs: number;
}

export interface HttpClient {
  readonly fetch: typeof fetch;
  resolveHost: HostLookup;
  pinnedDispatcher(lookup?: HostLookup): OutboundDispatcher | undefined;
  stream?(url: URL, options: StreamRequestOptions): Promise<RawResponse>;
}

export interface Scheduler {
  after(delayMs: number, task: () => void | Promise<void>): () => void;
  every(intervalMs: number, task: () => void | Promise<void>): () => void;
  background(work: Promise<unknown>): void;
}

export type ThumbPort = Pick<ThumbService, 'enabled' | 'register' | 'frame' | 'close'>;

export interface LocalMedia {
  createThumbs(options: ThumbOptions & { issued: IssuedUrls }): ThumbPort;
  createDetector(openSkips: () => SkipRepo, options: AutoDetectOptions): AutoDetector;
}

export interface Capabilities {
  thumbs: boolean;
  skipDetect: boolean;
  tvHls: boolean;
  sharedState: boolean;
}

export interface UiAssets {
  serve(request: Request, pathname: string): Promise<Response | null>;
}

export interface AvatarAssets {
  serve(request: Request, key: string): Promise<Response | null>;
}

export interface DemoMedia {
  serve(request: Request, file: string): Promise<Response | null>;
}

export interface Platform {
  readonly env: RuntimeEnv;
  readonly http: HttpClient;
  readonly scheduler: Scheduler;
  readonly capabilities: Capabilities;
  createKvCache(namespace: string): KvCache;
  createUserBackend(options?: { path?: string }): UserBackend;
  readonly metrics?: MetricsService;
  readonly cacheAdmin?: CacheAdmin;
  createPartyBackend?(): PartyBackend;
  createRemoteBackend?(): RemoteBackend;
  localMedia?: LocalMedia;
  uiAssetsFromDir?(dir: string): UiAssets;
  uiAssets?: UiAssets;
  tvStore?: { blobs: TvBlobStore; requestRefresh(): void };
  metaBlobs?: MetaBlobStore;
  readonly metaAdmin?: MetaAdmin;
  rowBlobs?: RowBlobStore;
  avatarAssets?: AvatarAssets;
  demoMedia?: DemoMedia;
}
