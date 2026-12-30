import { getServerServices, serverServicesEnv } from '../config/server-services.js';
import type { AppDeps } from '../deps.js';
import { type App, type Ctx, newApp } from '../http/app-env.js';
import { queryParams, sendEmpty, sendJson } from '../http/respond.js';
import { metricsService } from '../metrics/index.js';
import type { PartyBackend } from '../party/backend.js';
import type { RoomInfo } from '../party/protocol.js';
import { platform, runtimeEnv } from '../platform/index.js';
import { createRateLimiter } from '../rate-limit.js';
import { createSharedLimiter } from '../rate-limit-shared.js';
import { generateSessionToken, hashSessionToken, verifySecret } from '../user/crypto.js';
import type { AdminRepo, UserBackend, UserRepo } from '../user/repo.js';
import { assertNotLocked, assertUnlocked, nowIso, type Session, sessionOf } from '../user/session.js';
import { userErrorHandler } from '../user/routes.js';
import { parseWith, UserApiError } from '../user/validation.js';
import { RESET_TTL_MS, type RegisteredRoom } from '../user/admin-store.js';
import { MAX_INVITE_QUOTA } from '../user/social-store.js';
import { isCachePrefix } from './cache-types.js';
import { registerAnnouncementAdminRoutes } from './ops-announcements.js';
import { registerControlRoutes } from './ops-control.js';
import { afterBetaResponse, defaultBetaKeyStock, drainBetaWaitlist } from '../beta/routes.js';
import type { AppSettings } from '../user/app-settings.js';
import { registerOpsRoutes } from './ops-platform.js';
import { registerServicesRoutes } from './ops-services.js';
import { registerRecoAdminRoutes } from './ops-reco.js';
import { ELEVATION_TTL_MS, signElevation, verifyElevation } from './elevation.js';
import type { MaintenanceGate } from './maintenance.js';
import {
  accountExportQuery,
  accountIdParam,
  accountListQuery,
  auditQuery,
  betaEmailKeyParam,
  bulkAccountsBody,
  cacheQuery,
  elevateBody,
  inviteIdParam,
  inviteListQuery,
  inviteQuotaBody,
  metricsQuery,
  fichePathParams,
  purgeIdParam,
  reportActionBody,
  reportIdParam,
  reportListQuery,
  roomIdParam,
  sessionIdParam,
  settingsPatch,
  timelineQuery,
} from './validation.js';

const ADMIN_MOUNT = '/admin';

const withBetaStock = (settings: AppSettings): AppSettings => ({ ...settings, betaKeyStock: settings.betaKeyStock ?? defaultBetaKeyStock() });
const WINDOW_MS = 60_000;
const LIMITS = { read: 120, write: 30, elevate: 5 } as const;
const ELEVATE_WINDOW_MS = 10 * 60_000;
const ROOMS_LISTED = 200;
const ACCOUNTS_EXPORT_MAX = 5000;
const ROOM_PARALLEL = 10;

