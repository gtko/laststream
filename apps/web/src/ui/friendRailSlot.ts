import { socialAvailable } from './socialButton';
import { t } from '../i18n';

export const railSlotHTML = () => (socialAvailable() ? '<aside id="friend-rail" class="friend-rail" aria-label="' + t('Amis') + '"></aside>' : '');

export const stripSlotHTML = () => (socialAvailable() ? '<nav id="friend-strip" class="friend-strip" aria-label="' + t('Amis') + '"></nav>' : '');

export function mountRail() {
  if (!document.getElementById('friend-rail') && !document.getElementById('friend-strip')) return;
  void import('./friendRail').then((m) => m.paintRail()).catch(() => undefined);
}
