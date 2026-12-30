import type { AppDeps } from '../deps.js';
import type { App, Ctx } from '../http/app-env.js';
import { sendJson } from '../http/respond.js';
import type { MetricsService } from '../metrics/core.js';
import { buildProviderHealth, type ProviderHealth } from '../metrics/health.js';
import { isProvider, PROVIDERS, type ProviderName } from '../metrics/providers.js';
import type { ServerServices } from '../config/server-services.js';
import { platform } from '../platform/index.js';
import { createRateLimiter } from '../rate-limit.js';
import type { Session } from '../user/session.js';
import { UserApiError } from '../user/validation.js';
import type { CacheAdmin, CacheStat, PurgeJob, TvCronState } from './cache-types.js';
import { type R2BucketName, R2_BUCKET_NAMES, type R2Usage, nextTvRun, r2UsageOf, tvOverdue } from './ops-stats.js';

const PROVIDER_TEST_TIMEOUT_MS = 4000;
const PROVIDER_TEST_PER_MIN = 10;
const STORAGE_TTL_MS = 5 * 60_000;
const DEBRID_SERVICE = /debrid/i;

type ProviderTestError = 'timeout' | 'network' | 'rejected' | 'http';

interface ProviderTest {
  id: ProviderName;
  ok: boolean;
  status: number | null;
  latencyMs: number;
  error?: ProviderTestError;
}

type Send = (url: string, init?: RequestInit) => Promise<Response>;
type ProviderProbe = (send: Send) => Promise<Response>;

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TVDB_V4_BASE = 'https://api4.thetvdb.com/v4';
const TVDB_V3_BASE = 'https://api.thetvdb.com';
const JSON_HEADERS = { accept: 'application/json' } as const;

const LABELS: Record<ProviderName, string> = {
  tmdb: 'TMDB',
  tvdb: 'TheTVDB',
  openrouter: 'OpenRouter',
  cinemeta: 'Cinemeta',
  mdblist: 'MDBList',
  fanart: 'Fanart.tv',
  rows: 'Rangées d’accueil (R2)',
};

function serverKey(keys: ServerServices, name: keyof ServerServices): string | undefined {
  const value = keys[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

const loginRequest = (payload: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { ...JSON_HEADERS, 'content-type': 'application/json' },
  body: JSON.stringify(payload),
});

const PROBES: Record<ProviderName, (keys: ServerServices) => ProviderProbe | undefined> = {
  tmdb: (keys) => {
    const token = serverKey(keys, 'tmdbToken');
    if (token !== undefined) {
      return (send) => send(`${TMDB_BASE}/configuration`, { headers: { ...JSON_HEADERS, authorization: `Bearer ${token}` } });
    }
    const key = serverKey(keys, 'tmdbApiKey');
    if (key !== undefined) return (send) => send(`${TMDB_BASE}/configuration?api_key=${encodeURIComponent(key)}`, { headers: JSON_HEADERS });
    return undefined;
  },
  tvdb: (keys) => {
    const apikey = serverKey(keys, 'tvdbApiKey');
    if (apikey === undefined) return undefined;
    const pin = serverKey(keys, 'tvdbPin');
    return async (send) => {
      const v4 = await send(`${TVDB_V4_BASE}/login`, loginRequest(pin === undefined ? { apikey } : { apikey, pin }));
      if (v4.status !== 401) return v4;
      await discard(v4);
      return send(`${TVDB_V3_BASE}/login`, loginRequest({ apikey }));
    };
  },
  openrouter: (keys) => {
    const key = serverKey(keys, 'openrouterApiKey');
    if (key === undefined) return undefined;
    return (send) => send('https://openrouter.ai/api/v1/auth/key', { headers: { ...JSON_HEADERS, authorization: `Bearer ${key}` } });
  },
  mdblist: (keys) => {
    const key = serverKey(keys, 'mdblistApiKey');
    if (key === undefined) return undefined;
    return (send) => send(`https://api.mdblist.com/imdb/movie/tt0133093?apikey=${encodeURIComponent(key)}`, { headers: JSON_HEADERS });
  },
  fanart: (keys) => {
    const key = serverKey(keys, 'fanartApiKey');
    if (key === undefined) return undefined;
    return (send) => send(`https://webservice.fanart.tv/v3/movies/603?api_key=${encodeURIComponent(key)}`, { headers: JSON_HEADERS });
  },
  cinemeta: () => (send) => send('https://v3-cinemeta.strem.io/meta/movie/tt0133093.json', { headers: JSON_HEADERS }),
  rows: () => undefined,
};

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
  }
}

