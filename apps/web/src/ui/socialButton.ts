/* Bouton « Amis » de la barre du haut, sur toutes les vues (accueil, recherche, pages de détail) : icône et pastille
 * (demandes reçues + messages non lus, socialStore.badge). Présent seulement sur un compte connecté, jamais sur un profil
 * enfant. La pastille est tenue à jour par la barre latérale (paintSocialBadges) à chaque changement du store. */
import { isKidProfile, isServerMode } from '../data/auth';
import { getState } from '../data/socialStore';
import { ICON } from './icons';
import { t } from '../i18n';

/** Social disponible : compte connecté (mode serveur) et profil non enfant. */
export const socialAvailable = () => isServerMode() && !isKidProfile();

const countText = (n: number) => (n > 99 ? '99+' : String(n));
const labelOf = (n: number) => t('Amis') + (n > 0 ? t(', {n} notification', { n }) + (n > 1 ? 's' : '') : '');

/** Pastille de l'entrée « Amis » du rail latéral, tenue à jour par paintSocialBadges. */
export const friendsBadgeHTML = () => badgeHTML(getState().badge);

function badgeHTML(n: number) {
  return '<span class="soc-badge" data-soc-badge' + (n > 0 ? '' : ' hidden') + '>' + countText(n) + '</span>';
}

/**
 * Bouton « Amis » ; `cls` : `icon-btn` dans la barre d’accueil, `f-round` sur les pages de détail. Chaîne vide si le social
 * n’est pas disponible (profil enfant, mode local).
 */
export function friendsButtonHTML(cls = 'icon-btn') {
  if (!socialAvailable()) return '';
  const n = getState().badge;
  // Sur les pages de détail (f-round), l’infobulle est celle du thème (data-tip) ; ailleurs, l’infobulle native.
  const tip = cls.includes('f-round') ? ' data-tip="' + t('Amis') + '"' : ' title="' + t('Amis') + '"';
  return '<button type="button" class="' + cls + ' soc-open" data-soc-open aria-controls="social-sidebar" aria-expanded="false"' +
    ' aria-label="' + labelOf(n) + '"' + tip + '>' + ICON.users + badgeHTML(n) + '</button>';
}

/**
 * Pastille du lien « Amis » de la page Ensemble : même rendu que celle de friendsButtonHTML, mise à jour par paintSocialBadges
 * (attribut data-ens-badge). Sans notification, elle est masquée et vide : le libellé du lien reste « Amis ».
 */
export function ensFriendsBadgeHTML() {
  const n = getState().badge;
  return '<span class="soc-badge" data-ens-badge' + (n > 0 ? '' : ' hidden') + '>' + (n > 0 ? countText(n) : '') + '</span>';
}

/** Met la pastille et le libellé de tous les boutons « Amis » affichés à jour. */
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
  // Pastilles data-ens-badge : onglet « Ensemble » de la barre du bas et lien « Amis » de la page Ensemble (même compte).
  document.querySelectorAll<HTMLElement>('[data-ens-badge]').forEach((p) => {
    p.textContent = s.badge > 0 ? countText(s.badge) : '';
    p.hidden = s.badge <= 0;
  });
}
