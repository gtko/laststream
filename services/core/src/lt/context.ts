import { createHash } from 'node:crypto';
import type { Ctx } from '../http/app-env.js';
import { platform, runtimeEnv, type KvCache, type OutboundDispatcher, type UserBackend } from '../platform/index.js';
import { createRateLimiter } from '../rate-limit.js';
import { ConfigDecodeError, decodeConfig } from '../config/codec.js';
import { serverServicesEnv, withServerServices } from '../config/server-services.js';
import { type Config, ConfigValidationError } from '../config/schema.js';
import type { AppDeps } from '../deps.js';
import { CACHE_MAX_BYTES, CACHE_MAX_ENTRIES, TtlCache } from '../cache/ttl-cache.js';
import {
  type BodyOptions,
  type BytesResult,
  fetchBytes,
  type FetchFn,
  isRecord,
  SourceError,
  SourceTooLargeError,
  type UrlGuard,
} from '../sources/http.js';
import { UnsafeTargetError, createPublicGuard } from './guard.js';
import { providerOfUrl } from '../metrics/providers.js';
import { createUrlSigner, type UrlSigner } from './signing.js';
import { memoryQuotaGate, parseDailyBudget, type QuotaGate } from './quota.js';
import type { MetaBlobStore } from './meta.js';

export const TTL = {
  tmdb: 6 * 3600e3,
  tmdbFast: 3 * 3600e3,
  tmdbImdbId: 30 * 24 * 3600e3,
  tmdbDay: 3600e3,
  tmdbWatch: 12 * 3600e3,
  mdb: 24 * 3600e3,
  tvdb: 12 * 3600e3,
  episodes: 12 * 3600e3,
  aiRecommend: 24 * 3600e3,
  aiRecommendEmpty: 5 * 60e3,
  aiText: 7 * 24 * 3600e3,
  tvChannels: 12 * 3600e3,
  tvPartial: 15 * 60e3,
  tvEpg: 3 * 3600e3,
  tvStore: 5 * 60e3,
  skip: 7 * 24 * 3600e3,
  skipEmpty: 6 * 3600e3,
  fillers: 7 * 24 * 3600e3,
  fillersEmpty: 6 * 3600e3,
} as const;


const SERVICE_TIMEOUT_MS = 12000;

export class LtError extends Error {
  readonly status: number;
  readonly code: string;
  readonly service: string | undefined;
  readonly thirdParty: string | undefined;

  constructor(status: number, code: string, service?: string, thirdParty?: string) {
    super(code);
    this.name = 'LtError';
    this.status = status;
    this.code = code;
    this.service = service;
    this.thirdParty = thirdParty;
  }
}

export function thirdPartyOf(url: string): string {
  const provider = providerOfUrl(url);
  if (provider !== undefined) return provider;
  try {
    return new URL(url).hostname.toLowerCase().slice(0, 60) || 'amont';
  } catch {
    return 'amont';
  }
}

export function blameThirdParty(err: unknown, thirdParty: string): unknown {
  if (!(err instanceof LtError) || err.status < 500 || err.thirdParty !== undefined) return err;
  return new LtError(err.status, err.code, err.service, thirdParty);
}

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function keyDigest(key: string): string {
  return digest(key).slice(0, 16);
}

export type ServiceName = 'tmdb' | 'mdblist' | 'tvdb' | 'openrouter' | 'fanart';

const SERVICE_FIELD = {
  tmdb: 'tmdbToken',
  mdblist: 'mdblistApiKey',
  tvdb: 'tvdbApiKey',
  openrouter: 'openrouterApiKey',
  fanart: 'fanartApiKey',
} as const satisfies Record<ServiceName, keyof Config['services']>;

export function serviceKey(config: Config, name: ServiceName): string {
  const value = config.services[SERVICE_FIELD[name]];
  if (value === undefined) throw new LtError(404, 'service_not_configured', name);
  return value;
}

export { CACHE_MAX_BYTES, CACHE_MAX_ENTRIES, TtlCache } from '../cache/ttl-cache.js';

export type TvdbVersion = 'v4' | 'v3';

interface LtState {
  cache: TtlCache;
  tvdbSessions: Map<string, { token: string; exp: number }>;
  tvdbVersions: Map<string, { version: TvdbVersion; exp: number }>;
  mdbKv: KvCache;
  mdbBreakerUntil: number;
}