export function registerAdminRoutes(app: App, deps: AppDeps, backend: UserBackend, maintenance: MaintenanceGate, party: PartyBackend | undefined): void {
  const users = (): UserRepo => backend.users();
  const admin = (): AdminRepo => backend.admin();
  const limits = { ...LIMITS, ...deps.adminRateLimits };
  const limiters = {
    read: createSharedLimiter(deps.sharedLimits, 'adminRead', limits.read, WINDOW_MS),
    write: createSharedLimiter(deps.sharedLimits, 'adminWrite', limits.write, WINDOW_MS),
    elevate: createRateLimiter(limits.elevate, ELEVATE_WINDOW_MS),
  };
  const metricsOf = () => deps.metrics ?? metricsService();
  const cachesOf = () => deps.cacheAdmin ?? platform().cacheAdmin;
  const metaAdminOf = () => deps.metaAdmin ?? platform().metaAdmin;

  const router = newApp();
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  router.use('*', async (c, next) => {
    if (c.req.method !== 'OPTIONS') {
      const kind = c.req.method === 'GET' || c.req.method === 'HEAD' ? 'read' : 'write';
      const verdict = await limiters[kind](c.get('ip') ?? 'inconnu');
      if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    }
    await next();
  });

  async function owner(c: Ctx): Promise<Session> {
    const session = await sessionOf(users(), c);
    assertNotLocked(session);
    if (!session.account.isOwner) throw new UserApiError(403, 'owner_only');
    const profileId = c.req.header('x-profile-id');
    if (profileId === undefined) throw new UserApiError(403, 'admin_profile_required');
    const profile = await users().findProfile(session.account.id, profileId);
    if (profile === undefined) throw new UserApiError(403, 'profile_invalid');
    if (profile.isKid) throw new UserApiError(403, 'kid_profile');
    if ((await admin().adminProfileId()) !== profile.id) throw new UserApiError(403, 'admin_profile_required');
    assertUnlocked(c, session, profile, deps.secret);
    return session;
  }

  function elevated(c: Ctx, session: Session): void {
    const verdict = verifyElevation(c.req.header('x-admin-elevation'), { accountId: session.account.id, sessionHash: session.tokenHash }, Date.now(), deps.secret);
    if (verdict === 'expired') throw new UserApiError(403, 'elevation_expired');
    if (verdict !== 'ok') throw new UserApiError(403, 'elevation_required');
  }

  const audit = async (session: Session, action: string, target: string | null, detail: Record<string, unknown> | null = null): Promise<void> => {
    await admin().addAudit({ at: nowIso(), actorId: session.account.id, actor: session.account.username, action, target, detail });
  };

  async function targetAccount(c: Ctx) {
    const id = parseWith(accountIdParam, c.req.param('id'));
    const target = await admin().accountById(id);
    if (target === undefined) throw new UserApiError(404, 'account_not_found');
    return target;
  }

  router.get('/me', async (c) => {
    const { account } = await owner(c);
    return sendJson(c, { account: { id: account.id, username: account.username }, elevationTtlSec: ELEVATION_TTL_MS / 1000 });
  });

  router.put('/admin-profile', async (c) => {
    const session = await owner(c);
    const body = c.get('body') as { profileId?: unknown } | undefined;
    const target = typeof body?.profileId === 'string' ? body.profileId : '';
    const profile = await users().findProfile(session.account.id, target);
    if (profile === undefined) throw new UserApiError(404, 'profile_not_found');
    if (profile.isKid) throw new UserApiError(403, 'kid_profile');
    await audit(session, 'admin.profile', profile.name);
    await admin().setAdminProfileId(profile.id);
    return sendJson(c, { adminProfileId: profile.id });
  });

  router.post('/elevate', async (c) => {
    const session = await owner(c);
    const body = parseWith(elevateBody, c.get('body'));
    const key = `elevate:${session.account.id}`;
    const allowed = deps.authLimiter !== undefined ? await deps.authLimiter.byUsername(key) : limiters.elevate(key).allowed;
    if (!allowed) throw new UserApiError(429, 'rate_limited', undefined, deps.authLimiter?.retryAfterSec ?? 60);
    const record = await users().accountRecordById(session.account.id);
    if (record === undefined || !(await verifySecret(body.password, record.passwordHash))) {
      await audit(session, 'elevate.failed', session.account.username);
      throw new UserApiError(403, 'invalid_password');
    }
    await audit(session, 'elevate', session.account.username);
    return sendJson(c, signElevation({ accountId: session.account.id, sessionHash: session.tokenHash }, Date.now(), deps.secret));
  });

  router.get('/accounts', async (c) => {
    await owner(c);
    const query = parseWith(accountListQuery, queryParams(c));
    return sendJson(c, await admin().listAccounts(query));
  });

  router.get('/accounts/export', async (c) => {
    const session = await owner(c);
    const query = parseWith(accountExportQuery, queryParams(c));
    await audit(session, 'account.export', null, { filter: query.filter, q: query.q ?? null });
    return sendJson(c, await admin().exportAccounts(query, ACCOUNTS_EXPORT_MAX));
  });

  router.post('/accounts/bulk', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const body = parseWith(bulkAccountsBody, c.get('body'));
    const ids = [...new Set(body.ids)];
    await audit(session, 'account.bulk', null, {
      action: body.action,
      count: ids.length,
      ...(body.quota === undefined ? {} : { quota: body.quota }),
      ...(body.delta === undefined ? {} : { delta: body.delta }),
      accountIds: ids,
    });
    let done = 0;
    const failed: { id: string; error: string }[] = [];
    const skipped: { id: string; reason: 'owner' }[] = [];
    for (const id of ids) {
      const target = await admin().accountById(id);
      if (target === undefined) {
        failed.push({ id, error: 'account_not_found' });
        continue;
      }
      if (target.isOwner || target.id === session.account.id) {
        skipped.push({ id, reason: 'owner' });
        continue;
      }
      if (body.action === 'suspend') {
        await admin().setSuspended(target.id, true, nowIso());
      } else if (body.action === 'revoke-sessions') {
        await users().deleteAllSessions(target.id);
      } else {
        const quota = body.quota ?? target.inviteQuota + (body.delta ?? 0);
        if (quota < 0 || quota > MAX_INVITE_QUOTA) {
          failed.push({ id, error: 'quota_out_of_range' });
          continue;
        }
        await admin().setInviteQuota(target.id, quota);
      }
      done += 1;
    }
    return sendJson(c, { done, failed, skipped });
  });

  router.get('/online', async (c) => {
    await owner(c);
    return sendJson(c, { accounts: await admin().onlineAccounts() });
  });

  router.get('/referrals', async (c) => {
    await owner(c);
    return sendJson(c, await admin().referralTree());
  });

  router.get('/accounts/:id', async (c) => {
    await owner(c);
    const id = parseWith(accountIdParam, c.req.param('id'));
    const detail = await admin().accountDetail(id);
    if (detail === undefined) throw new UserApiError(404, 'account_not_found');
    return sendJson(c, detail);
  });

  router.get('/accounts/:id/timeline', async (c) => {
    await owner(c);
    const id = parseWith(accountIdParam, c.req.param('id'));
    const { limit } = parseWith(timelineQuery, queryParams(c));
    const events = await admin().accountTimeline(id, limit);
    if (events === undefined) throw new UserApiError(404, 'account_not_found');
    return sendJson(c, { events });
  });

  router.put('/accounts/:id/invite-quota', async (c) => {
    const session = await owner(c);
    const target = await targetAccount(c);
    const { quota } = parseWith(inviteQuotaBody, c.get('body'));
    await audit(session, 'account.invite_quota', target.username, { accountId: target.id, from: target.inviteQuota, to: quota });
    await admin().setInviteQuota(target.id, quota);
    return sendJson(c, { id: target.id, username: target.username, quota });
  });

  router.post('/accounts/:id/suspend', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const target = await targetAccount(c);
    if (target.isOwner || target.id === session.account.id) throw new UserApiError(403, 'cannot_target_owner');
    await audit(session, 'account.suspend', target.username, { accountId: target.id });
    await admin().setSuspended(target.id, true, nowIso());
    return sendJson(c, { id: target.id, username: target.username, status: 'suspended' });
  });

  router.post('/accounts/:id/reactivate', async (c) => {
    const session = await owner(c);
    const target = await targetAccount(c);
    await audit(session, 'account.reactivate', target.username, { accountId: target.id });
    await admin().setSuspended(target.id, false, nowIso());
    return sendJson(c, { id: target.id, username: target.username, status: 'active' });
  });

  router.post('/accounts/:id/revoke-sessions', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const target = await targetAccount(c);
    await audit(session, 'account.revoke_sessions', target.username, { accountId: target.id });
    await users().deleteAllSessions(target.id);
    return sendEmpty(c, 204);
  });

  router.delete('/accounts/:id/sessions/:sid', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const target = await targetAccount(c);
    const sessionId = parseWith(sessionIdParam, c.req.param('sid'));
    if (!(await admin().hasSession(target.id, sessionId))) throw new UserApiError(404, 'session_not_found');
    await audit(session, 'account.session.revoke', target.username, { accountId: target.id, sessionId });
    await admin().revokeSession(target.id, sessionId);
    return sendEmpty(c, 204);
  });

  router.delete('/accounts/:id', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const target = await targetAccount(c);
    if (target.isOwner || target.id === session.account.id) throw new UserApiError(403, 'cannot_target_owner');
    await audit(session, 'account.delete', target.username, { accountId: target.id });
    if (party !== undefined) {
      for (const roomId of await admin().roomIdsOfHost(target.id)) {
        try {
          await party.room(roomId).close(null);
        } catch {
        }
      }
    }
    await users().deleteAccount(target.id);
    return sendEmpty(c, 204);
  });

  router.post('/accounts/:id/reset-link', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const target = await targetAccount(c);
    const token = generateSessionToken();
    const now = Date.now();
    const expiresAt = new Date(now + RESET_TTL_MS).toISOString();
    await audit(session, 'account.reset_link', target.username, { accountId: target.id });
    await admin().createPasswordReset(target.id, hashSessionToken(token), new Date(now).toISOString(), expiresAt);
    const base = (runtimeEnv().get('LASTADDON_PUBLIC_URL') ?? new URL(c.req.url).origin).replace(/\/+$/, '');
    return sendJson(c, { token, expiresAt, url: `${base}/reset-password?token=${token}` }, 201);
  });

  router.get('/invites', async (c) => {
    await owner(c);
    const { status, limit } = parseWith(inviteListQuery, queryParams(c));
    return sendJson(c, { invites: await admin().listInvites({ status, limit }) });
  });

  router.post('/invites', async (c) => {
    const session = await owner(c);
    const invite = await backend.social().createSystemInvite(nowIso());
    await audit(session, 'invite.create', null, { inviteId: invite.id });
    const base = (runtimeEnv().get('LASTADDON_PUBLIC_URL') ?? new URL(c.req.url).origin).replace(/\/+$/, '');
    return sendJson(c, { id: invite.id, code: invite.code, url: `${base}/?invite=${encodeURIComponent(invite.code)}` }, 201);
  });

  router.delete('/invites/:id', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const id = parseWith(inviteIdParam, c.req.param('id'));
    const invite = await admin().inviteById(id);
    if (invite === undefined) throw new UserApiError(404, 'invite_not_found');
    if (invite.status !== 'active') throw new UserApiError(409, 'invite_not_active');
    await audit(session, 'invite.revoke', invite.ownerUsername, { inviteId: id, ownerId: invite.ownerId });
    if (!(await admin().revokeInvite(id, nowIso()))) throw new UserApiError(409, 'invite_not_active');
    return sendEmpty(c, 204);
  });

  router.get('/beta/keys', async (c) => {
    await owner(c);
    return sendJson(c, { keys: await admin().listBetaKeys(Date.now()), waiting: await admin().betaWaitlistCount() });
  });

  router.delete('/beta/keys/:emailKey', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const emailKey = parseWith(betaEmailKeyParam, c.req.param('emailKey'));
    await audit(session, 'beta.key.delete', null, { email: emailKey });
    if (!(await admin().deleteBetaKey(emailKey))) throw new UserApiError(404, 'beta_key_not_found');
    afterBetaResponse(c, drainBetaWaitlist(deps, backend.users(), new URL(c.req.url).origin));
    return sendEmpty(c, 204);
  });

  router.get('/settings', async (c) => {
    await owner(c);
    return sendJson(c, withBetaStock(await admin().getSettings()));
  });

  router.put('/settings', async (c) => {
    const session = await owner(c);
    const patch = parseWith(settingsPatch, c.get('body'));
    const before = await admin().getSettings();
    if (patch.maintenance?.enabled === true && !before.maintenance.enabled) elevated(c, session);
    await audit(session, 'settings.update', null, {
      ...(patch.inviteDefaultQuota === undefined ? {} : { inviteDefaultQuota: patch.inviteDefaultQuota }),
      ...(patch.invitesOpen === undefined ? {} : { invitesOpen: patch.invitesOpen }),
      ...(patch.betaKeyStock === undefined ? {} : { betaKeyStock: patch.betaKeyStock }),
      ...(patch.maintenance === undefined ? {} : { maintenance: patch.maintenance.enabled }),
    });
    const next = await admin().updateSettings(patch);
    maintenance.set(next.maintenance);
    if (patch.betaKeyStock !== undefined) afterBetaResponse(c, drainBetaWaitlist(deps, backend.users(), new URL(c.req.url).origin));
    return sendJson(c, withBetaStock(next));
  });

  router.get('/metrics', async (c) => {
    await owner(c);
    const service = metricsOf();
    if (service === undefined) throw new UserApiError(501, 'metrics_unavailable');
    const { range } = parseWith(metricsQuery, queryParams(c));
    return sendJson(c, await service.report(range));
  });

  router.get('/caches', async (c) => {
    await owner(c);
    const caches = cachesOf();
    if (caches === undefined) throw new UserApiError(501, 'cache_admin_unavailable');
    const { range } = parseWith(cacheQuery, queryParams(c));
    const [stats, report] = await Promise.all([caches.stats(), metricsOf()?.report(range)]);
    const rates = new Map((report?.caches ?? []).map((entry) => [entry.prefix, entry]));
    return sendJson(c, {
      range,
      caches: stats.map((stat) => {
        const rate = rates.get(stat.prefix);
        return { ...stat, hits: rate?.hits ?? 0, misses: rate?.misses ?? 0, hitRate: rate?.hitRate ?? null };
      }),
    });
  });

  router.get('/caches/purges', async (c) => {
    await owner(c);
    const caches = cachesOf();
    if (caches === undefined) throw new UserApiError(501, 'cache_admin_unavailable');
    return sendJson(c, { jobs: await caches.listPurgeJobs() });
  });

  router.get('/caches/purges/:id', async (c) => {
    await owner(c);
    const caches = cachesOf();
    if (caches === undefined) throw new UserApiError(501, 'cache_admin_unavailable');
    const job = await caches.getPurgeJob(parseWith(purgeIdParam, c.req.param('id')));
    if (job === undefined) throw new UserApiError(404, 'purge_not_found');
    return sendJson(c, job);
  });

  router.post('/caches/:prefix/purge', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const caches = cachesOf();
    if (caches === undefined) throw new UserApiError(501, 'cache_admin_unavailable');
    const prefix = c.req.param('prefix');
    if (!isCachePrefix(prefix)) throw new UserApiError(404, 'unknown_cache');
    await audit(session, 'cache.purge', prefix);
    return sendJson(c, await caches.startPurge(prefix), 202);
  });

  router.delete('/meta/:type/:id', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    const metaAdmin = metaAdminOf();
    if (metaAdmin === undefined) throw new UserApiError(501, 'meta_admin_unavailable');
    const { type, id } = parseWith(fichePathParams, { type: c.req.param('type'), id: c.req.param('id') });
    await audit(session, 'meta.delete', `${type}/${id}`);
    return sendJson(c, { deleted: await metaAdmin.deleteFiche(type === 'movie' ? 'movie' : 'tv', id) });
  });

  router.get('/tv', async (c) => {
    await owner(c);
    if (deps.tvAdmin === undefined) throw new UserApiError(501, 'tv_admin_unavailable');
    return sendJson(c, { lastCron: await deps.tvAdmin.lastCron() });
  });

  router.post('/tv/rerun', async (c) => {
    const session = await owner(c);
    if (deps.tvAdmin === undefined) throw new UserApiError(501, 'tv_admin_unavailable');
    await audit(session, 'tv.rerun', null);
    await deps.tvAdmin.rerun();
    return sendJson(c, { ok: true }, 202);
  });

  async function probeRegisteredRooms(backend: PartyBackend): Promise<{ room: RegisteredRoom; info: RoomInfo | null }[]> {
    const registered = await admin().listRegisteredRooms(ROOMS_LISTED);
    const probed: { room: RegisteredRoom; info: RoomInfo | null }[] = [];
    for (let start = 0; start < registered.length; start += ROOM_PARALLEL) {
      const slice = registered.slice(start, start + ROOM_PARALLEL);
      const infos = await Promise.all(slice.map((room) => backend.room(room.id).info().catch(() => null)));
      for (const [index, room] of slice.entries()) probed.push({ room, info: infos[index] ?? null });
    }
    return probed;
  }

  router.get('/party/rooms', async (c) => {
    await owner(c);
    if (party === undefined) throw new UserApiError(501, 'party_unavailable');
    const rooms = (await probeRegisteredRooms(party)).flatMap(({ room, info }) =>
      info === null
        ? []
        : [
            {
              id: room.id,
              host: room.host,
              visibility: room.visibility,
              title: room.title,
              mediaType: room.mediaType,
              createdAt: room.createdAt,
              participants: info.participants,
              maxParticipants: info.maxParticipants,
            },
          ],
    );
    return sendJson(c, { rooms });
  });

  router.post('/party/rooms/prune', async (c) => {
    await owner(c);
    if (party === undefined) throw new UserApiError(501, 'party_unavailable');
    let removed = 0;
    for (const { room, info } of await probeRegisteredRooms(party)) {
      if (info !== null) continue;
      await admin().deleteRegisteredRoom(room.id);
      removed++;
    }
    return sendJson(c, { removed });
  });

  router.delete('/party/rooms/:id', async (c) => {
    const session = await owner(c);
    elevated(c, session);
    if (party === undefined) throw new UserApiError(501, 'party_unavailable');
    const id = parseWith(roomIdParam, c.req.param('id'));
    await audit(session, 'party.close_room', id);
    const result = await party.room(id).close(null);
    await admin().deleteRegisteredRoom(id);
    if (result === 'not_found') throw new UserApiError(404, 'room_not_found');
    return sendEmpty(c, 204);
  });

  router.get('/party/reports', async (c) => {
    await owner(c);
    const { status, limit } = parseWith(reportListQuery, queryParams(c));
    return sendJson(c, { reports: await admin().listReports(status, limit) });
  });

  router.post('/party/reports/:id/action', async (c) => {
    const session = await owner(c);
    const id = parseWith(reportIdParam, c.req.param('id'));
    const { action } = parseWith(reportActionBody, c.get('body'));
    if (action === 'suspend') elevated(c, session);
    const report = await admin().reportById(id);
    if (report === undefined) throw new UserApiError(404, 'report_not_found');
    if (report.status !== 'open') throw new UserApiError(409, 'report_closed');
    if (action === 'ignore') {
      await audit(session, 'report.ignore', report.against, { reportId: id });
      await admin().resolveReport(id, 'ignored', nowIso());
    } else if (action === 'delete') {
      await audit(session, 'report.delete_message', report.against, { reportId: id, roomId: report.roomId });
      if (party !== undefined) await party.room(report.roomId).deleteMessage(report.messageId).catch(() => 'not_found' as const);
      await admin().resolveReport(id, 'deleted', nowIso());
    } else {
      if (report.againstId === null) throw new UserApiError(409, 'author_unknown');
      const author = await admin().accountById(report.againstId);
      if (author === undefined) throw new UserApiError(404, 'account_not_found');
      if (author.isOwner) throw new UserApiError(403, 'cannot_target_owner');
      await audit(session, 'report.suspend_author', author.username, { reportId: id, accountId: author.id });
      await admin().setSuspended(author.id, true, nowIso());
      await admin().resolveReport(id, 'suspended', nowIso());
    }
    return sendJson(c, { id, status: action === 'ignore' ? 'ignored' : action === 'delete' ? 'deleted' : 'suspended' });
  });

  router.get('/audit', async (c) => {
    await owner(c);
    const query = parseWith(auditQuery, queryParams(c));
    return sendJson(c, await admin().listAudit(query));
  });

  registerAnnouncementAdminRoutes(router, { owner, elevated, audit, admin });
  const servicesEnv = () => serverServicesEnv(deps.secret, users());
  const serverKeys = () => getServerServices(servicesEnv());
  registerOpsRoutes(router, { deps, owner, elevated, audit, metrics: metricsOf, caches: cachesOf, serverKeys });
  registerControlRoutes(router, { deps, owner, admin, metrics: metricsOf, caches: cachesOf, party, serverKeys });
  registerServicesRoutes(router, { deps, owner, elevated, audit, users, admin, servicesEnv });
  registerRecoAdminRoutes(router, { owner, reco: () => backend.reco() });

  router.all('*', () => {
    throw new UserApiError(404, 'not_found');
  });
  router.onError(userErrorHandler);
  app.route(ADMIN_MOUNT, router);
}
