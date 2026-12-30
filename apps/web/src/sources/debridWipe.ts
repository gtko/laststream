const KEYS = ['laststream.debrid.v1', 'laststream.debrid.state.v1'];
const DB_NAME = 'laststream-debrid';

export function wipeDeviceDebrid(): void {
  try {
    const s = globalThis.localStorage;
    if (s) {
      for (const k of KEYS) s.removeItem(k);
      for (let i = s.length - 1; i >= 0; i -= 1) {
        const k = s.key(i);
        if (k && k.startsWith('laststream.debrid')) s.removeItem(k);
      }
    }
  } catch {}
  try { globalThis.indexedDB?.deleteDatabase(DB_NAME); } catch {}
}
