import { wireNetwork } from './composition';
import { migrateLegacyStorage } from './data/storageMigration';
import { initI18n } from './i18n';
import { translateStatic } from './i18n/dom';

migrateLegacyStorage();
wireNetwork();

initI18n()
  .then(() => translateStatic())
  .catch(() => undefined)
  .finally(() => (location.hash.startsWith('#/telecommande/') ? import('./remote/phone') : import('./main')));
