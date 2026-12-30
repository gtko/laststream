import { isPlayerFull, leavePlayer } from '../player/sessionLoader';
import { hasLayers } from './backStack';
import { isWebOs } from './device';
import { toast } from './dom';
import { goBack } from './router';
import { state } from './state';
import { t } from '../i18n';

export const WEBOS_BACK = 461;
const MEDIA_KEYS: Record<number, string> = { 415: 'MediaPlay', 19: 'MediaPause', 413: 'MediaStop', 417: 'MediaFastForward', 412: 'MediaRewind' };
const EXIT_WINDOW_MS = 2500;

export function webosMediaKey(keyCode: number, key: string) {
  const name = MEDIA_KEYS[keyCode];
  return name && name !== key ? name : null;
}

export function webosBackAction(s: { handled: boolean; layers: boolean; player: boolean; inDetail: boolean; armed: boolean }): 'none' | 'back' | 'player' | 'page' | 'arm' | 'exit' {
  if (s.handled) return 'none';
  if (s.layers) return 'back';
  if (s.player) return 'player';
  if (s.inDetail) return 'page';
  return s.armed ? 'exit' : 'arm';
}

function exitWebOsApp() {
  const w = window as unknown as { webOS?: { platformBack?: unknown }; PalmSystem?: { platformBack?: unknown } };
  for (const api of [w.webOS, w.PalmSystem]) {
    try {
      if (api && typeof api.platformBack === 'function') { (api.platformBack as () => void)(); return; }
    } catch (_) {}
  }
  window.close();
}

const ours = new WeakSet();
function redispatch(target: Element, key: string) {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
  ours.add(ev);
  target.dispatchEvent(ev);
  return ev.defaultPrevented;
}

let armedAt = 0;

function onKeyDown(e: KeyboardEvent) {
  if (ours.has(e)) return;
  const target = document.activeElement || document.body;
  if (e.keyCode === WEBOS_BACK) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const handled = redispatch(target, 'Escape');
    const armed = Date.now() - armedAt < EXIT_WINDOW_MS;
    const a = webosBackAction({ handled, layers: hasLayers(), player: isPlayerFull(), inDetail: !!state.inDetail, armed });
    armedAt = 0;
    if (a === 'back') history.back();
    else if (a === 'player') leavePlayer();
    else if (a === 'page') goBack();
    else if (a === 'exit') exitWebOsApp();
    else if (a === 'arm') { armedAt = Date.now(); toast(t('Appuie encore sur Retour pour quitter Laststream')); }
    return;
  }
  const media = webosMediaKey(e.keyCode, e.key);
  if (!media) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  redispatch(target, media);
}

let started = false;

export function startWebOsKeys() {
  if (started || !isWebOs()) return;
  started = true;
  window.addEventListener('keydown', onKeyDown, true);
}
