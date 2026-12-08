import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import { type App, newApp } from '../http/app-env.js';
import { sendJson } from '../http/respond.js';
import { createSharedLimiter } from '../rate-limit-shared.js';
import type { UserBackend } from '../user/repo.js';
import { userErrorHandler } from '../user/routes.js';
import { sessionOf } from '../user/session.js';
import { parseWith, UserApiError } from '../user/validation.js';
import type { RemoteBackend } from './backend.js';
import { newPairId, newToken } from './secrets.js';
import { cleanName, PAIR_ID } from './protocol.js';

const REMOTE_MOUNT = '/remote';
const WINDOW_MS = 60_000;

const claimSchema = z.object({ k: z.string().min(1).max(64), name: z.string().max(200).optional() });

/**
 * API de la télécommande (LAST-1690), montée sous /remote. Les appairages vivent dans des Durable Objects (Workers
 * seulement) : sans `remote`, toutes les routes répondent 501 `remote_unavailable`. La WebSocket (/remote/:id/ws) est
 * traitée à part, avant l'application (voir ws.ts).
 *
 * - POST /remote/pair (compte connecté) : l'écran ouvre un appairage, reçoit son identifiant et son jeton d'écran.
 * - POST /remote/:id/claim (sans compte) : le téléphone échange la clé du QR code (usage unique, 5 min) contre son jeton.
 */
export function registerRemoteRoutes(app: App, deps: AppDeps, backend: UserBackend, remote: RemoteBackend | undefined): void {
  const pairs = createSharedLimiter(deps.sharedLimits, 'remotePair', 10, WINDOW_MS);
  const claims = createSharedLimiter(deps.sharedLimits, 'remoteClaim', 10, WINDOW_MS);
  const router = newApp();
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  router.onError(userErrorHandler);
  if (remote === undefined) {
    router.all('*', () => {
      throw new UserApiError(501, 'remote_unavailable');
    });
    app.route(REMOTE_MOUNT, router);
    return;
  }

  router.post('/pair', async (c) => {
    const verdict = await pairs(c.get('ip') ?? 'inconnu');
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    const session = await sessionOf(backend.users(), c);
    const id = newPairId();
    const token = newToken();
    const created = await remote.room(id).init(session.account.id, token);
    if (created !== 'ok') throw new UserApiError(409, 'pair_exists');
    return sendJson(c, { id, token }, 201);
  });

  router.post('/:id/claim', async (c) => {
    const verdict = await claims(c.get('ip') ?? 'inconnu');
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    const id = c.req.param('id');
    if (!PAIR_ID.test(id)) throw new UserApiError(404, 'pair_not_found');
    const body = parseWith(claimSchema, c.get('body'));
    const result = await remote.room(id).claim(body.k, cleanName(body.name));
    if (result.ok) return sendJson(c, { rid: result.rid, token: result.token }, 201);
    if (result.reason === 'not_found') throw new UserApiError(404, 'pair_not_found');
    if (result.reason === 'full') throw new UserApiError(409, 'too_many_remotes');
    throw new UserApiError(410, result.reason === 'expired' ? 'code_expired' : 'code_invalid');
  });

  app.route(REMOTE_MOUNT, router);
}
