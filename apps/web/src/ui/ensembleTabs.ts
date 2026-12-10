/* Onglets de la page Ensemble (#/ensemble[/<onglet>]) : identifiants d'adresse et libellés. Module léger, partagé par le routeur et la page. */

import { t } from '../i18n';
/** [identifiant dans l'adresse, libellé]. Le premier est la vue par défaut (#/ensemble). */
export const ENSEMBLE_TABS: ReadonlyArray<readonly [string, string]> = [
  ['maintenant', t('Maintenant')],
  ['ce-soir', t('Ce soir')],
  ['a-venir', t('À venir')],
  ['salons-publics', t('Salons publics')],
  ['passees', t('Passées')],
];

/** Identifiant d'onglet valide, ou chaîne vide. */
export const ensembleTabOf = (slug: string) => (ENSEMBLE_TABS.some(([id]) => id === slug) ? slug : '');

/** Adresse d'un onglet : #/ensemble pour le premier, #/ensemble/<onglet> pour les autres. */
export const ensembleHash = (tab: string) => (tab && tab !== (ENSEMBLE_TABS[0] as readonly [string, string])[0] ? '#/ensemble/' + tab : '#/ensemble');
