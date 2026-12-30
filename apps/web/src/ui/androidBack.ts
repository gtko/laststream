import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isPlayerFull, playerBack } from '../player/sessionLoader';
import { hasLayers } from './backStack';
import { goBack } from './router';
import { state } from './state';
import { t } from '../i18n';

export function androidBackAction(s: { layers: boolean; player: boolean; inDetail: boolean; canGoBack: boolean }): 'back' | 'player' | 'page' | 'exit' {
  if (s.layers && s.canGoBack) return 'back';
  if (s.player) return 'player';
  if (s.inDetail) return 'page';
  return 'exit';
}

const pushRoute = (url: unknown): string | null => (typeof url === 'string' && /^#\/[\w\-/.?=&]*$/.test(url) ? url : null);

export function startAndroidBack() {
  try {
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LaststreamPush')) {
      void registerPlugin<{ addListener(ev: 'open', cb: (e?: { url?: unknown }) => void): Promise<unknown> }>('LaststreamPush').addListener('open', (e) => { const r = pushRoute(e && e.url); if (r) location.hash = r; });
    }
  } catch (_) {}
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable(t('App'))) return;
  } catch (_) { return; }
  void App.addListener('backButton', (e) => {
    const a = androidBackAction({ layers: hasLayers(), player: isPlayerFull(), inDetail: !!state.inDetail, canGoBack: !!(e && e.canGoBack) });
    if (a === 'back') history.back();
    else if (a === 'player') playerBack();
    else if (a === 'page') goBack();
    else void App.minimizeApp().catch(() => {});
  });
}
