import type { MiddlewareHandler } from 'hono';
import { ensureFlags, publicFlags } from './flags/flags.js';
import { ConfigDecodeError, decodeConfig, encodeConfig } from './config/codec.js';
import { serverServicesEnv, withServerServices } from './config/server-services.js';
import { presetCatalog } from './config/presets.js';
import { ConfigValidationError, configJsonSchema } from './config/schema.js';
import { edgeTrust } from './config/edge-middleware.js';
import { allowedOrigins, configuredStreamingServer, isTrustProxy } from './config/runtime-env.js';
import { maskConfig, mergeSecrets } from './config/secrets.js';
import type { AppDeps } from './deps.js';
import { type App, type AppEnv, type Ctx, newApp } from './http/app-env.js';
import { clientAddress } from './http/client-ip.js';
import { errorHandler, etag, notFound } from './http/common.js';
import { DEFAULT_JSON_LIMIT, jsonBody } from './http/json-body.js';
import { sendJson } from './http/respond.js';
import { catalogEntries } from './lt/catalog.js';
import { closeLtRoutes, registerLtRoutes } from './lt/routes.js';
import { platform, runtimeEnv, type UserBackend } from './platform/index.js';
import { startEveningTicker } from './user/social-evenings-live.js';
import { createHealthReporter } from './health/probes.js';
import { registerPlayRoutes } from './routes/play.js';
import { registerStreamRoutes } from './routes/stream.js';
import { registerTestRoutes } from './routes/test.js';
import { registerPartyRoutes } from './party/routes.js';
import { registerRemoteRoutes } from './remote/routes.js';
import { registerUserRoutes } from './user/routes.js';
import { registerBillingWebhook } from './billing/routes.js';
import { registerAdminRoutes } from './admin/api.js';
import { registerPublicAnnouncementRoute } from './admin/ops-announcements.js';
import { createMaintenanceGate } from './admin/maintenance.js';
import { maintenanceMiddleware } from './admin/maintenance-middleware.js';
import { metricsMiddleware } from './metrics/middleware.js';
import { installCacheCounters } from './metrics/index.js';
import { registerStreamingProxy } from './streaming-proxy.js';
import { registerAvatarRoutes } from './routes/avatars.js';
import { registerUiRoutes } from './ui.js';
import { registerDemoMediaRoutes } from './routes/demo-media.js';
import { createRateLimiter } from './rate-limit.js';
import { createSharedLimiter, type SharedLimitName } from './rate-limit-shared.js';
import { isRecord } from './sources/http.js';

export { createRateLimiter };

const MANIFEST = {
  id: 'com.laststream.lastaddon',
  version: '0.1.0',
  name: 'lastAddon',
  description: 'Agrégateur de streams (upstreams et Torznab) pour Laststream',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  catalogs: [],
  behaviorHints: {
    configurable: true,
    configurationRequired: false,
  },
} as const;

export function serverRelease(deployed?: unknown): string {
  const tag = typeof deployed === 'string' ? deployed.trim() : '';
  return `lastaddon-core@${/^v\d+\.\d+\.\d+$/.test(tag) ? tag : MANIFEST.version}`;
}

const OPEN_CORS_PATHS: readonly RegExp[] = [
  /^\/health$/,
  /^\/flags$/,
  /^\/manifest\.json$/,
  /^\/[^/]+\/manifest\.json$/,
  /^\/[^/]+\/stream\/[^/]+\/[^/]+$/,
  /^\/announcements$/,
];
const OPEN_AVATAR_PATH = /^\/avatars\/.+$/;
const CONFIG_PATH = /^\/config(?:\/|$)/;
const OPEN_LT_PATHS: readonly RegExp[] = [/^\/[^/]+\/lt\/.+$/, /^\/[^/]+\/catalog\/.+$/];
const LT_WRITE_PATH = /^\/[^/]+\/lt(?:\/|$)/;
const USER_PATH = /^\/user(?:\/|$)/;
const PARTY_PATH = /^\/party(?:\/|$)/;
const REMOTE_PATH = /^\/remote(?:\/|$)/;
const ADMIN_PATH = /^\/admin(?:\/|$)/;
const USER_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const USER_HEADERS = 'Content-Type, Authorization, X-Profile-Token, X-Bootstrap-Token, X-Profile-Id, X-Admin-Elevation';

function isOpenPath(c: Ctx): boolean {
  const path = c.req.path;
  if (OPEN_CORS_PATHS.some((pattern) => pattern.test(path))) return true;
  if (!OPEN_LT_PATHS.some((pattern) => pattern.test(path)) && !OPEN_AVATAR_PATH.test(path)) return false;
  if (c.req.method === 'GET') return true;
  return c.req.method === 'OPTIONS' && c.req.header('access-control-request-method') === 'GET';
}
const CONFIG_RATE_LIMIT = 30;
const CONFIG_RATE_WINDOW_MS = 60_000;
const readRateLimit = (): number => {
  const configured = Number(runtimeEnv().get('LASTADDON_READ_RATE_LIMIT'));
  return configured > 0 ? configured : 1200;
};
const READ_RATE_WINDOW_MS = 60_000;

