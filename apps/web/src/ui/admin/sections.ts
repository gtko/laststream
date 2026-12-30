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

export const SECTIONS = [...pilotageSections, ...recoSections, ...usersSections, ...platformSections, ...servicesSections, ...communitySections, ...systemSections];

export const findSection = (id: string) => SECTIONS.find((s) => s.id === id) || null;
export const sectionsOf = (groupId: string) => SECTIONS.filter((s) => s.group === groupId);
