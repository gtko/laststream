import { accessReason, EMPTY_BILLING, isAccessExempt } from '../billing/access.js';
import { billingConfig } from '../billing/config.js';
import type { Ctx } from '../http/app-env.js';
import { hashSessionToken, verifyProfileToken } from './crypto.js';
import type { UserRepo } from './repo.js';
import type { Account, ProfileRecord, SessionAccess } from './store.js';
import { UserApiError } from './validation.js';

export const nowIso = (): string => new Date().toISOString();

export const SESSION_TTL_MS = 180 * 24 * 3600 * 1000;

function bearerToken(c: Ctx): string | undefined {
  const match = /^bearer\s+([A-Za-z0-9_-]{20,128})$/i.exec(c.req.header('authorization') ?? '');
  return match?.[1];
}

export interface Session {
  tokenHash: string;
  account: Account;
  lockedProfileId: string | null;
  access: SessionAccess;
}

export async function sessionOf(store: UserRepo, c: Ctx): Promise<Session> {
  const token = bearerToken(c);
  if (token === undefined) throw new UserApiError(401, 'unauthorized');
  const tokenHash = hashSessionToken(token);
  const found = await store.accountForSession(tokenHash, nowIso());
  if (found === undefined) throw new UserApiError(401, 'unauthorized');
  const { lockedProfileId, access, ...account } = found;
  const config = billingConfig();
  if (config !== undefined && !isAccessExempt(c.req.method, c.req.path)) {
    const reason = accessReason(config, account.isOwner, { ...EMPTY_BILLING, ...access }, Date.now());
    if (reason === null) throw new UserApiError(402, 'subscription_required');
  }
  return { tokenHash, account, lockedProfileId, access };
}

export function assertNotLocked(session: Session): void {
  if (session.lockedProfileId !== null) throw new UserApiError(403, 'profile_locked');
}

export function assertProfileAccess(session: Session, profileId: string): void {
  if (session.lockedProfileId !== null && session.lockedProfileId !== profileId) throw new UserApiError(403, 'profile_locked');
}

export async function profileOf(store: UserRepo, account: Account, c: Ctx): Promise<ProfileRecord> {
  const profile = await store.findProfile(account.id, String(c.req.param('id')));
  if (profile === undefined) throw new UserApiError(404, 'profile_not_found');
  return profile;
}

export interface Scope extends Session {
  profile: ProfileRecord;
}

export function assertUnlocked(c: Ctx, session: Session, profile: ProfileRecord, secret: string): void {
  if (!profile.hasPin) return;
  const token = c.req.header('x-profile-token');
  const valid =
    token !== undefined &&
    verifyProfileToken(
      token,
      { accountId: session.account.id, profileId: profile.id, sessionHash: session.tokenHash, pinVersion: profile.pinVersion },
      Date.now(),
      secret,
    );
  if (!valid) throw new UserApiError(403, 'pin_required');
}

export async function scopeOf(store: UserRepo, c: Ctx, secret: string, unlock: boolean): Promise<Scope> {
  const session = await sessionOf(store, c);
  assertProfileAccess(session, String(c.req.param('id')));
  const profile = await profileOf(store, session.account, c);
  if (unlock && session.lockedProfileId === null) assertUnlocked(c, session, profile, secret);
  return { ...session, profile };
}
