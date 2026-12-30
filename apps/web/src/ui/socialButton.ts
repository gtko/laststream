import { isKidProfile, isServerMode } from '../data/auth';
import { getState } from '../data/socialStore';
import { ICON } from './icons';
import { t } from '../i18n';

export const socialAvailable = () => isServerMode() && !isKidProfile();

const countText = (n: number) => (n > 99 ? '99+' : String(n));
const labelOf = (n: number) => t('Amis') + (n > 0 ? t(', {n} notification', { n }) + (n > 1 ? 's' : '') : '');

export const friendsBadgeHTML = () => badgeHTML(getState().badge);

function badgeHTML(n: number) {
  return '<span class="soc-badge" data-soc-badge' + (n > 0 ? '' : ' hidden') + '>' + countText(n) + '</span>';
}

export function friendsButtonHTML(cls = 'icon-btn') {
  if (!socialAvailable()) return '';
  const n = getState().badge;
  const tip = cls.includes('f-round') ? ' data-tip="' + t('Amis') + '"' : ' title="' + t('Amis') + '"';
  return '<button type="button" class="' + cls + ' soc-open" data-soc-open aria-controls="social-sidebar" aria-expanded="false"' +
    ' aria-label="' + labelOf(n) + '"' + tip + '>' + ICON.users + badgeHTML(n) + '</button>';
}

export function ensFriendsBadgeHTML() {
  const n = getState().badge;
  return '<span class="soc-badge" data-ens-badge' + (n > 0 ? '' : ' hidden') + '>' + (n > 0 ? countText(n) : '') + '</span>';
}

export function paintSocialBadges(s = getState()) {
  document.querySelectorAll('[data-soc-open]').forEach((b) => {
    const n = s.badge;
    const pastille = b.querySelector<HTMLElement>('[data-soc-badge]');
    if (pastille) {
      pastille.textContent = countText(n);
      pastille.hidden = n <= 0;
    }
    b.setAttribute('aria-label', labelOf(n));
  });
  document.querySelectorAll<HTMLElement>('[data-ens-badge]').forEach((p) => {
    p.textContent = s.badge > 0 ? countText(s.badge) : '';
    p.hidden = s.badge <= 0;
  });
}
