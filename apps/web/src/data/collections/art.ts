import { type Folder, folderBackdrops } from './engine';

const STORE_KEY = 'laststream.ctart.v1';
const TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 500;
const PER_TILE = 3;

type Entry = [at: number, paths: string[]];
type Store = Record<string, Entry>;

const isPath = (v: unknown): v is string => typeof v === 'string' && /^\/[\w-]+\.(jpg|png|webp)$/i.test(v);

function readStore(): Store {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) ?? 'null');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(store: Store): void {
  const ids = Object.keys(store);
  if (ids.length > MAX_ENTRIES) {
    ids.sort((a, b) => (store[a]?.[0] ?? 0) - (store[b]?.[0] ?? 0)).slice(0, ids.length - MAX_ENTRIES).forEach((id) => { delete store[id]; });
  }
  try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(store)); } catch {}
}

export function storedArt(id: string, now: number = Date.now()): string[] | null {
  const e = readStore()[id];
  if (!Array.isArray(e) || typeof e[0] !== 'number' || !Array.isArray(e[1]) || now - e[0] > TTL_MS || now < e[0]) return null;
  const paths = e[1].filter(isPath);
  return paths.length ? paths : null;
}

export async function folderArt(folder: Folder, now: number = Date.now()): Promise<string[]> {
  const kept = storedArt(folder.id, now);
  if (kept) return kept;
  const paths = (await folderBackdrops(folder)).filter(isPath);
  if (paths.length) {
    const store = readStore();
    store[folder.id] = [now, paths];
    writeStore(store);
  }
  return paths;
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

export function dailyArt(id: string, paths: readonly string[], now: Date = new Date()): string[] {
  const n = Math.min(PER_TILE, paths.length);
  if (!n) return [];
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  const start = (hash(id) + day) % paths.length;
  return Array.from({ length: n }, (_, i) => paths[(start + i) % paths.length] as string);
}
