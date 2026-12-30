import { auth, isServerMode } from './auth';
import * as api from './userApi';

export type OrderedList = 'later' | 'library';

const SETTING_MAX_BYTES = 4000;
const settingKey = (list: OrderedList): string => 'listOrder.' + list;
const storageKey = (list: OrderedList): string => 'laststream.listorder.' + list + '.' + (auth.profile?.id ?? 'local');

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

export function applyOrder<T extends { key: string }>(items: T[], order: string[]): T[] {
  const rank = new Map(order.map((k, i) => [k, i]));
  const fresh = items.filter((it) => !rank.has(it.key));
  const placed = items.filter((it) => rank.has(it.key)).sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  return [...fresh, ...placed];
}

export function mergeVisible(base: string[], visible: string[]): string[] {
  const shown = new Set(visible);
  const known = new Set(base);
  const extra = visible.filter((k) => !known.has(k));
  const full = [...extra, ...base];
  let i = 0;
  return full.map((k) => (shown.has(k) ? (visible[i++] ?? k) : k));
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const out = list.slice();
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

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
  }
}

export function getOrder(list: OrderedList): string[] | null {
  return readLocal(list);
}

export async function setOrder(list: OrderedList, keys: string[]): Promise<void> {
  const code = encodeOrder(keys);
  writeLocal(list, code);
  if (isServerMode() && auth.profile) await api.putSettings(auth.profile.id, { [settingKey(list)]: code });
}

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
      try { before = localStorage.getItem(storageKey(list)); } catch {}
      if (before === raw) continue;
      writeLocal(list, raw);
      changed = true;
    }
    return changed;
  } catch {
    return false;
  }
}
