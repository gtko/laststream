import { Capacitor } from '@capacitor/core';
import { initDeviceHardwareCaps, NativeDisplay } from '../player/caps';

let shortSide: number | null = null;

export const nativeScreenShortSide = (): number | null => shortSide;

export function shortSideOf(output: { width?: unknown; height?: unknown } | null | undefined): number | null {
  const w = Number(output?.width);
  const h = Number(output?.height);
  return w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h) ? Math.round(Math.min(w, h)) : null;
}

export function resetNativeScreen(): void {
  shortSide = null;
}

export async function refreshNativeScreen(): Promise<void> {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('LaststreamDisplay')) return;
    const next = shortSideOf(await NativeDisplay.getOutput());
    if (next !== null) shortSide = next;
  } catch {}
}

export function initNativeScreen(): void {
  void refreshNativeScreen();
  void initDeviceHardwareCaps();
  try { document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refreshNativeScreen(); }); } catch {}
}
