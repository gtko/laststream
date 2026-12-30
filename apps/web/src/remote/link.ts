export const SCREEN_KEY = 'laststream.remote.screen';
export const PHONE_KEY = 'laststream.remote.phone';

export function deviceName(ua: string): string | null {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  const android = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(ua);
  if (android && android[1] && android[1].trim() !== 'K') return android[1].trim().slice(0, 40);
  return /Android/.test(ua) ? 'Android' : null;
}

const ROUTE = /^#\/telecommande\/([A-Za-z0-9_-]{22})(?:\.([A-Za-z0-9_-]{22}))?$/;

export function phoneRoute(hash: string): { id: string; key: string | null } | null {
  const m = ROUTE.exec(hash);
  return m ? { id: m[1] as string, key: m[2] ?? null } : null;
}

export const pairUrl = (base: string, id: string, key: string): string => base.replace(/\/+$/, '') + '/#/telecommande/' + id + '.' + key;

export interface StoredPair { id: string; token: string; rid?: string }

export function readPair(key: string): StoredPair | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null') as Partial<StoredPair> | null;
    return v && typeof v.id === 'string' && typeof v.token === 'string' ? { id: v.id, token: v.token, ...(typeof v.rid === 'string' ? { rid: v.rid } : {}) } : null;
  } catch (_) {
    return null;
  }
}

export function writePair(key: string, pair: StoredPair | null): void {
  try {
    if (pair) localStorage.setItem(key, JSON.stringify(pair));
    else localStorage.removeItem(key);
  } catch (_) {}
}

export const CLOSE = { unauthorized: 4001, revoked: 4003, flood: 4008, replaced: 4009, ended: 4010 } as const;
