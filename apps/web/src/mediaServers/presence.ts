/* Que peut-on lire sur cet appareil ?
 * - « open » : au moins une extension Stremio activée (ou on ne sait pas encore) : tout le catalogue reste jouable.
 * - « owned » : seulement des serveurs de médias (Plex, Jellyfin, disque, NAS…) : on ne lit que ce qu'ils ont (owned.ts).
 * - « none » : aucune source : « Lecture » et « Télécharger » laissent la place à la bande-annonce.
 * Les extensions sont dans la config chiffrée : leur nombre est retenu sur l'appareil, lié à la config qui l'a donné
 * (empreinte), et relu une fois par config inconnue. Tant qu'il est inconnu, on suppose une extension : jamais de
 * « Lecture » caché à tort. */

import { decodeConfig } from '../data/configApi';
import { getBase, getConfig } from '../data/config';
import { isDemo } from '../data/demo';
import { getServers } from './store';

const KEY = 'laststream.sourcePresence';
export const SOURCE_PRESENCE_CHANGED = 'ls:source-presence-changed';

export type SourceMode = 'open' | 'owned' | 'none';
interface Memo { sig: string; n: number }

/** Empreinte courte d'une config chiffrée (FNV-1a 32 bits) : la config elle-même n'est pas recopiée. */
export function configSig(cfg: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < cfg.length; i++) {
    h ^= cfg.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + '.' + cfg.length.toString(36);
}

/** Extensions amont activées d'une liste de sources décodée (les autres types ne sont jamais interrogés). */
export function countEnabledAddons(sources: unknown): number {
  if (!Array.isArray(sources)) return 0;
  return sources.filter((s) => !!s && typeof s === 'object' && (s as { type?: unknown }).type === 'upstream' &&
    (s as { enabled?: unknown }).enabled !== false && !!(s as { url?: unknown }).url).length;
}

/** Extensions de la config : vrai, faux, ou null (inconnu pour cette config). */
export function addonsKnown(cfg: string, memo: Memo | null): boolean | null {
  if (!cfg) return false;
  if (memo && memo.sig === configSig(cfg)) return memo.n > 0;
  return null;
}

/** Décision pure. `servers` : serveurs de médias activés ; `addons` : extensions activées (null : inconnu). */
export function decideMode(servers: number, addons: boolean | null): SourceMode {
  if (addons !== false) return 'open';
  return servers > 0 ? 'owned' : 'none';
}

function readMemo(): Memo | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    return v && typeof v.sig === 'string' && typeof v.n === 'number' ? v : null;
  } catch { return null; }
}

function emit(): void {
  try { globalThis.dispatchEvent?.(new Event(SOURCE_PRESENCE_CHANGED)); } catch { /* hors navigateur */ }
}

/** Retient le nombre d'extensions activées de la config `cfg` (appelé dès que les réglages l'ont décodée). */
export function rememberSources(cfg: string, sources: unknown): void {
  if (!cfg) return;
  const next: Memo = { sig: configSig(cfg), n: countEnabledAddons(sources) };
  const prev = readMemo();
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* stockage plein : relu au prochain démarrage */ }
  if (!prev || prev.sig !== next.sig || (prev.n > 0) !== (next.n > 0)) emit();
}

/** Config décodée par les réglages : retient ses extensions et la renvoie telle quelle. */
export function rememberDecoded<T extends { sources?: unknown } | null>(cfg: string, decoded: T): T {
  if (decoded) rememberSources(cfg, decoded.sources);
  return decoded;
}

let pending = '';
/** Relit une fois les extensions d'une config inconnue (en arrière-plan) ; prévient la page si la réponse change. */
function learn(cfg: string): void {
  const base = getBase();
  if (!base || pending === cfg) return;
  pending = cfg;
  void decodeConfig(cfg, base).then((d) => {
    if (d && getConfig() === cfg) rememberSources(cfg, d.sources);
  }, () => undefined);
}

export function sourceMode(): SourceMode {
  if (isDemo()) return 'open';
  const cfg = getConfig();
  const addons = addonsKnown(cfg, readMemo());
  if (addons === null) learn(cfg);
  return decideMode(getServers().filter((s) => s.enabled).length, addons);
}
