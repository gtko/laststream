import './egress/install.js';
import * as Sentry from '@sentry/cloudflare';
import type { ExecutionContext, ScheduledController } from '@cloudflare/workers-types';
import { ADMIN_PREFIX, handleAdmin } from './admin/routes.js';
import { createDurableObjectUserBackend, USER_STORE_NAME } from './platform/workers/user-backend.js';
import { PUSH_CRON, runPushJobs } from './user/push/jobs.js';
import { createApp, serverRelease } from './app.js';
import { isPlainAllowed, secretFromEnv } from './config/secret.js';
import type { AppDeps } from './deps.js';
import type { Mailer } from './billing/mail.js';
import type { App } from './http/app-env.js';
import { DebridEgressBlockedError, runWithEgressContext, SERVER_SIDE_DISABLED, setDebridBlockReporter } from './egress/debrid-guard.js';
import { workerSentryOptions } from './observability/options.js';
import { runWithWorkerOrigin } from './observability/scrub.js';
import { setUnhandledErrorReporter, setWarningReporter } from './observability/report.js';
import { isFullPassWindow, TV_RESUME_CRON } from './lt/tv-passes.js';
import { LIBRES_CRON, refreshLibresFromEnv } from './platform/workers/libres-refresh.js';
import { platform, setPlatform } from './platform/index.js';
import { handlePartyWs, PARTY_WS_PATH } from './party/ws.js';
import { handleRemoteWs } from './remote/ws.js';
import { REMOTE_WS_PATH } from './remote/protocol.js';
import { handleSocialLiveWs } from './user/social-v2-live-ws.js';
import { SOCIAL_LIVE_PATH } from './user/social-v2-live.js';
import { createWorkersPlatform, createWorkersTvAdmin, ensureWorkersPlatform, prewarmMetaFromEnv, refreshRowsFromEnv, refreshTvFromEnv, runInRequest, type WorkerEnv } from './platform/workers/index.js';
import { type SharedLimits, sharedLimitsFromEnv } from './rate-limit-shared.js';
import { createWorkersHealthProbes, createWorkersOpsPorts } from './platform/workers/ops.js';
import { workersQuotaGate } from './platform/workers/metrics.js';
import { countedEnv, withStorageOps } from './platform/workers/storage-ops.js';
import { routeLabel } from './metrics/core.js';

export { Metrics, PartyRoom, RemoteRoom, UserStoreDO } from './platform/workers/index.js';

let app: App | undefined;
let sharedLimits: SharedLimits | undefined;

function sharedLimitsFor(env: WorkerEnv): SharedLimits {
  sharedLimits ??= sharedLimitsFromEnv(env);
  return sharedLimits;
}

function appFor(env: WorkerEnv): App {
  if (app !== undefined) return app;
  const platform = createWorkersPlatform(env);
  setPlatform(platform);
  const secret = secretFromEnv();
  if (secret === undefined) throw new Error('LASTADDON_SECRET manquant : wrangler secret put LASTADDON_SECRET');
  const mdbLimit = env.MDBLIST_LIMITER;
  const tvAdmin = createWorkersTvAdmin(env);
  app = createApp({
    secret,
    allowPlain: isPlainAllowed(),
    ui: platform.uiAssets,
    authLimiter: authLimiterFrom(env),
    sharedLimits: sharedLimitsFor(env),
    mdblistLimiter: mdbLimit === undefined ? undefined : async () => (await mdbLimit.limit({ key: 'mdblist' })).success,
    ...(env.METRICS === undefined ? {} : { mdblistQuota: workersQuotaGate(env.METRICS) }),
    ops: createWorkersOpsPorts(env),
    healthProbes: createWorkersHealthProbes(env),
    socialEvents: (pids, event) => platform.scheduler.background(env.USER_STORE.getByName(USER_STORE_NAME).liveBroadcast([...pids], event)),
    ...(tvAdmin === undefined ? {} : { tvAdmin }),
    ...(env.EMAIL === undefined ? {} : { mailer: workersMailer(env.EMAIL, env.LASTADDON_MAIL_FROM) }),
  });
  return app;
}

function workersMailer(binding: NonNullable<WorkerEnv['EMAIL']>, from: string | undefined): Mailer {
  const sender = { email: from?.trim() || 'bonjour@laststream.app', name: 'Laststream' };
  return {
    send: async (message) => {
      await binding.send({ from: sender, to: message.to, subject: message.subject, text: message.text, html: message.html });
    },
  };
}

function authLimiterFrom(env: WorkerEnv): AppDeps['authLimiter'] {
  const { AUTH_LIMITER_IP: ip, AUTH_LIMITER_USER: user } = env;
  if (ip === undefined || user === undefined) return undefined;
  return {
    byIp: async (key) => (await ip.limit({ key })).success,
    byUsername: async (key) => (await user.limit({ key })).success,
    retryAfterSec: 60,
  };
}

