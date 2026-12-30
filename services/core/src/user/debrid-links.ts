import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';
import type { App, Ctx } from '../http/app-env.js';
import { queryParams, sendJson } from '../http/respond.js';
import type { AppDeps } from '../deps.js';
import { decryptJson, encryptJson } from '../config/codec.js';
import { platform } from '../platform/index.js';
import type { KvCache } from '../platform/types.js';
import { createRateLimiter } from '../rate-limit.js';
import { safeEqual } from './crypto.js';
import type { UserBackend, UserRepo } from './repo.js';
import { sessionOf } from './session.js';
import { parseWith, UserApiError } from './validation.js';
import type { Account } from './store.js';

export const DEBRID_LINK_NAMESPACE = 'dl';
export const DEBRID_LINK_DEFAULT_TTL_MS = 3 * 3600_000;
export const DEBRID_LINK_MAX_TTL_MS = 24 * 3600_000;
export const DEBRID_LINK_PUTS_PER_MINUTE = 30;
const LINK_PURPOSE = 'debrid-link';
const IP_HMAC_PURPOSE = 'debrid-link-ip';
const URL_MAX_LENGTH = 4096;
const IP_PATTERN = /^[0-9A-Fa-f:.]{2,64}$/;

const sourceKeySchema = z
  .string()
  .min(8)
  .max(256)
  .regex(/^[A-Za-z0-9:._-]+$/);

const linkUrlSchema = z
  .string()
  .min(1)
  .max(URL_MAX_LENGTH)
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === 'https:' || protocol === 'http:';
    } catch {
      return false;
    }
  });

const putSchema = z.object({
  sourceKey: sourceKeySchema,
  url: linkUrlSchema,
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});

const getQuerySchema = z.object({ sourceKey: sourceKeySchema });

const storedSchema = z.object({ url: z.string(), expiresAt: z.string(), ipHash: z.string() });
type StoredLink = z.infer<typeof storedSchema>;

function clientIpOf(c: Ctx): string | undefined {
  const fromEdge = platform().capabilities.sharedState ? c.req.header('cf-connecting-ip')?.trim() : undefined;
  const ip = fromEdge !== undefined && fromEdge !== '' ? fromEdge : c.get('ip');
  return ip !== undefined && IP_PATTERN.test(ip) ? ip : undefined;
}

function ipDigest(secret: string, ip: string): string {
  return createHmac('sha256', secret).update(`${IP_HMAC_PURPOSE}\0${ip}`, 'utf8').digest('base64url');
}

function storageKey(accountId: string, sourceKey: string): string {
  return `${accountId}:${createHash('sha256').update(sourceKey, 'utf8').digest('hex')}`;
}

function openLink(raw: string, secret: string, accountId: string): StoredLink | undefined {
  try {
    const parsed = storedSchema.safeParse(decryptJson(raw, secret, `${LINK_PURPOSE}:${accountId}`));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

async function assertActorOf(users: UserRepo, account: Account, c: Ctx): Promise<void> {
  const actor = c.req.header('x-profile-id');
  if (actor !== undefined && (await users.findProfile(account.id, actor)) === undefined) throw new UserApiError(404, 'profile_not_found');
}

export function registerDebridLinkRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  let store: KvCache | undefined;
  const links = (): KvCache => {
    store ??= platform().createKvCache(DEBRID_LINK_NAMESPACE);
    return store;
  };

  router.get('/debrid-links', async (c) => {
    const users = backend.users();
    const { account } = await sessionOf(users, c);
    await assertActorOf(users, account, c);
    const { sourceKey } = parseWith(getQuerySchema, queryParams(c));
    const notFound = (): UserApiError => new UserApiError(404, 'debrid_link_not_found');

    const ip = clientIpOf(c);
    if (ip === undefined) throw notFound();
    const raw = await links().get(storageKey(account.id, sourceKey));
    if (raw === undefined) throw notFound();
    const stored = openLink(raw, deps.secret, account.id);
    if (stored === undefined) throw notFound();
    if (Date.parse(stored.expiresAt) <= Date.now()) throw notFound();
    if (!safeEqual(stored.ipHash, ipDigest(deps.secret, ip))) throw notFound();
    return sendJson(c, { url: stored.url, expiresAt: stored.expiresAt });
  });

  const putLimit = createRateLimiter(DEBRID_LINK_PUTS_PER_MINUTE, 60_000);

  router.put('/debrid-links', async (c) => {
    const users = backend.users();
    const { account } = await sessionOf(users, c);
    const verdict = putLimit(account.id);
    if (!verdict.allowed) throw new UserApiError(429, 'rate_limited', undefined, verdict.retryAfterSec);
    await assertActorOf(users, account, c);
    const body = parseWith(putSchema, c.get('body'));
    const now = Date.now();
    if (body.expiresAt !== undefined && Date.parse(body.expiresAt) <= now) {
      throw new UserApiError(400, 'invalid_body', ['expiresAt:passe']);
    }
    const ip = clientIpOf(c);
    if (ip === undefined) throw new UserApiError(400, 'ip_unknown');

    const requested = body.expiresAt === undefined ? now + DEBRID_LINK_DEFAULT_TTL_MS : Date.parse(body.expiresAt);
    const expiresMs = Math.min(requested, now + DEBRID_LINK_MAX_TTL_MS);
    const record: StoredLink = { url: body.url, expiresAt: new Date(expiresMs).toISOString(), ipHash: ipDigest(deps.secret, ip) };
    const value = encryptJson(record, deps.secret, `${LINK_PURPOSE}:${account.id}`);
    await links().set(storageKey(account.id, body.sourceKey), value, Math.ceil((expiresMs - now) / 1000));
    return sendJson(c, { expiresAt: record.expiresAt });
  });

  router.delete('/debrid-links/:key', async (c) => {
    const users = backend.users();
    const { account } = await sessionOf(users, c);
    await assertActorOf(users, account, c);
    const { key } = parseWith(z.object({ key: sourceKeySchema }), { key: c.req.param('key') });
    await links().delete(storageKey(account.id, key));
    return sendJson(c, { ok: true });
  });
}
