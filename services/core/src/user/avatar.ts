import { KID_AVATAR_COLLECTIONS } from './avatar-collections.js';

export const AVATAR_PATTERN = /^(?:dicebear:[a-z][a-z0-9-]{1,23}|hero:(?:heros|vilains|scifi|fantasy)):[A-Za-z0-9_-]{1,40}$/;

export const AVATAR_COLLECTION_PATTERN = /^col:([a-z0-9][a-z0-9-]{0,47}):([a-z0-9][a-z0-9-]{0,47})$/;

export const AVATAR_MAX_LENGTH = 101;

export function collectionOfAvatar(avatar: string): string | undefined {
  return AVATAR_COLLECTION_PATTERN.exec(avatar)?.[1];
}

export const isAvatarValue = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= AVATAR_MAX_LENGTH && (AVATAR_PATTERN.test(value) || AVATAR_COLLECTION_PATTERN.test(value));

export function guestAvatarOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > AVATAR_MAX_LENGTH) return undefined;
  if (AVATAR_PATTERN.test(value)) return value;
  const colId = collectionOfAvatar(value);
  return colId !== undefined && KID_AVATAR_COLLECTIONS.has(colId) ? value : undefined;
}
