import { auth } from '../data/auth';
import { UserApiError } from '../data/userApi';
import { userStore } from '../data/userStore';
import { partyCreateErrorText } from '../party/createError';
import { toast } from './dom';
import { t } from '../i18n';

export async function handlePartyCreateError(err: unknown, { retry, cancel, say = toast }: { retry?: () => void; cancel?: () => void; say?: (text: string) => void } = {}) {
  try { console.error('[watch party] création', err); } catch {}
  const text = partyCreateErrorText(err);
  if (err instanceof UserApiError && err.code === 'pin_required' && retry) {
    let profile;
    try { const id = userStore.currentProfile().id; profile = auth.profiles.find((p) => p.id === id); } catch { profile = undefined; }
    if (profile) {
      const { pinPad, hidePad } = await import('./auth-ui');
      pinPad({ title: t('Code de {name}', { name: profile.name }), profile, onOk: async () => { hidePad(); retry(); }, onCancel: () => { if (cancel) cancel(); say(text); } });
      return;
    }
  }
  if (cancel) cancel();
  say(text);
}
