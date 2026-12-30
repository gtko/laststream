import { formatHero, HERO_SEEDS, parseHero } from '../data/avatars';

const GUEST_AVATAR_COUNT = 24;

export const GUEST_AVATARS: readonly string[] = HERO_SEEDS.slice(0, GUEST_AVATAR_COUNT).map((seed) => formatHero('heros', seed));

const KEY = 'ls.party.guest.avatar';

export const isGuestAvatar = (value: unknown): value is string => typeof value === 'string' && GUEST_AVATARS.includes(value);

export function loadGuestAvatar(storage?: Pick<Storage, 'getItem'> | null): string | null {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    const value = store?.getItem(KEY);
    return isGuestAvatar(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveGuestAvatar(value: string, storage?: Pick<Storage, 'setItem'> | null): void {
  if (!isGuestAvatar(value)) return;
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    store?.setItem(KEY, value);
  } catch {
  }
}

export const initialGuestAvatar = (): string => loadGuestAvatar() ?? GUEST_AVATARS[0] ?? '';

export const guestAvatarToSend = (value: unknown): string | undefined => (isGuestAvatar(value) && parseHero(value) ? value : undefined);
