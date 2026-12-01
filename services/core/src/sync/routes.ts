import { z } from 'zod';
import { decryptJson, encryptJson } from '../config/codec.js';
import { serverServicesEnv } from '../config/server-services.js';
import type { AppDeps } from '../deps.js';
import type { App, Ctx } from '../http/app-env.js';
import { sendEmpty, sendJson } from '../http/respond.js';
import type { UserBackend } from '../user/repo.js';
import { nowIso, scopeOf } from '../user/session.js';
import { parseWith, UserApiError } from '../user/validation.js';
import { openTokens, runTraktSync, sealTokens, servicesConfigured, SyncRunError, tokensOfTrakt, traktClient } from './run.js';
import { forgetNoLink } from './scrobble.js';
import type { TraktClient } from './trakt.js';
import { DEFAULT_SYNC_OPTIONS, parseOptions, type SyncService, viewOf } from './types.js';

/**
 * Synchro Trakt / Simkl par profil (LAST-1684), sous /user/profiles/:id/sync :
 *
 * - GET    /sync                         → état de chaque service (identifiants posés ? compte lié ?)
 * - POST   /sync/:service/device         → code à saisir sur le site du service (connexion par code, adaptée à la TV)
 * - POST   /sync/:service/device/poll    → { pending } : attente, refus, expiration, ou compte lié
 * - PATCH  /sync/:service                → options (historique, liste, scrobbling, reprises)
 * - POST   /sync/:service/run            → synchronise maintenant
 * - DELETE /sync/:service                → délie (et révoque le jeton chez le service)
 *
 * Les jetons et le secret de l'application restent sur le serveur ; le client ne voit que l'état.
 */

const SERVICE = z.enum(['trakt', 'simkl']);
const DEVICE_PURPOSE = 'sync-device';
const pollSchema = z.object({ pending: z.string().min(16).max(2048) });
const optionsSchema = z.object({
  options: z.object({ history: z.boolean(), watchlist: z.boolean(), scrobble: z.boolean(), playback: z.boolean() }).partial(),
});
const runSchema = z.object({ force: z.boolean().optional() }).optional();

/** Code d'erreur de synchro → statut HTTP. */
const RUN_STATUS: Record<SyncRunError['code'], number> = { not_configured: 503, reconnect: 409, busy: 409, unavailable: 502, not_linked: 404 };