export interface LtContext {
  state: LtState;
  fetch: FetchFn;
  guard: UrlGuard;
  dispatcher: OutboundDispatcher | undefined;
  signer: UrlSigner;
  blobs?: MetaBlobStore;
  mdbLimiter: () => Promise<boolean>;
  mdbQuota: QuotaGate;
  mdbDailyBudget: number;
}

const MDBLIST_CALLS_PER_MINUTE = 20;

function mdblistLocalLimiter(): () => Promise<boolean> {
  const limit = createRateLimiter(MDBLIST_CALLS_PER_MINUTE, 60e3);
  return () => Promise.resolve(limit('mdblist').allowed);
}

const contexts = new WeakMap<AppDeps, LtContext>();

export function createLtContext(deps: AppDeps): LtContext {
  const known = contexts.get(deps);
  if (known !== undefined) return known;
  const ctx = buildLtContext(deps);
  contexts.set(deps, ctx);
  return ctx;
}

function buildLtContext(deps: AppDeps): LtContext {
  return {
    state: {
      cache: new TtlCache(CACHE_MAX_ENTRIES, CACHE_MAX_BYTES),
      tvdbSessions: new Map(),
      tvdbVersions: new Map(),
      mdbKv: platform().createKvCache('mdb'),
      mdbBreakerUntil: 0,
    },
    fetch: deps.fetch ?? globalThis.fetch,
    guard: createPublicGuard(),
    dispatcher: platform().http.pinnedDispatcher(deps.lookupHost),
    signer: createUrlSigner(deps.secret),
    blobs: deps.metaBlobs ?? platform().metaBlobs,
    mdbLimiter: deps.mdblistLimiter ?? mdblistLocalLimiter(),
    mdbQuota: deps.mdblistQuota ?? memoryQuotaGate(),
    mdbDailyBudget: deps.mdblistDailyBudget ?? parseDailyBudget(runtimeEnv().get('MDBLIST_DAILY_BUDGET')),
  };
}

export async function decodeFor(deps: AppDeps, backend: UserBackend, encoded: string): Promise<Config> {
  let config: Config;
  try {
    config = decodeConfig(encoded, deps.secret, { allowPlain: deps.allowPlain });
  } catch (err) {
    if (err instanceof ConfigDecodeError || err instanceof ConfigValidationError) {
      throw new LtError(400, 'invalid_config');
    }
    throw err;
  }
  return withServerServices(config, serverServicesEnv(deps.secret, backend.users()));
}

function transportFailure(err: unknown, url: string): unknown {
  if (err instanceof SourceTooLargeError) return new LtError(413, 'payload_too_large');
  if (err instanceof UnsafeTargetError) return new LtError(403, 'host_not_allowed');
  if (err instanceof SourceError) return new LtError(504, 'upstream_unreachable', undefined, thirdPartyOf(url));
  return err;
}

export async function ltRequest(
  ctx: LtContext,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = SERVICE_TIMEOUT_MS,
  body: BodyOptions = {},
): Promise<BytesResult> {
  try {
    return await fetchBytes(ctx.fetch, url, init, timeoutMs, { dispatcher: ctx.dispatcher, ...body });
  } catch (err) {
    throw transportFailure(err, url);
  }
}

export async function ltDownload(
  ctx: LtContext,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = SERVICE_TIMEOUT_MS,
  body: BodyOptions = {},
): Promise<Buffer> {
  const res = await ltRequest(ctx, url, init, timeoutMs, body);
  if (!res.ok) throw new LtError(502, `upstream_${res.status}`, undefined, thirdPartyOf(url));
  return Buffer.from(res.bytes);
}

export async function getJson(
  ctx: LtContext,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = SERVICE_TIMEOUT_MS,
  body: BodyOptions = {},
): Promise<unknown> {
  const bytes = await ltDownload(ctx, url, init, timeoutMs, body);
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    throw new LtError(502, 'upstream_bad_json', undefined, thirdPartyOf(url));
  }
}

export function recordAt(value: unknown, ...keys: string[]): Record<string, unknown> {
  let current: unknown = value;
  for (const key of keys) {
    if (!isRecord(current)) return {};
    current = current[key];
  }
  return isRecord(current) ? current : {};
}

export function bodyOf(c: Ctx): Record<string, unknown> {
  const body = c.get('body');
  return isRecord(body) ? body : {};
}

export function queryOf(c: Ctx): Record<string, string> {
  return Object.fromEntries(new URL(c.req.url).searchParams);
}
