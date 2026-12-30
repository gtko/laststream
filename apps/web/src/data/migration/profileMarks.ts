import { userStore } from '../userStore';

const ANIME_PREFIX = 'laststream.animeTags:';
const DATES_PREFIX = 'laststream.importedWatchDates:';
const IMPORT_WINDOW_MS = 10 * 60_000;

const profileKey = (prefix: string): string => {
  let id = 'local';
  try { id = userStore.currentProfile().id || 'local'; } catch {}
  return prefix + id;
};

function read<T>(prefix: string, fallback: T): T {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(profileKey(prefix)) || 'null');
    return raw === null ? fallback : (raw as T);
  } catch {
    return fallback;
  }
}

function write(prefix: string, value: unknown): void {
  try { globalThis.localStorage?.setItem(profileKey(prefix), JSON.stringify(value)); } catch {}
}

export function animeKeys(): Set<string> {
  const raw = read<unknown>(ANIME_PREFIX, []);
  return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []);
}

export function tagAnime(keys: readonly string[]): void {
  const set = animeKeys();
  const before = set.size;
  keys.forEach((k) => set.add(k));
  if (set.size !== before) write(ANIME_PREFIX, [...set]);
}

type Dates = Record<string, { at: number; importedAt: number }>;

const readDates = (): Dates => {
  const raw = read<unknown>(DATES_PREFIX, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Dates) : {};
};

export function rememberWatchDate(key: string, at: number, importedAt = Date.now()): void {
  if (!(at > 0)) return;
  const all = readDates();
  if (all[key] && all[key].at >= at) return;
  all[key] = { at, importedAt };
  write(DATES_PREFIX, all);
}

export function effectiveWatchedAt(key: string, known: number): number {
  const d = readDates()[key];
  if (!d) return known;
  return !known || known <= d.importedAt + IMPORT_WINDOW_MS ? d.at : known;
}
