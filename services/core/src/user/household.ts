import { randomBytes } from 'node:crypto';

export type HouseholdTtlHours = 24 | 72 | 168;
export const HOUSEHOLD_DEFAULT_TTL_HOURS: HouseholdTtlHours = 72;

const HOUSEHOLD_LIST_DAYS = 30;

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const householdTtlMs = (ttlHours: HouseholdTtlHours): number => ttlHours * HOUR_MS;
export const householdListSinceMs = (now: number): number => now - HOUSEHOLD_LIST_DAYS * DAY_MS;

export function generateHouseholdToken(): string {
  return randomBytes(32).toString('base64url');
}

export function generateHouseholdId(): string {
  return randomBytes(9).toString('base64url');
}

export const HOUSEHOLD_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type HouseholdState = 'pending' | 'used' | 'expired' | 'revoked';

export type HouseholdCheckState = 'ok' | 'expired' | 'used' | 'revoked' | 'unknown';

export interface HouseholdTimes {
  expiresAt: number;
  usedAt: number | null;
  revokedAt: number | null;
}

export function householdStateOf(link: HouseholdTimes, now: number): HouseholdState {
  if (link.usedAt !== null) return 'used';
  if (link.revokedAt !== null) return 'revoked';
  if (link.expiresAt <= now) return 'expired';
  return 'pending';
}

export function householdCheckStateOf(link: HouseholdTimes, now: number): Exclude<HouseholdCheckState, 'unknown'> {
  const state = householdStateOf(link, now);
  return state === 'pending' ? 'ok' : state;
}

export interface HouseholdInviteWrite {
  id: string;
  tokenHash: string;
  accountId: string;
  profileId: string;
  createdByProfile: string;
  createdAt: number;
  expiresAt: number;
}

export type HouseholdCreateResult = { ok: true } | { ok: false; reason: 'profile_has_login' };

export interface HouseholdInviteRow extends HouseholdTimes {
  id: string;
  profileId: string;
  profileName: string;
  createdAt: number;
}

export interface HouseholdInviteView extends HouseholdTimes {
  id: string;
  accountId: string;
  profileId: string;
  profileName: string;
  profileAvatar: string | null;
  profileAvatarColor: string;
  createdByProfile: string | null;
  inviterName: string | null;
  inviterAvatar: string | null;
  inviterAvatarColor: string | null;
}

export type HouseholdRedeemResult =
  | { ok: true; accountId: string; profileId: string }
  | { ok: false; reason: 'unknown' | 'used' | 'revoked' | 'expired' | 'login_taken' | 'account_suspended' };

export interface HouseholdRedeemInput {
  tokenHash: string;
  login: string;
  passwordHash: string;
  name: string | null;
  sessionHash: string;
  now: number;
  sessionExpiresAt: string;
  userAgent?: string | null;
}

export interface ProfileLoginRecord {
  login: string;
  passwordHash: string;
  accountId: string;
  profileId: string;
  isOwner: boolean;
  suspended: boolean;
}
