/* Entrée de l'interface (index.html) : charge la langue (catalogue de traduction, LAST-1658) avant tout le reste, traduit
 * les textes figés de index.html, puis charge l'application (main.js). Ainsi `t()` est prêt dès l'évaluation des modules,
 * constantes comprises. En français (langue source), aucun catalogue n'est chargé. Un échec laisse l'interface en français. */
import { wireNetwork } from './composition';
import { migrateLegacyStorage } from './data/storageMigration';
import { initI18n } from './i18n';
import { translateStatic } from './i18n/dom';

// Anciennes clés du stockage local renommées (convention « laststream. ») avant que l'application ne les lise.
migrateLegacyStorage();
wireNetwork();

initI18n()
  .then(() => translateStatic())
  .catch(() => undefined)
  // Téléphone télécommande (LAST-1690) : page légère, sans l'application (ni compte ni accueil à charger).
  .finally(() => (location.hash.startsWith('#/telecommande/') ? import('./remote/phone') : import('./main.js')));