export function registerSyncRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const users = () => backend.users();
  const env = () => serverServicesEnv(deps.secret, backend.users());
  const fetchFn = deps.fetch ?? globalThis.fetch;

  const serviceOf = (c: Ctx): SyncService => parseWith(SERVICE, c.req.param('service'));

  /** Client du service demandé ; Simkl arrive dans un second temps. */
  async function clientFor(service: SyncService): Promise<TraktClient> {
    if (service !== 'trakt') throw new UserApiError(501, 'sync_service_not_available');
    const client = await traktClient(env(), fetchFn);
    if (client === null) throw new UserApiError(503, 'sync_not_configured');
    return client;
  }

  router.get('/profiles/:id/sync', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, true);
    const configured = await servicesConfigured(env());
    const links = await users().syncLinks(profile.id);
    const out: Record<string, unknown> = {};
    for (const service of ['trakt', 'simkl'] as const) {
      const link = links.find((l) => l.service === service);
      out[service] = {
        // Simkl : identifiants acceptés dès maintenant, connexion livrée ensuite.
        available: service === 'trakt' && configured[service],
        configured: configured[service],
        link: link === undefined ? null : viewOf(link),
      };
    }
    return sendJson(c, { services: out });
  });

  router.post('/profiles/:id/sync/:service/device', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, true);
    const service = serviceOf(c);
    const client = await clientFor(service);
    let code;
    try {
      code = await client.deviceCode();
    } catch {
      throw new UserApiError(502, 'sync_unavailable');
    }
    const expiresAt = Date.now() + code.expires_in * 1000;
    const pending = encryptJson({ d: code.device_code, e: expiresAt }, deps.secret, `${DEVICE_PURPOSE}:${service}:${profile.id}`);
    return sendJson(c, {
      userCode: code.user_code,
      verificationUrl: code.verification_url,
      expiresAt: new Date(expiresAt).toISOString(),
      interval: code.interval,
      pending,
    });
  });

  router.post('/profiles/:id/sync/:service/device/poll', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, true);
    const service = serviceOf(c);
    const { pending } = parseWith(pollSchema, c.get('body'));
    let device: { d: string; e: number };
    try {
      const v = decryptJson(pending, deps.secret, `${DEVICE_PURPOSE}:${service}:${profile.id}`) as { d?: unknown; e?: unknown };
      if (typeof v?.d !== 'string' || typeof v.e !== 'number') throw new Error('forme');
      device = { d: v.d, e: v.e };
    } catch {
      throw new UserApiError(400, 'invalid_pending');
    }
    if (device.e < Date.now()) return sendJson(c, { status: 'expired' });
    const client = await clientFor(service);
    let poll;
    try {
      poll = await client.pollDevice(device.d);
    } catch {
      throw new UserApiError(502, 'sync_unavailable');
    }
    if (poll.status !== 'ok') return sendJson(c, { status: poll.status });
    const tokens = tokensOfTrakt(poll.tokens);
    const username = await client.username(tokens.access).catch(() => null);
    const previous = await users().syncLink(profile.id, service);
    const now = nowIso();
    await users().saveSyncLink({
      profileId: profile.id,
      service,
      sealed: sealTokens(tokens, service, profile.id, deps.secret),
      username,
      options: previous?.options ?? DEFAULT_SYNC_OPTIONS,
      now,
    });
    forgetNoLink(profile.id);
    const link = await users().syncLink(profile.id, service);
    return sendJson(c, { status: 'connected', link: link === undefined ? null : viewOf(link) });
  });

  router.patch('/profiles/:id/sync/:service', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, true);
    const service = serviceOf(c);
    const { options } = parseWith(optionsSchema, c.get('body'));
    const link = await users().syncLink(profile.id, service);
    if (link === undefined) throw new UserApiError(404, 'sync_not_linked');
    const next = parseOptions({ ...link.options, ...options });
    await users().patchSyncLink(profile.id, service, { options: next }, nowIso());
    forgetNoLink(profile.id);
    const saved = await users().syncLink(profile.id, service);
    return sendJson(c, { link: saved === undefined ? null : viewOf(saved) });
  });

  router.post('/profiles/:id/sync/:service/run', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, true);
    const service = serviceOf(c);
    const body = parseWith(runSchema, c.get('body'));
    const link = await users().syncLink(profile.id, service);
    if (link === undefined) throw new UserApiError(404, 'sync_not_linked');
    const client = await clientFor(service);
    try {
      const result = await runTraktSync(link, { users: users(), client, secret: deps.secret }, body?.force === true);
      const saved = await users().syncLink(profile.id, service);
      return sendJson(c, { ...result, link: saved === undefined ? null : viewOf(saved) });
    } catch (err) {
      if (err instanceof SyncRunError) throw new UserApiError(RUN_STATUS[err.code], `sync_${err.code}`);
      throw err;
    }
  });

  router.delete('/profiles/:id/sync/:service', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, true);
    const service = serviceOf(c);
    const link = await users().syncLink(profile.id, service);
    if (link === undefined) return sendEmpty(c, 204);
    await users().deleteSyncLink(profile.id, service);
    forgetNoLink(profile.id);
    // Révocation au mieux : le lien est déjà supprimé de notre côté.
    const tokens = openTokens(link.sealed, service, profile.id, deps.secret);
    if (tokens !== null && service === 'trakt') {
      const client = await traktClient(env(), fetchFn).catch(() => null);
      await client?.revoke(tokens.access).catch(() => undefined);
    }
    return sendEmpty(c, 204);
  });
}
