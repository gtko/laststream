import { canAdmin, isForumVisitor, isKidProfile, isServerMode } from '../data/auth';
import { t } from '../i18n';
import { isTvDevice } from './device';
import { brand } from './fragments';
import { ICON } from './icons';
import { isImmersive, navOf, needsBack } from './shellRoute';
import { socialAvailable } from './socialButton';
import { mainNavHTML, topActionsHTML } from './topnav';

const BAR_ID = '-page';

export function pageBar(tabs: string): string {
  if (isImmersive(location.hash) || isKidProfile() || isForumVisitor() || isTvDevice()) return '';
  const back = needsBack(location.hash);
  const social = socialAvailable();
  return '<div class="s-a shell-top' + (tabs ? ' has-tabs' : '') + '"><header class="topbar' + (back ? ' has-back' : '') + '">' +
    (back ? '<button type="button" class="icon-btn bar-back" data-back aria-label="' + t('Retour') + '">' + ICON.back + '</button>' : '') + brand() +
    '<nav class="nav" aria-label="' + t('Principale') + '">' + mainNavHTML({ current: navOf(location.hash), idSuffix: BAR_ID, social }) + '</nav>' +
    topActionsHTML({ social, server: isServerMode(), owner: canAdmin(), idSuffix: BAR_ID }) + '</header>' + tabs + '</div>';
}
