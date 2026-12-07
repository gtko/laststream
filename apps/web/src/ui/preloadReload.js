/* Chargement à la demande en échec (`vite:preloadError`) : un fichier a disparu après une mise en ligne, ou le réseau a coupé.
 * En ligne, un rechargement repart sur les bons fichiers ; hors ligne, il ne servirait à rien (l'état d'erreur s'affiche).
 * Un seul rechargement par fenêtre de 5 minutes (garde horodatée) : pas de boucle, mais un onglet resté ouvert qui
 * traverse deux mises en ligne peut se recharger de nouveau.
 * Mode démo : sessionStorage est en mémoire et repart vide à chaque chargement, la garde horodatée n'y tient pas. La page
 * ne se recharge alors que si elle n'est pas elle-même issue d'un rechargement (sinon boucle sans fin, LAST-1750). */
import { demoState } from '../demoBoot';

const KEY = 'ls-preload-reload';

/* Vite range aussi dans `vite:preloadError` toute erreur levée par la chaîne `import(…).then(…)` qu'il enveloppe (un appel
 * réseau de l'application qui échoue, par exemple) : seules les vraies erreurs de chargement de fichier rechargent la page.
 * Les autres repartent vers l'appelant, qui les traite (LAST-1755, recette : l'accueil se rechargeait sur une erreur réseau du récap). */
const LOAD_FAILURE = /dynamically imported module|Importing a module script failed|Unable to preload CSS|Failed to load module script|ChunkLoadError/i;

/** Vrai pour un fichier de l'application introuvable ou coupé en route ; faux pour une erreur levée par le code chargé. */
function isChunkLoadError(err) {
  if (err == null) return true;
  const msg = err instanceof Error ? err.message + ' ' + err.name : String(err);
  return LOAD_FAILURE.test(msg);
}
export const RELOAD_GUARD_MS = 5 * 60 * 1000;

/** Vrai si le document courant vient d'un rechargement (F5 ou location.reload). */
function wasReloaded(win) {
  try {
    return win.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'reload';
  } catch (_) {
    return false;
  }
}

export function installPreloadReload(win = window, { ephemeral = demoState.flags.on } = {}) {
  win.addEventListener('vite:preloadError', (e) => {
    if (!isChunkLoadError(e.payload)) return;
    if (win.navigator && win.navigator.onLine === false) return;
    if (ephemeral && wasReloaded(win)) return;
    try {
      const last = Number(win.sessionStorage.getItem(KEY));
      const now = Date.now();
      if (last && now - last < RELOAD_GUARD_MS) return;
      win.sessionStorage.setItem(KEY, String(now));
    } catch (_) { return; }
    e.preventDefault();
    win.location.reload();
  });
}