setDebridBlockReporter((error) => {
  Sentry.withScope((scope) => {
    scope.setLevel('error');
    scope.setTags({ blocked_host: error.host, egress_trigger: error.trigger, request_id: error.requestId ?? 'none' });
    scope.setFingerprint(['server_side_debrid_call']);
    Sentry.captureException(error);
  });
});

setUnhandledErrorReporter((error) => {
  if (!(error instanceof DebridEgressBlockedError)) Sentry.captureException(error);
});

setWarningReporter((message, context) => {
  Sentry.captureMessage(message, { level: 'warning', extra: context });
});

function logPrewarmFailure(err: unknown): void {
  console.error('[worker] préchauffage des fiches échoué', err instanceof Error ? err.name : 'inconnue');
}

async function handleFetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
  if (new URL(request.url).pathname.startsWith(ADMIN_PREFIX)) {
    const secret = typeof env.ADMIN_SECRET === 'string' ? env.ADMIN_SECRET : undefined;
    return handleAdmin(request, secret, (operation) => env.USER_STORE.getByName(USER_STORE_NAME).admin(operation));
  }
  try {
    const handler = appFor(env);
    const clientIp = request.headers.get('cf-connecting-ip') ?? undefined;
    if (PARTY_WS_PATH.test(new URL(request.url).pathname)) {
      const secret = secretFromEnv();
      if (secret === undefined) throw new Error('LASTADDON_SECRET manquant');
      return await handlePartyWs(request, { party: platform().createPartyBackend?.(), secret, ip: clientIp, shared: sharedLimitsFor(env) });
    }
    if (REMOTE_WS_PATH.test(new URL(request.url).pathname)) {
      return await handleRemoteWs(request, { remote: platform().createRemoteBackend?.(), ip: clientIp, shared: sharedLimitsFor(env) });
    }
    if (new URL(request.url).pathname === SOCIAL_LIVE_PATH) {
      const secret = secretFromEnv();
      if (secret === undefined) throw new Error('LASTADDON_SECRET manquant');
      const users = env.USER_STORE.getByName(USER_STORE_NAME) as unknown as { fetch(forwarded: Request): Promise<Response> };
      return await handleSocialLiveWs(request, { secret, ip: clientIp, forward: (forwarded) => users.fetch(forwarded), shared: sharedLimitsFor(env) });
    }
    const cf = (request as { cf?: { country?: unknown; asn?: unknown; asOrganization?: unknown } }).cf;
    const country = typeof cf?.country === 'string' ? cf.country : undefined;
    const asn = typeof cf?.asn === 'number' ? cf.asn : undefined;
    const asOrg = typeof cf?.asOrganization === 'string' ? cf.asOrganization : undefined;
    return await runInRequest(ctx, () => Promise.resolve(handler.fetch(request, { clientIp, country, asn, asOrg }, ctx)));
  } catch (err) {
    if (err instanceof DebridEgressBlockedError) return Response.json({ error: SERVER_SIDE_DISABLED }, { status: 502 });
    Sentry.captureException(err);
    console.error('[worker] erreur de démarrage', err instanceof Error ? err.name : 'inconnue');
    return Response.json({ error: 'worker_misconfigured' }, { status: 500 });
  }
}

const worker = {
  fetch: (request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> => {
    const reqUrl = new URL(request.url);
    return runWithEgressContext({ trigger: 'request', requestId: request.headers.get('cf-ray') ?? crypto.randomUUID() }, () =>
      runWithWorkerOrigin(reqUrl.origin, () =>
        withStorageOps(routeLabel(reqUrl.pathname), () => handleFetch(request, countedEnv(env), ctx)),
      ),
    );
  },

  scheduled(controller: ScheduledController, rawEnv: WorkerEnv, ctx: ExecutionContext): void {
    const env = countedEnv(rawEnv);
    runWithEgressContext({ trigger: 'cron', requestId: `cron-${crypto.randomUUID()}` }, () => {
      if (controller.cron === LIBRES_CRON) {
        ctx.waitUntil(refreshLibresFromEnv(env));
        return;
      }
      if (controller.cron === PUSH_CRON) {
        ensureWorkersPlatform(env);
        ctx.waitUntil(runPushJobs(createDurableObjectUserBackend(env.USER_STORE).push(), controller.scheduledTime));
        return;
      }
      if (controller.cron === TV_RESUME_CRON) {
        if (!isFullPassWindow(controller.scheduledTime)) ctx.waitUntil(refreshTvFromEnv(env, { probe: true, resume: true }));
        return;
      }
      ctx.waitUntil(refreshTvFromEnv(env, { probe: true }));
      ensureWorkersPlatform(env);
      ctx.waitUntil(runInRequest(ctx, () => refreshRowsFromEnv(env)));
      try {
        ctx.waitUntil(runInRequest(ctx, () => prewarmMetaFromEnv(env)).catch(logPrewarmFailure));
      } catch (err) {
        logPrewarmFailure(err);
      }
    });
  },
};

export default Sentry.withSentry(
  (env: WorkerEnv) => workerSentryOptions(env.SENTRY_DSN, serverRelease(env.LASTADDON_RELEASE)),
  worker,
);