function corsMiddleware(origins: readonly string[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const path = c.req.path;
    if (isOpenPath(c)) {
      c.header('Access-Control-Allow-Origin', '*');
      c.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
    } else if (CONFIG_PATH.test(path) || LT_WRITE_PATH.test(path) || USER_PATH.test(path) || PARTY_PATH.test(path) || REMOTE_PATH.test(path) || ADMIN_PATH.test(path)) {
      const origin = c.req.header('origin');
      c.header('Vary', 'Origin', { append: true });
      if (origin !== undefined && origins.includes(origin)) {
        c.header('Access-Control-Allow-Origin', origin);
        if (USER_PATH.test(path) || PARTY_PATH.test(path) || REMOTE_PATH.test(path) || ADMIN_PATH.test(path)) {
          c.header('Access-Control-Allow-Methods', USER_METHODS);
          c.header('Access-Control-Allow-Headers', USER_HEADERS);
        } else {
          c.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          c.header('Access-Control-Allow-Headers', 'Content-Type');
        }
      }
    }
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    await next();
  };
}

function rateLimit(applies: (c: Ctx) => boolean, limiter: ReturnType<typeof createSharedLimiter>): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!applies(c) || c.req.method === 'OPTIONS') {
      await next();
      return;
    }
    const verdict = await limiter(c.get('ip') ?? 'inconnu');
    if (!verdict.allowed) {
      c.header('Retry-After', String(verdict.retryAfterSec));
      c.header('Cache-Control', 'no-store');
      return sendJson(c, { error: 'rate_limited' }, 429);
    }
    await next();
  };
}

async function hasTmdbToken(deps: AppDeps, backend: UserBackend, encoded: string): Promise<boolean> {
  try {
    const decoded = decodeConfig(encoded, deps.secret, { allowPlain: deps.allowPlain });
    const config = await withServerServices(decoded, serverServicesEnv(deps.secret, backend.users()));
    return config.services.tmdbToken !== undefined;
  } catch {
    return false;
  }
}

async function manifestFor(deps: AppDeps, backend: UserBackend, encoded: string) {
  if (!(await hasTmdbToken(deps, backend, encoded))) return MANIFEST;
  return { ...MANIFEST, resources: ['stream', 'catalog'], catalogs: catalogEntries() };
}

function configIssues(err: unknown): string[] | undefined {
  if (err instanceof ConfigValidationError) return [...err.issues];
  if (err instanceof ConfigDecodeError) return [`config: ${err.message}`];
  return undefined;
}

function encodeInput(body: unknown, deps: AppDeps): unknown {
  if (!isRecord(body) || !('previous' in body || 'config' in body)) return body;
  if (body.previous !== undefined && typeof body.previous !== 'string') {
    throw new ConfigValidationError(['previous: chaîne encodée attendue']);
  }
  if (body.config !== undefined && !isRecord(body.config)) throw new ConfigValidationError(['config: objet attendu']);
  const previous =
    typeof body.previous === 'string' ? decodeConfig(body.previous, deps.secret, { allowPlain: deps.allowPlain }) : undefined;
  const patch = isRecord(body.config) ? body.config : { ...previous };
  return mergeSecrets(patch, previous);
}

const FLAG_PATH = /^\/(?:user|flags)(?:\/|$)/;

const closers = new WeakMap<App, () => void>();

export function closeApp(app: App): void {
  closers.get(app)?.();
  closers.delete(app);
}