async function runProviderTest(id: ProviderName, probe: ProviderProbe, fetchFn: typeof fetch): Promise<ProviderTest> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TEST_TIMEOUT_MS);
  const started = Date.now();
  const send: Send = (url, init = {}) => fetchFn(url, { ...init, signal: controller.signal });
  try {
    const response = await probe(send);
    await discard(response);
    const latencyMs = Date.now() - started;
    if (response.ok) return { id, ok: true, status: response.status, latencyMs };
    const rejected = response.status === 401 || response.status === 403;
    return { id, ok: false, status: response.status, latencyMs, error: rejected ? 'rejected' : 'http' };
  } catch {
    return { id, ok: false, status: null, latencyMs: Date.now() - started, error: controller.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

function providerEntry(id: ProviderName, keys: ServerServices, health: ProviderHealth) {
  return {
    id,
    label: LABELS[id],
    successRate: health.successRate,
    p95: health.p95,
    spark: health.spark,
    lastFailureAt: health.lastFailureAt,
    status: health.status,
    testable: PROBES[id](keys) !== undefined,
  };
}

export function providerEntries(keys: ServerServices, health: Record<ProviderName, ProviderHealth>) {
  return PROVIDERS.map((id) => providerEntry(id, keys, health[id]));
}

interface StorageReport {
  kv: { prefixes: { prefix: string; keys: number; exact: boolean; hitRate: number | null }[] };
  r2: ({ bucket: R2BucketName } & R2Usage)[];
  do: { sizeBytes: number | null; tables: { name: string; rows: number | null }[] };
  cachedAt: string;
}

async function settle<T>(read: () => Promise<T> | T | undefined): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

export interface OpsRouteContext {
  deps: AppDeps;
  owner(c: Ctx): Promise<Session>;
  elevated(c: Ctx, session: Session): void;
  audit(session: Session, action: string, target: string | null, detail?: Record<string, unknown> | null): Promise<void>;
  metrics(): MetricsService | undefined;
  caches(): CacheAdmin | undefined;
  serverKeys(): Promise<ServerServices>;
}

export function registerOpsRoutes(router: App, ctx: OpsRouteContext): void {
  const { deps, owner, elevated, audit } = ctx;
  const testLimiter = createRateLimiter(PROVIDER_TEST_PER_MIN, 60_000);
  let storage: { at: number; report: StorageReport } | undefined;

  async function storageReport(now: number): Promise<StorageReport> {
    const [stats, report, sql, r2] = await Promise.all([
      settle(() => ctx.caches()?.stats()),
      settle(() => ctx.metrics()?.report('24h')),
      settle(() => deps.ops?.sqlStats?.()),
      Promise.all(R2_BUCKET_NAMES.map(async (bucket) => ({ bucket, ...(await r2UsageOf(deps.ops?.r2?.[bucket])) }))),
    ]);
    const rates = new Map((report?.caches ?? []).map((entry) => [entry.prefix, entry.hitRate] as const));
    return {
      kv: {
        prefixes: (stats ?? []).map((stat: CacheStat) => ({
          prefix: stat.prefix,
          keys: stat.keys,
          exact: stat.exact,
          hitRate: rates.get(stat.prefix) ?? null,
        })),
      },
      r2,
      do: { sizeBytes: sql?.sizeBytes ?? null, tables: sql?.tables ?? [] },
      cachedAt: new Date(now).toISOString(),
    };
  }

  router.get('/providers', async (c) => {
    await owner(c);
    const [rows, keys] = await Promise.all([settle(() => ctx.metrics()?.providerHours?.()), ctx.serverKeys()]);
    const health = buildProviderHealth(rows ?? [], Date.now());
    return sendJson(c, { providers: providerEntries(keys, health) });
  });

  router.post('/providers/:id/test', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const id = c.req.param('id');
    if (DEBRID_SERVICE.test(id)) throw new UserApiError(400, 'not_testable');
    if (!isProvider(id)) throw new UserApiError(404, 'provider_not_found');
    const probe = PROBES[id](await ctx.serverKeys());
    if (probe === undefined) throw new UserApiError(400, 'not_testable');
    const verdict = testLimiter(c.get('ip') ?? 'inconnu');
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    await audit(session, 'provider.test', id);
    return sendJson(c, await runProviderTest(id, probe, deps.fetch ?? platform().http.fetch));
  });

  router.get('/storage', async (c) => {
    await owner(c);
    const now = Date.now();
    if (storage === undefined || now - storage.at >= STORAGE_TTL_MS) storage = { at: now, report: await storageReport(now) };
    return sendJson(c, storage.report);
  });

  router.get('/tasks', async (c) => {
    await owner(c);
    const now = Date.now();
    const tvAdmin = deps.tvAdmin;
    let lastCron: TvCronState | null = null;
    let overdue = false;
    if (tvAdmin !== undefined) {
      try {
        lastCron = await tvAdmin.lastCron();
        overdue = tvOverdue(lastCron, now);
      } catch {
        lastCron = null;
        overdue = false;
      }
    }
    const purges = (await settle(() => ctx.caches()?.listPurgeJobs())) ?? [];
    return sendJson(c, {
      tv: { lastCron, nextRunAt: tvAdmin === undefined ? null : nextTvRun(now), overdue },
      purges: purges.map((job: PurgeJob) => ({ ...job, progress: job.status === 'done' ? 1 : null })),
    });
  });
}
