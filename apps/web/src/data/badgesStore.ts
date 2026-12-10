/* Badges du tableau des fonctions (#/fonctions) retenus sur l'appareil pour le profil actif. Copiés dans les réglages du
 * profil (prefsSync.ts) : ils suivent le profil d'un appareil à l'autre. Règles pures dans featuresCore.ts. */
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
  } catch { /* stockage plein ou refusé : les badges valent pour la session */ }
}

/** Widget « À découvrir » de l'accueil masqué (croix) : jour « AAAA-MM-JJ » où il a été écarté. */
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
  } catch { /* stockage refusé : le widget reviendra au prochain accueil */ }
}
