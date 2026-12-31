import '../styles/lite.css';
import { isLite } from './perf';
import { startRowWindow, stopRowWindow } from './rowWindow';
import { startFrameWatch, stopFrameWatch } from './frameWatch';
import { startIdleTrim } from './idleTrim';

export function syncLite(auto: boolean): void {
  if (isLite()) { stopFrameWatch(); startRowWindow(); return; }
  stopRowWindow();
  if (auto) startFrameWatch(); else stopFrameWatch();
}

startIdleTrim();
