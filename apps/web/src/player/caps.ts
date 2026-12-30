import { Capacitor, registerPlugin } from '@capacitor/core';
import type { DeviceHardwareCaps } from '../data/sources';
import { detectCaps } from './engine';
import { isNativePlayer } from './native';
import { isShellEnvironment } from './shell';
import type { MediaCaps } from './server';

export type { DeviceHardwareCaps };

let cached: MediaCaps | null = null;

export function browserCaps(): MediaCaps {
  if (cached) return cached;
  const v = document.createElement('video');
  const ms = (globalThis as { MediaSource?: { isTypeSupported?: (m: string) => boolean } }).MediaSource;
  const chromium = !!(globalThis as { chrome?: unknown }).chrome;
  let channels = 2;
  if (/firefox/i.test(navigator.userAgent)) channels = 6;
  else {
    try { channels = Math.max(2, new AudioContext().destination.maxChannelCount || 2); } catch { channels = 2; }
  }
  const support = (mime: string): string => (ms?.isTypeSupported?.(mime) ? 'probably' : v.canPlayType(mime));
  cached = detectCaps(support, { chromium, maxChannels: channels });
  return cached;
}

export const inShell = (): boolean => isShellEnvironment() || isNativePlayer();

export interface LaststreamDisplayPlugin {
  getOutput(): Promise<{ width: number; height: number }>;
  getCapabilities?(): Promise<unknown>;
}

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

export const deviceHardwareCaps = (): DeviceHardwareCaps | null => hwCaps;

export function setDeviceHardwareCapsForTest(next: DeviceHardwareCaps | null): void {
  hwCaps = next;
  hwInitPromise = null;
}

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
