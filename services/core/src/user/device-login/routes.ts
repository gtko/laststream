import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AppDeps } from '../../deps.js';
import type { App, Ctx } from '../../http/app-env.js';
import { sendEmpty, sendJson } from '../../http/respond.js';
import { createSharedLimiter } from '../../rate-limit-shared.js';
import { generateSessionToken, hashSessionToken } from '../crypto.js';
import type { UserBackend } from '../repo.js';
import { nowIso, SESSION_TTL_MS, sessionOf } from '../session.js';
import { deviceLabel } from '../session-device.js';
import { parseWith, UserApiError } from '../validation.js';
import { codeFromBytes, CODE_LENGTH, deviceName, formatCode, normalizeCode, POLL_INTERVAL_SEC, REQUEST_TTL_MS, stateOf } from './core.js';

/** Secret d'interrogation de l'appareil : même forme qu'un jeton de session (43 caractères base64url). */
const POLL = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const CODE = z.string().min(CODE_LENGTH).max(20);
const startSchema = z.object({ name: z.string().max(60).optional() });
const pollSchema = z.object({ poll: POLL });
const codeSchema = z.object({ code: CODE });

/** Essais par minute et par IP sur les routes qui touchent un code. */
const SENSITIVE_PER_MINUTE = 10;

const iso = (ms: number): string => new Date(ms).toISOString();

/** Code lu dans une requête, ramené à sa forme canonique ; 404 s'il ne peut pas exister. */
function canonical(raw: string): string {
  const code = normalizeCode(raw);
  if (code === null) throw new UserApiError(404, 'code_invalid');
  return code;
}

/**
 * Connexion d'un appareil par QR code, façon Steam (montée sous /user par routes.ts) :
 * - POST /device-login (sans compte) : l'appareil ouvre une demande ; il reçoit le code à afficher et son secret ;
 * - GET /device-login/code/:code, POST /device-login/approve, POST /device-login/deny (session) : le téléphone voit
 *   quel appareil demande, puis valide ou refuse ;
 * - POST /device-login/poll (sans compte) : l'appareil interroge avec son secret ; une fois validée, il reçoit sa propre
 *   session (verrouillée sur le même profil invité que le téléphone, le cas échéant) ;
 * - POST /device-login/cancel (sans compte) : l'appareil abandonne sa demande.
 * Création, lecture du code, validation et refus : 10 par minute et par IP (un code se devine par essais).
 */
export function registerDeviceLoginRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const store = () => backend.deviceLogin();
  const limiter = createSharedLimiter(deps.sharedLimits, 'userSensitive', SENSITIVE_PER_MINUTE, 60_000);
  const limited = async (c: Ctx): Promise<void> => {
    const verdict = await limiter(c.get('ip') ?? 'inconnu');
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
  };

  router.post('/device-login', async (c) => {
    await limited(c);
    const body = parseWith(startSchema, c.get('body') ?? {});
    const now = Date.now();
    const code = codeFromBytes(crypto.getRandomValues(new Uint8Array(CODE_LENGTH)));
    const poll = generateSessionToken();
    const expiresAt = now + REQUEST_TTL_MS;
    const given = body.name?.trim();
    const device = given !== undefined && given !== '' ? given : deviceLabel(c.req.header('user-agent'));
    const created = await store().createRequest({ id: randomUUID(), codeHash: hashSessionToken(code), pollHash: hashSessionToken(poll), device, now, expiresAt });
    if (!created) throw new UserApiError(503, 'busy', undefined, 60);
    return sendJson(c, { code: formatCode(code), poll, expiresAt: iso(expiresAt), interval: POLL_INTERVAL_SEC }, 201);
  });

  router.get('/device-login/code/:code', async (c) => {
    await limited(c);
    await sessionOf(backend.users(), c);
    const found = await store().findByCode(hashSessionToken(canonical(c.req.param('code'))));
    if (found === undefined) throw new UserApiError(404, 'code_invalid');
    const state = stateOf(found, Date.now());
    if (state === 'expired') throw new UserApiError(410, 'code_expired');
    return sendJson(c, { device: deviceName(found.device), state, expiresAt: iso(found.expiresAt) });
  });

  router.post('/device-login/approve', async (c) => {
    await limited(c);
    const session = await sessionOf(backend.users(), c);
    const { code } = parseWith(codeSchema, c.get('body'));
    const result = await store().approveRequest(hashSessionToken(canonical(code)), session.account.id, session.lockedProfileId, Date.now());
    if (result === 'unknown') throw new UserApiError(404, 'code_invalid');
    if (result === 'expired') throw new UserApiError(410, 'code_expired');
    if (result === 'already') throw new UserApiError(409, 'code_used');
    return sendEmpty(c, 204);
  });

  router.post('/device-login/deny', async (c) => {
    await limited(c);
    await sessionOf(backend.users(), c);
    const { code } = parseWith(codeSchema, c.get('body'));
    await store().denyRequest(hashSessionToken(canonical(code)));
    return sendEmpty(c, 204);
  });

  router.post('/device-login/poll', async (c) => {
    const { poll } = parseWith(pollSchema, c.get('body'));
    const taken = await store().takeRequest(hashSessionToken(poll));
    if (!taken.found) throw new UserApiError(404, 'code_invalid');
    const state = stateOf(taken, Date.now());
    if (state === 'expired') throw new UserApiError(410, 'code_expired');
    if (taken.accountId === null) return sendJson(c, { status: 'pending' });
    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await backend.users().startSession(taken.accountId, hashSessionToken(token), nowIso(), expiresAt, c.req.header('user-agent'), taken.profileId);
    return sendJson(c, { status: 'approved', token, expiresAt, profileId: taken.profileId });
  });

  router.post('/device-login/cancel', async (c) => {
    const { poll } = parseWith(pollSchema, c.get('body'));
    await store().cancelRequest(hashSessionToken(poll));
    return sendEmpty(c, 204);
  });
}
