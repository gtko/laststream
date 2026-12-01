/* Téléphone télécommande (LAST-1690) : adresse du QR code et mémoire locale des appairages. Module minuscule, chargé au
 * démarrage : il décide seulement s'il faut charger la page du téléphone (boot.ts) ou reprendre l'écran (main.js). */

/** Appairage de cet écran : { id, token } (jeton d'écran, valable tant que l'écran revient au moins une fois par mois). */
export const SCREEN_KEY = 'laststream.remote.screen';
/** Appairage de ce téléphone : { id, token, rid }. */
export const PHONE_KEY = 'laststream.remote.phone';

/** Nom montré sur l'écran pour ce téléphone (« iPhone », « Pixel 8 »…), tiré de l'agent utilisateur ; null : inconnu. */
export function deviceName(ua: string): string | null {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  const android = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(ua);
  if (android && android[1] && android[1].trim() !== 'K') return android[1].trim().slice(0, 40);
  return /Android/.test(ua) ? 'Android' : null;
}

const ROUTE = /^#\/telecommande\/([A-Za-z0-9_-]{22})(?:\.([A-Za-z0-9_-]{22}))?$/;

/** Page du téléphone : #/telecommande/<appairage>[.<clé du QR code>]. */
export function phoneRoute(hash: string): { id: string; key: string | null } | null {
  const m = ROUTE.exec(hash);
  return m ? { id: m[1] as string, key: m[2] ?? null } : null;
}

/** Adresse codée dans le QR code : l'interface web du serveur, sur la page du téléphone. */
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
  } catch (_) { /* stockage indisponible : l'appairage vaut pour cette page */ }
}

/** Cet écran a déjà été appairé : la connexion reprend au démarrage (les téléphones retrouvent l'écran). */
export const hasScreenPairing = (): boolean => readPair(SCREEN_KEY) !== null;

/** Codes de fermeture du serveur (voir services/core/src/remote/protocol.ts). */
export const CLOSE = { unauthorized: 4001, revoked: 4003, flood: 4008, replaced: 4009, ended: 4010 } as const;
