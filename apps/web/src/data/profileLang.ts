/* « Toujours en version doublée » d'un profil, lu et écrit depuis l'éditeur de profil (LAST-1681) : chargé avec lui, hors démarrage. */
import { auth, isServerMode } from './auth';
import { setLangPrefs } from './langPrefs';
import * as api from './userApi';

/**
 * « Toujours en version doublée » d'un profil (règles de langue, LAST-1681), lu dans ses réglages : `true` / `false`
 * s'il a été réglé, `undefined` sinon ou hors mode serveur (le défaut s'applique : activé pour un profil enfant).
 */
export async function getProfileDubOnly(profileId: string): Promise<boolean | undefined> {
  if (!isServerMode()) return undefined;
  try {
    const { settings } = await api.getSettings(profileId);
    return typeof settings.langDubOnly === 'boolean' ? settings.langDubOnly : undefined;
  } catch {
    return undefined;
  }
}

/** Règle « Toujours en version doublée » d'un profil, depuis l'éditeur de profil (parent pour un profil enfant). */
export async function setProfileDubOnly(profileId: string, on: boolean): Promise<void> {
  if (auth.profile?.id === profileId) setLangPrefs({ dubOnly: on });
  if (!isServerMode()) return;
  await api.putSettings(profileId, { langDubOnly: on });
}
