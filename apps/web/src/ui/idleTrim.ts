import { isPlayerOpen } from '../player/sessionLoader';
import { isLite } from './perf';
import { stopRowWindow } from './rowWindow';

export const HIDDEN_MS = 60_000;

let timer = 0;

function onVisibility(): void {
  clearTimeout(timer);
  if (!document.hidden) { if (!isLite()) stopRowWindow(); return; }
  timer = window.setTimeout(() => {
    if (document.hidden && !isPlayerOpen()) window.dispatchEvent(new CustomEvent('ls-trim-memory'));
  }, HIDDEN_MS);
}

export function startIdleTrim(): void {
  document.addEventListener('visibilitychange', onVisibility);
}
