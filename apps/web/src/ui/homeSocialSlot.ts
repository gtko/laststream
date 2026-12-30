/* Sections sociales de l'accueil (LAST-194) : « Ensemble, ce soir », « Ce que regardent tes amis », « Coups de cœur de tes amis ».
 * Emplacement posé par le gabarit de l'accueil, rempli par homeSocialRows.js chargé à la demande. Compte connecté, jamais sur un
 * profil enfant : aucune requête hors de ce cas. */
import { getLayout } from '../data/homeLayout';
import { settleBlock } from './homeGhost';
import { socialAvailable } from './socialButton';

/** Emplacement des trois sections ; chaîne vide si le social n'est pas disponible. */
export const homeSocialSlotHTML = () => (socialAvailable() ? '<div id="social-slot" class="hsr-slot"></div>' : '');

/** Emplacement de la carte « regarde en ce moment » en haut de l'accueil mobile (masqué dès 768 px). */
export const homeSocialMobileSlotHTML = () => (socialAvailable() ? '<div id="social-mobile" class="hsr-mobile"></div>' : '');

/** Emplacement de la rangée « Avec tes amis, maintenant », posé juste après « Reprendre » ; absent si la rangée des amis est masquée. */
export const homeSocialNowSlotHTML = () => (socialAvailable() && !getLayout().hidden.includes('social') ? '<div id="social-now" class="hsr-slot"></div>' : '');

/** Remplit l'emplacement affiché ; un échec de chargement laisse l'accueil sans ces sections. */
export function mountHomeSocial() {
  if (!['social-slot', 'social-mobile', 'social-now'].some((id) => document.getElementById(id)) || !socialAvailable()) return;
  void import('./homeSocialRows').then((m) => m.paintHomeSocial()).catch(() => undefined).finally(() => { settleBlock('social'); settleBlock('cont'); });
}
