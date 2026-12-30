import { Capacitor } from '@capacitor/core';

export const STORE_UA_MARK = 'LaststreamStore/';

export function isStoreBuild(): boolean {
  const env = String(import.meta.env.VITE_DISTRIBUTION ?? '').toLowerCase();
  if (env === 'play' || env === 'appstore') return true;
  try {
    if (Capacitor.getPlatform() === 'ios') return true;
  } catch {}
  return typeof navigator !== 'undefined' && navigator.userAgent.includes(STORE_UA_MARK);
}
