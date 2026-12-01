/* File des téléchargements réordonnable (LAST-1697) : chargé avec l'écran #/downloads, hors du démarrage. */
import type { DownloadManager } from './manager';

/**
 * Déplace un téléchargement non terminé d'un cran dans la file (`-1` : plus tôt, `1` : plus tard), ou en tête (`'top'`).
 * L'ordonnanceur lance les `pending` dans cet ordre ; un transfert déjà lancé n'est pas interrompu. Faux si rien ne bouge.
 */
export function moveInQueue(m: Pick<DownloadManager, 'list' | 'reorder'>, id: string, to: -1 | 1 | 'top'): boolean {
  const ids = m.list().filter((it) => it.state !== 'done').map((it) => it.id);
  const from = ids.indexOf(id);
  if (from < 0) return false;
  const target = to === 'top' ? 0 : from + to;
  if (target < 0 || target >= ids.length || target === from) return false;
  ids.splice(from, 1);
  ids.splice(target, 0, id);
  m.reorder(ids);
  return true;
}
