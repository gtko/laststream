import { GUEST_KEY_PREFIX } from './guest.js';

export function memberKey(accountId: string, profileId: string, mode: 'profile' | undefined): string {
  return mode === 'profile' ? `${accountId}:${profileId}` : accountId;
}

export function accountOf(key: string): string {
  if (key.startsWith(GUEST_KEY_PREFIX)) return key;
  const colon = key.indexOf(':');
  return colon === -1 ? key : key.slice(0, colon);
}

const DISPLAY_NAME_MAX = 40;

export function displayName(username: string, profileName: string, isPrimary: boolean): string {
  return isPrimary ? username : `${username} · ${profileName}`.slice(0, DISPLAY_NAME_MAX);
}
