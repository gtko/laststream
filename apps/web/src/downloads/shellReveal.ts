/* « Ouvrir le dossier » de l'écran Téléchargements (LAST-1697), chargé avec l'écran : hors du démarrage. */
import { call, webviewOf } from './shellStore';

/** Délai d'ouverture du dossier : une coque ancienne ne connaît pas la commande et ne répond pas. */
const REVEAL_TIMEOUT_MS = 5_000;

/**
 * Ouvre le dossier de téléchargement dans l'explorateur de fichiers (commande `download-folder-reveal` de la coque). Faux si
 * la coque ne sait pas le faire (version ancienne, dossier inaccessible) : l'écran affiche alors le chemin seul.
 */
export async function revealShellDownloadFolder(): Promise<boolean> {
  try {
    const r = await call(await webviewOf(), 'download-folder-reveal', undefined, REVEAL_TIMEOUT_MS);
    return (r as Record<string, unknown> | null)?.ok === true;
  } catch {
    return false;
  }
}
