/* Barre commune des pages : la même que sur l'accueil (menu, recherche, profil). Branchée par main.ts sur topBar()
 * (ui/fragments.ts), pour que les écrans sans compte, qui partagent ces fragments, ne chargent ni le menu ni le profil. */
import { canAdmin, isForumVisitor, isKidProfile, isServerMode } from '../data/auth';
import { t } from '../i18n';
import { isTvDevice } from './device';
import { brand } from './fragments';
import { ICON } from './icons';
import { isImmersive, navOf, needsBack } from './shellRoute';
import { socialAvailable } from './socialButton';
import { mainNavHTML, topActionsHTML } from './topnav';

/** Suffixe des ids des menus de cette barre : la barre de l'accueil (masquée) garde les siens. */
const BAR_ID = '-page';

/** Retour en tête sur une sous-page ; `tabs` : onglets d'un espace (TV, Streaming), sur une ligne à eux sous la barre.
 * Vide sur une page plein cadre, en TV, en profil enfant ou sans compte : topBar() garde ses boutons flottants. */
export function pageBar(tabs: string): string {
  if (isImmersive(location.hash) || isKidProfile() || isForumVisitor() || isTvDevice()) return '';
  const back = needsBack(location.hash);
  const social = socialAvailable();
  return '<div class="s-a shell-top' + (tabs ? ' has-tabs' : '') + '"><header class="topbar' + (back ? ' has-back' : '') + '">' +
    (back ? '<button type="button" class="icon-btn bar-back" data-back aria-label="' + t('Retour') + '">' + ICON.back + '</button>' : '') + brand() +
    '<nav class="nav" aria-label="' + t('Principale') + '">' + mainNavHTML({ current: navOf(location.hash), idSuffix: BAR_ID, social }) + '</nav>' +
    topActionsHTML({ social, server: isServerMode(), owner: canAdmin(), idSuffix: BAR_ID }) + '</header>' + tabs + '</div>';
}