export function createApp(deps: AppDeps): App {
  const app = newApp();
  const trustedHops = isTrustProxy() ? 1 : 0;
  app.use('*', etag());
  app.use('*', metricsMiddleware(() => deps.metrics ?? platform().metrics));
  installCacheCounters();
  app.use('*', async (c, next) => {
    c.set('ip', clientAddress(c, trustedHops));
    c.set('edge', false);
    c.set('net', { asn: c.env?.asn, asOrg: c.env?.asOrg, country: c.env?.country });
    await next();
  });
  app.use('*', edgeTrust());
  app.use('*', corsMiddleware([...allowedOrigins(), ...(deps.uiOrigins ?? [])]));
  const backend = deps.userBackend ?? platform().createUserBackend({ path: deps.userDbPath });
  const maintenance = createMaintenanceGate(async () => (backend.hasData?.() === false ? { enabled: false, message: '' } : (await backend.admin().getSettings()).maintenance));
  app.use('*', maintenanceMiddleware(maintenance));
  const limiter = (name: SharedLimitName, limit: number, windowMs: number) => createSharedLimiter(deps.sharedLimits, name, limit, windowMs);
  const readShared = (): typeof deps.sharedLimits => (runtimeEnv().get('LASTADDON_READ_RATE_LIMIT') === undefined ? deps.sharedLimits : undefined);
  const readLimiter = (name: SharedLimitName) => createSharedLimiter(readShared(), name, readRateLimit(), READ_RATE_WINDOW_MS);
  app.use('*', rateLimit((c) => CONFIG_PATH.test(c.req.path), limiter('config', CONFIG_RATE_LIMIT, CONFIG_RATE_WINDOW_MS)));
  app.use('*', rateLimit((c) => LT_WRITE_PATH.test(c.req.path) && c.req.method === 'POST', limiter('ltWrite', CONFIG_RATE_LIMIT, CONFIG_RATE_WINDOW_MS)));
  app.use('*', rateLimit((c) => c.req.method === 'GET' && OPEN_LT_PATHS.some((pattern) => pattern.test(c.req.path)), readLimiter('ltRead')));
  app.use('*', rateLimit((c) => c.req.method === 'GET' && c.req.path === '/announcements', readLimiter('ltRead')));
  app.use('*', jsonBody(DEFAULT_JSON_LIMIT));
  app.use('*', async (c, next) => {
    if (FLAG_PATH.test(c.req.path)) await ensureFlags();
    await next();
  });

  const health = createHealthReporter({ release: serverRelease(runtimeEnv().get('LASTADDON_RELEASE')), probes: deps.healthProbes ?? {} });
  app.get('/health', async (c) => sendJson(c, await health()));

  app.get('/manifest.json', (c) => sendJson(c, MANIFEST));

  app.get('/flags', (c) => {
    c.header('cache-control', 'public, max-age=60');
    return sendJson(c, publicFlags());
  });

  app.get('/:config/manifest.json', async (c) => sendJson(c, await manifestFor(deps, backend, c.req.param('config'))));

  app.get('/config/schema', (c) => sendJson(c, { ...configJsonSchema(), presets: presetCatalog() }));

  app.post('/config/encode', (c) => {
    try {
      return sendJson(c, { config: encodeConfig(encodeInput(c.get('body'), deps), deps.secret) });
    } catch (err) {
      const issues = configIssues(err);
      if (issues !== undefined) return sendJson(c, { error: 'invalid_config', issues }, 400);
      throw err;
    }
  });

  app.post('/config/decode', (c) => {
    try {
      const body = c.get('body');
      const encoded = isRecord(body) ? body.config : undefined;
      if (typeof encoded !== 'string') throw new ConfigValidationError(['config: chaîne encodée attendue']);
      const config = decodeConfig(encoded, deps.secret, { allowPlain: deps.allowPlain });
      c.header('Cache-Control', 'no-store');
      return sendJson(c, maskConfig(config));
    } catch (err) {
      const issues = configIssues(err);
      if (issues !== undefined) return sendJson(c, { error: 'invalid_config', issues }, 400);
      throw err;
    }
  });

  registerStreamRoutes(app, deps, backend);
  registerTestRoutes(app, deps);
  registerPlayRoutes(app, deps);
  registerLtRoutes(app, deps, backend);
  registerUserRoutes(app, deps, backend, maintenance);
  registerBillingWebhook(app, deps, backend);
  const party = deps.party ?? platform().createPartyBackend?.();
  registerPartyRoutes(app, deps, backend, party);
  registerRemoteRoutes(app, deps, backend, deps.remote ?? platform().createRemoteBackend?.());
  const stopEveningTicker = platform().capabilities.sharedState ? undefined : startEveningTicker(deps, backend, platform().scheduler);
  registerAdminRoutes(app, deps, backend, maintenance, party);
  registerPublicAnnouncementRoute(app, backend);
  const avatars = platform().avatarAssets;
  if (avatars !== undefined) registerAvatarRoutes(app, avatars);
  const demoMedia = platform().demoMedia;
  if (demoMedia !== undefined) registerDemoMediaRoutes(app, demoMedia);
  closers.set(app, () => {
    stopEveningTicker?.();
    closeLtRoutes(app);
    backend.close();
  });

  const ui = deps.ui ?? platform().uiAssets ?? (deps.uiDir === undefined ? undefined : platform().uiAssetsFromDir?.(deps.uiDir));
  if (ui !== undefined) {
    if (platform().localMedia !== undefined) registerStreamingProxy(app, deps.streamingServer ?? configuredStreamingServer(), platform().http.fetch);
    registerUiRoutes(app, ui);
  }

  app.onError(errorHandler);
  app.notFound(notFound);
  return app;
}
