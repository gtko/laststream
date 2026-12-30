import { getSession } from './session';
import { call, UserApiError } from './userApi';

export type HouseholdTtlHours = 24 | 72 | 168;
type HouseholdInviteState = 'pending' | 'used' | 'expired' | 'revoked';
type HouseholdCheckState = 'ok' | 'expired' | 'used' | 'revoked' | 'unknown';

interface HouseholdPersonDto {
  name: string;
  avatar?: string | null;
}

export interface HouseholdInviteCreatedDto {
  id: string;
  token: string;
  expiresAt: string;
}

interface HouseholdInviteDto {
  id: string;
  profileId: string;
  profileName: string;
  createdAt: string;
  expiresAt: string;
  state: HouseholdInviteState;
  usedAt?: string | null;
}

export interface HouseholdInvitesDto {
  invites: HouseholdInviteDto[];
  linkedProfileIds?: string[];
}

export interface HouseholdCheckDto {
  state: HouseholdCheckState;
  inviter?: HouseholdPersonDto;
  profile?: HouseholdPersonDto;
  expiresAt?: string;
  backdrops: string[];
}

export interface HouseholdRedeemBody {
  token: string;
  login: string;
  password: string;
  name?: string;
}

export interface HouseholdRedeemedDto {
  token: string;
  expiresAt: string;
  profileId: string;
}

export type HouseholdErrorCode =
  | 'login_taken' | 'weak_password' | 'bad_login' | 'expired' | 'used' | 'revoked' | 'unknown'
  | 'profile_locked' | 'profile_has_login' | 'rate_limited' | 'network'
  | 'principal_profile' | 'kid_profile' | 'adult_profile_required' | 'pin_required' | 'invalid_body' | 'profile_not_found' | 'no_login';

const KNOWN_CODES: ReadonlySet<string> = new Set<string>([
  'login_taken', 'weak_password', 'bad_login', 'expired', 'used', 'revoked', 'unknown', 'profile_locked', 'profile_has_login', 'rate_limited', 'network',
  'principal_profile', 'kid_profile', 'adult_profile_required', 'pin_required', 'invalid_body', 'profile_not_found', 'no_login',
]);

export function householdErrorCode(err: unknown): HouseholdErrorCode | 'other' {
  if (!(err instanceof UserApiError)) return 'other';
  return KNOWN_CODES.has(err.code) ? (err.code as HouseholdErrorCode) : 'other';
}

const enc = encodeURIComponent;

export const createHouseholdInvite = (profileId: string, ttlHours?: HouseholdTtlHours, actorProfileId?: string) => {
  const actor = actorProfileId || getSession()?.profileId || profileId;
  return call<HouseholdInviteCreatedDto>('/profiles/' + enc(profileId) + '/household-invite', {
    method: 'POST',
    body: { ttlHours },
    profileId: actor,
    headers: { 'x-profile-id': actor },
  });
};

export const removeProfileLogin = (profileId: string, actorProfileId?: string) => {
  const actor = actorProfileId || getSession()?.profileId || profileId;
  return call<void>('/profiles/' + enc(profileId) + '/login', {
    method: 'DELETE',
    profileId: actor,
    headers: { 'x-profile-id': actor },
  });
};

export const listHouseholdInvites = () => call<HouseholdInvitesDto>('/household-invites');

export const revokeHouseholdInvite = (id: string) => call<void>('/household-invites/' + enc(id), { method: 'DELETE' });

export const checkHouseholdInvite = (token: string) =>
  call<HouseholdCheckDto>('/household-invites/check?token=' + enc(token), { anonymous: true });

export const redeemHouseholdInvite = (body: HouseholdRedeemBody) =>
  call<HouseholdRedeemedDto>('/household-invites/redeem', {
    method: 'POST',
    body: { token: body.token, login: body.login, password: body.password, ...(body.name !== undefined ? { name: body.name } : {}) },
    anonymous: true,
  });
