import { parseBadges, type Badges } from './featuresCore';

export const BADGES_KEY = 'laststream.badges';

export function readBadges(): Badges {
  try {
    return parseBadges(globalThis.localStorage?.getItem(BADGES_KEY) ?? null);
  } catch {
    return {};
  }
}

export function writeBadges(b: Badges): void {
  try {
    if (Object.keys(b).length) globalThis.localStorage?.setItem(BADGES_KEY, JSON.stringify(b));
    else globalThis.localStorage?.removeItem(BADGES_KEY);
  } catch {}
}

export const BADGES_HIDDEN_KEY = 'laststream.badges.hidden';

export function readBadgesHidden(): string | null {
  try {
    return globalThis.localStorage?.getItem(BADGES_HIDDEN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeBadgesHidden(day: string): void {
  try {
    globalThis.localStorage?.setItem(BADGES_HIDDEN_KEY, day);
  } catch {}
}
