/*
 * Ordre choisi à la main dans « Ma liste » (« À regarder plus tard » et « Ma bibliothèque ») : glisser-déposer à la souris,
 * appui long puis glisser au doigt, OK maintenu à la télécommande (ui/listReorder.js).
 *
 * L'ordre est une liste de clés de titres (`movie:123`, `tv:456`), gardée par profil sur l'appareil et, en mode serveur,
 * dans les réglages du profil (`listOrder.later`, `listOrder.library`) : il suit le profil d'un appareil à l'autre.
 * Le serveur garde 4 Ko par réglage : les clés y sont écrites en abrégé (`m2n9`, identifiant TMDB en base 36), soit plus
 * de 500 titres. Un titre absent de l'ordre (ajouté depuis, ou au-delà de la limite) passe en tête, derniers ajouts
 * d'abord, comme dans le tri par défaut.
 */
import { auth, isServerMode } from './auth';
import * as api from './userApi';

export type OrderedList = 'later' | 'library';

const SETTING_MAX_BYTES = 4000;
const settingKey = (list: OrderedList): string => 'listOrder.' + list;
const storageKey = (list: OrderedList): string => 'laststream.listorder.' + list + '.' + (auth.profile?.id ?? 'local');

/** `movie:123` → `m3f` ; `tv:456` → `tco`. Un identifiant non numérique est gardé tel quel derrière `~`. */
export function encodeKey(key: string): string {
  const i = key.indexOf(':');
  const type = key.slice(0, i);
  const id = key.slice(i + 1);
  const p = type === 'movie' ? 'm' : type === 'tv' ? 't' : '';
  if (!p || !id) return '';
  return /^[1-9]\d{0,15}$/.test(id) ? p + Number(id).toString(36) : p + '~' + id.replace(/,/g, '');
}

export function decodeKey(code: string): string {
  const type = code[0] === 'm' ? 'movie' : code[0] === 't' ? 'tv' : '';
  const rest = code.slice(1);
  if (!type || !rest) return '';
  if (rest[0] === '~') return rest.length > 1 ? type + ':' + rest.slice(1) : '';
  if (!/^[0-9a-z]+$/.test(rest)) return '';
  return type + ':' + parseInt(rest, 36);
}

/** Ordre abrégé pour le réglage du serveur, coupé pour tenir dans sa limite (les derniers titres sautent). */
export function encodeOrder(keys: string[]): string {
  let out = '';
  for (const k of keys) {
    const c = encodeKey(k);
    if (!c) continue;
    const next = out ? out + ',' + c : c;
    if (next.length > SETTING_MAX_BYTES) break;
    out = next;
  }
  return out;
}

export function decodeOrder(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of raw.split(',')) {
    const k = decodeKey(c);
    if (k && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  return out;
}

/**
 * Range `items` (déjà triés par défaut, derniers ajouts d'abord) selon `order` : les titres absents de l'ordre restent en
 * tête dans leur ordre d'arrivée, puis viennent les autres dans l'ordre choisi.
 */
export function applyOrder<T extends { key: string }>(items: T[], order: string[]): T[] {
  const rank = new Map(order.map((k, i) => [k, i]));
  const fresh = items.filter((it) => !rank.has(it.key));
  const placed = items.filter((it) => rank.has(it.key)).sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  return [...fresh, ...placed];
}

/**
 * Nouvel ordre complet après un déplacement dans une vue partielle (filtre Films, page pas encore chargée) : les titres
 * visibles reprennent les places qu'ils occupaient dans `base`, dans leur nouvel ordre ; les autres ne bougent pas.
 */
export function mergeVisible(base: string[], visible: string[]): string[] {
  const shown = new Set(visible);
  const known = new Set(base);
  const extra = visible.filter((k) => !known.has(k));
  const full = [...extra, ...base];
  let i = 0;
  return full.map((k) => (shown.has(k) ? (visible[i++] ?? k) : k));
}

/** Déplace l'élément `from` à la place `to` (copie). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const out = list.slice();
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

// ---- Stockage ----

function readLocal(list: OrderedList): string[] | null {
  try {
    const raw = localStorage.getItem(storageKey(list));
    return raw === null ? null : decodeOrder(raw);
  } catch {
    return null;
  }
}

function writeLocal(list: OrderedList, code: string): void {
  try {
    localStorage.setItem(storageKey(list), code);
  } catch {
    /* stockage indisponible : l'ordre vaut pour cette visite */
  }
}

/** Ordre choisi pour cette liste et ce profil, `null` s'il n'a jamais été réglé à la main. */
export function getOrder(list: OrderedList): string[] | null {
  return readLocal(list);
}

/** Enregistre l'ordre sur l'appareil, puis sur le compte en mode serveur. */
export async function setOrder(list: OrderedList, keys: string[]): Promise<void> {
  const code = encodeOrder(keys);
  writeLocal(list, code);
  if (isServerMode() && auth.profile) await api.putSettings(auth.profile.id, { [settingKey(list)]: code });
}

/** Relit les ordres du profil sur le compte (changés sur un autre appareil). Renvoie vrai si l'un d'eux a changé. */
export async function loadOrders(): Promise<boolean> {
  if (!isServerMode() || !auth.profile) return false;
  const id = auth.profile.id;
  try {
    const { settings } = await api.getSettings(id);
    if (auth.profile?.id !== id) return false;
    let changed = false;
    for (const list of ['later', 'library'] as const) {
      const raw = settings[settingKey(list)];
      if (typeof raw !== 'string') continue;
      let before: string | null = null;
      try { before = localStorage.getItem(storageKey(list)); } catch { /* lu comme absent */ }
      if (before === raw) continue;
      writeLocal(list, raw);
      changed = true;
    }
    return changed;
  } catch {
    return false;
  }
}
