import { isPlayerOpen } from '../player/sessionLoader';
import { toast } from './dom';
import { markSlowDevice, perfMode, isLite } from './perf';
import { t } from '../i18n';

const LONG_FRAME = 'long-animation-frame';
const LONG_TASK = 'longtask';
const SETTLE_MS = 15_000;
export const WINDOW_MS = 20_000;
export const BUSY_MS = 5_000;
export const STRIKES = 3;

export interface FrameMeter { add(at: number, duration: number): boolean }

export function frameMeter(startedAt: number): FrameMeter {
  let from = startedAt + SETTLE_MS;
  let busy = 0;
  let strikes = 0;
  return {
    add(at, duration) {
      if (at < from) return false;
      if (at - from >= WINDOW_MS) {
        strikes = at - from < 2 * WINDOW_MS && busy >= BUSY_MS ? strikes : 0;
        from = at;
        busy = 0;
      }
      const before = busy;
      busy += duration;
      if (before < BUSY_MS && busy >= BUSY_MS) strikes++;
      return strikes >= STRIKES;
    },
  };
}

let observer: PerformanceObserver | null = null;

export function stopFrameWatch(): void {
  observer?.disconnect();
  observer = null;
}

export function startFrameWatch(): void {
  if (observer || typeof PerformanceObserver !== 'function') return;
  const types = PerformanceObserver.supportedEntryTypes || [];
  const type = types.includes(LONG_FRAME) ? LONG_FRAME : types.includes(LONG_TASK) ? LONG_TASK : '';
  if (!type) return;
  const meter = frameMeter(performance.now());
  observer = new PerformanceObserver((list) => {
    if (document.hidden || isPlayerOpen()) return;
    const slow = list.getEntries().map((e) => meter.add(e.startTime, e.duration)).some(Boolean);
    if (!slow) return;
    stopFrameWatch();
    if (perfMode() !== 'auto' || isLite()) return;
    markSlowDevice();
    toast(t('Mode économie activé : cet appareil avait du mal à suivre. Tu peux le changer dans Réglages, Cet appareil.'), { ms: 8000 });
  });
  observer.observe({ type, buffered: false });
}
