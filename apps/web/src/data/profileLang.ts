import { auth, isServerMode } from './auth';
import { setLangPrefs } from './langPrefs';
import * as api from './userApi';

export async function getProfileDubOnly(profileId: string): Promise<boolean | undefined> {
  if (!isServerMode()) return undefined;
  try {
    const { settings } = await api.getSettings(profileId);
    return typeof settings.langDubOnly === 'boolean' ? settings.langDubOnly : undefined;
  } catch {
    return undefined;
  }
}

export async function setProfileDubOnly(profileId: string, on: boolean): Promise<void> {
  if (auth.profile?.id === profileId) setLangPrefs({ dubOnly: on });
  if (!isServerMode()) return;
  await api.putSettings(profileId, { langDubOnly: on });
}
