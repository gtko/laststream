import { getLayout } from '../data/homeLayout';
import { settleBlock } from './homeGhost';
import { socialAvailable } from './socialButton';

export const homeSocialSlotHTML = () => (socialAvailable() ? '<div id="social-slot" class="hsr-slot"></div>' : '');

export const homeSocialMobileSlotHTML = () => (socialAvailable() ? '<div id="social-mobile" class="hsr-mobile"></div>' : '');

export const homeSocialNowSlotHTML = () => (socialAvailable() && !getLayout().hidden.includes('social') ? '<div id="social-now" class="hsr-slot"></div>' : '');

export function mountHomeSocial() {
  if (!['social-slot', 'social-mobile', 'social-now'].some((id) => document.getElementById(id)) || !socialAvailable()) return;
  void import('./homeSocialRows').then((m) => m.paintHomeSocial()).catch(() => undefined).finally(() => { settleBlock('social'); settleBlock('cont'); });
}
