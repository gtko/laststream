/* Reprise synchronisée entre les appareils d'un même profil : trames que le serveur envoie au profil lui-même sur la WebSocket
 * sociale (voir services/core/src/user/own-progress-live.ts). Elles ne concernent pas le social : socialLive les détourne ici
 * avant toute lecture sociale, et progressSync les applique au cache de l'utilisateur. Pur, sans navigateur. */

/** Progression écrite sur un autre appareil du profil (forme de la réponse de PUT /profiles/:id/progress). */
export interface OwnProgress {
  type: 'movie' | 'series';
  tmdbId: number;
  season: number | null;
  episode: number | null;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
  finished: boolean;
}

export type OwnSyncEvent =
  | { t: 'progress'; item: OwnProgress }
  | { t: 'continue_hidden'; type: 'movie' | 'series'; tmdbId: number };

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isKind = (x: unknown): x is 'movie' | 'series' => x === 'movie' || x === 'series';
const isId = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isSlot = (x: unknown): x is number | null => x === null || (typeof x === 'number' && Number.isInteger(x) && x >= 0);

function ownProgressOf(v: unknown): OwnProgress | null {
  if (!isRec(v) || !isKind(v.type) || !isId(v.tmdbId) || !isSlot(v.season) || !isSlot(v.episode)) return null;
  if (!isNum(v.positionSec) || !isNum(v.durationSec) || typeof v.updatedAt !== 'string') return null;
  return {
    type: v.type, tmdbId: v.tmdbId, season: v.season, episode: v.episode,
    positionSec: v.positionSec, durationSec: v.durationSec, updatedAt: v.updatedAt, finished: v.finished === true,
  };
}

/** Lit une trame (texte JSON ou objet) ; null si ce n'est pas une trame de synchro du profil bien formée. */
export function parseOwnSync(data: unknown): OwnSyncEvent | null {
  let v: unknown = data;
  if (typeof data === 'string') {
    if (!data.includes('"progress"') && !data.includes('"continue_hidden"')) return null; // les trames sociales passent sans JSON.parse de plus
    try { v = JSON.parse(data); } catch { return null; }
  }
  if (!isRec(v)) return null;
  if (v.t === 'progress') {
    const item = ownProgressOf(v.item);
    return item ? { t: 'progress', item } : null;
  }
  if (v.t === 'continue_hidden' && isKind(v.type) && isId(v.tmdbId)) return { t: 'continue_hidden', type: v.type, tmdbId: v.tmdbId };
  return null;
}

const listeners = new Set<(ev: OwnSyncEvent) => void>();

/** S'abonne aux trames de synchro du profil ; renvoie la désinscription. */
export function onOwnSync(fn: (ev: OwnSyncEvent) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Distribue la trame si c'en est une de synchro du profil ; vrai dans ce cas (la lecture sociale l'ignore alors). */
export function dispatchOwnSync(data: unknown): boolean {
  const ev = parseOwnSync(data);
  if (!ev) return false;
  listeners.forEach((fn) => {
    try { fn(ev); } catch { /* un écouteur ne casse pas le canal */ }
  });
  return true;
}
