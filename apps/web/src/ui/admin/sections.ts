/* Registre des sections de la console d'administration : groupes, puis entrées (id, groupe, libellé, icône, rendu, liaison,
 * chargement). Chaque espace a son fichier ; une section se rajoute dans la liste de son espace, sans toucher au shell. */
import { communitySections } from './community';
import { pilotageSections } from './pilotage';
import { platformSections } from './platform';
import { recoSections } from './reco';
import { servicesSections } from './services';
import { systemSections } from './system';
import { usersSections } from './users';
import { t } from '../../i18n';

export const GROUPS = [
  { id: 'pilotage', label: t('Pilotage') },
  { id: 'users', label: t('Utilisateurs') },
  { id: 'platform', label: t('Plateforme') },
  { id: 'community', label: t('Communauté') },
  { id: 'system', label: t('Système') },
];

/** Toutes les sections, dans l'ordre de la navigation. */
export const SECTIONS = [...pilotageSections, ...recoSections, ...usersSections, ...platformSections, ...servicesSections, ...communitySections, ...systemSections];

export const findSection = (id: string) => SECTIONS.find((s) => s.id === id) || null;
export const sectionsOf = (groupId: string) => SECTIONS.filter((s) => s.group === groupId);
