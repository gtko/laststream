/* Écran chargé à la demande introuvable parce qu'une nouvelle version a été mise en ligne pendant que l'onglet (ou l'app
 * Windows/Android, qui charge app.laststream.app) restait ouvert. Plusieurs mises en ligne en quelques minutes épuisaient la
 * garde de 5 minutes de preloadReload : la Recherche restait sur « Impossible de charger cette page » et « Réessayer »
 * redemandait l'ancien fichier, disparu (2026-12-12). Ici, la garde est par version déployée : si /version.json annonce un
 * autre build que celui embarqué, on recharge une fois pour CE build ; jamais de boucle, même avec un CDN en retard. */
import { demoState } from '../demoBoot';
import { applyUpdate, currentBuild, fetchDeployedBuild, hasNewBuild } from '../data/uiUpdate';

const KEY = 'ls-stale-build-reload';

export interface StaleBuildDeps {
  fetchImpl?: typeof fetch;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  current?: string;
  online?: boolean;
  apply?: () => Promise<void> | void;
  demo?: boolean;
}

/** Recharge sur la version déployée si elle diffère du build embarqué (une fois par version). Vrai si le rechargement part. */
export async function reloadIfNewBuild(deps: StaleBuildDeps = {}): Promise<boolean> {
  const online = deps.online ?? globalThis.navigator?.onLine !== false;
  const demo = deps.demo ?? demoState.flags.on;
  if (!online || demo) return false;
  const deployed = await fetchDeployedBuild(deps.fetchImpl);
  if (!hasNewBuild(deps.current ?? currentBuild(), deployed)) return false;
  try {
    const storage = deps.storage ?? globalThis.sessionStorage;
    if (storage.getItem(KEY) === deployed) return false;
    storage.setItem(KEY, deployed as string);
  } catch (_) { return false; }
  await (deps.apply ?? applyUpdate)();
  return true;
}
