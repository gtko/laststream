import { Capacitor, registerPlugin } from '@capacitor/core';
import type { DeviceHardwareCaps } from '../data/sources';
import { detectCaps } from './engine';
import { isNativePlayer } from './native';
import { isShellEnvironment } from './shell';
import type { MediaCaps } from './server';

export type { DeviceHardwareCaps };

/* Capacités réelles du navigateur (MediaSource.isTypeSupported, canPlayType) et décodeurs matériels Android. */

let cached: MediaCaps | null = null;

export function browserCaps(): MediaCaps {
  if (cached) return cached;
  const v = document.createElement('video');
  const ms = (globalThis as { MediaSource?: { isTypeSupported?: (m: string) => boolean } }).MediaSource;
  const chromium = !!(globalThis as { chrome?: unknown }).chrome;
  // Canaux réellement disponibles sur la sortie audio (2 en stéréo, 6 sur un ampli 5.1) ; Firefox sait toujours mixer 5.1.
  let channels = 2;
  if (/firefox/i.test(navigator.userAgent)) channels = 6;
  else {
    try { channels = Math.max(2, new AudioContext().destination.maxChannelCount || 2); } catch { channels = 2; }
  }
  const support = (mime: string): string => (ms?.isTypeSupported?.(mime) ? 'probably' : v.canPlayType(mime));
  cached = detectCaps(support, { chromium, maxChannels: channels });
  return cached;
}

/** Coque Windows (mpv) ou application Android (mpv) : le lecteur natif lit tous les conteneurs, sans règle de lecture directe web. */
export const inShell = (): boolean => isShellEnvironment() || isNativePlayer();

// ---------- Capacités matérielles Android (LaststreamDisplay.getCapabilities) ----------

export interface LaststreamDisplayPlugin {
  getOutput(): Promise<{ width: number; height: number }>;
  getCapabilities?(): Promise<unknown>;
}

/** Instance unique du plugin natif `LaststreamDisplay` (partagée avec `sources/nativeScreen.ts`). */
export const NativeDisplay = registerPlugin<LaststreamDisplayPlugin>('LaststreamDisplay');

let hwCaps: DeviceHardwareCaps | null = null;
let hwInitPromise: Promise<DeviceHardwareCaps | null> | null = null;

function parseHardwareCaps(raw: unknown): DeviceHardwareCaps | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const c = r.hwCodecs as Record<string, unknown> | undefined;
  if (!c || typeof c !== 'object') return null;
  const totalMemMb = Number(r.totalMemMb);
  if (!Number.isFinite(totalMemMb) || totalMemMb < 0) return null;
  return {
    totalMemMb: Math.round(totalMemMb),
    isTv: r.isTv === true,
    hwCodecs: {
      avc: c.avc !== false,
      hevc: c.hevc === true,
      vp9: c.vp9 === true,
      av1: c.av1 === true,
      dolbyVision: c.dolbyVision === true,
    },
  };
}

/** Capacités matérielles lues sur Android (RAM, TV, décodeurs matériels), ou null hors Android / avant lecture. */
export const deviceHardwareCaps = (): DeviceHardwareCaps | null => hwCaps;

/** Tests : injecte ou réinitialise les capacités matérielles sans appeler le plugin natif. */
export function setDeviceHardwareCapsForTest(next: DeviceHardwareCaps | null): void {
  hwCaps = next;
  hwInitPromise = null;
}

/** Interroge `LaststreamDisplay.getCapabilities()` une fois sur Android ; renvoie null ailleurs ou sur un APK ancien. */
export function initDeviceHardwareCaps(plugin: Pick<LaststreamDisplayPlugin, 'getCapabilities'> = NativeDisplay): Promise<DeviceHardwareCaps | null> {
  if (hwCaps) return Promise.resolve(hwCaps);
  if (hwInitPromise) return hwInitPromise;
  hwInitPromise = (async () => {
    try {
      if (plugin === NativeDisplay && (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('LaststreamDisplay'))) return null;
      if (typeof plugin.getCapabilities !== 'function') return null;
      const parsed = parseHardwareCaps(await plugin.getCapabilities());
      if (parsed) hwCaps = parsed;
      return parsed;
    } catch {
      return null;
    } finally {
      if (!hwCaps) hwInitPromise = null;
    }
  })();
  return hwInitPromise;
}

