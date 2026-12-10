/* Bouton retour Android (APK Capacitor, LAST-499). Avec le plugin App, le système ne gère plus le retour dès qu'un écouteur
 * existe : une couche ouverte (modale, feuille, menu, lecteur TV) se ferme, une page intérieure revient à la précédente, et sur
 * l'accueil l'app passe en arrière-plan comme le ferait Android. Sans le plugin (APK plus ancien), rien n'est branché. */
import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isPlayerFull, leavePlayer } from '../player/sessionLoader';
import { hasLayers } from './backStack.js';
import { goBack } from './router.js';
import { state } from './state.js';
import { t } from '../i18n';

/**
 * `s.player` : lecteur film/série affiché en grand (il ne pose pas d'entrée d'historique). Renvoie `back` : retour de l'historique
 * (ferme la couche du dessus) ; `player` : quitte le lecteur (miniature ou fermeture) ; `page` : page précédente de l'app ;
 * `exit` : comportement système (arrière-plan).
 */
export function androidBackAction(s: { layers: boolean; player: boolean; inDetail: boolean; canGoBack: boolean }): 'back' | 'player' | 'page' | 'exit' {
  if (s.layers && s.canGoBack) return 'back';
  if (s.player) return 'player';
  if (s.inDetail) return 'page';
  return 'exit';
}

/** Route interne d'une notification touchée (« #/retro/2026-11 ») ; toute autre valeur est ignorée. */
const pushRoute = (url: unknown): string | null => (typeof url === 'string' && /^#\/[\w\-/.?=&]*$/.test(url) ? url : null);

export function startAndroidBack() {
  try {
    // Notification push touchée (LAST-1701) : l'app s'ouvre sur la route du message, même si elle a démarré pour elle.
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LaststreamPush')) {
      void registerPlugin<{ addListener(ev: 'open', cb: (e?: { url?: unknown }) => void): Promise<unknown> }>('LaststreamPush').addListener('open', (e) => { const r = pushRoute(e && e.url); if (r) location.hash = r; });
    }
  } catch (_) { /* pas de pont natif */ }
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable(t('App'))) return;
  } catch (_) { return; }
  void App.addListener('backButton', (e) => {
    const a = androidBackAction({ layers: hasLayers(), player: isPlayerFull(), inDetail: !!state.inDetail, canGoBack: !!(e && e.canGoBack) });
    if (a === 'back') history.back();
    else if (a === 'player') leavePlayer();
    else if (a === 'page') goBack();
    else void App.minimizeApp().catch(() => {});
  });
}
