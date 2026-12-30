import { t } from '../i18n';
export const ENSEMBLE_TABS: ReadonlyArray<readonly [string, string]> = [
  ['maintenant', t('Maintenant')],
  ['ce-soir', t('Ce soir')],
  ['a-venir', t('À venir')],
  ['salons-publics', t('Salons publics')],
  ['passees', t('Passées')],
];

export const ensembleTabOf = (slug: string) => (ENSEMBLE_TABS.some(([id]) => id === slug) ? slug : '');

export const ensembleHash = (tab: string) => (tab && tab !== (ENSEMBLE_TABS[0] as readonly [string, string])[0] ? '#/ensemble/' + tab : '#/ensemble');
