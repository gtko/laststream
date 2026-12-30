import { getIndex, getServers, MEDIA_SERVERS_CHANGED } from './store';
import type { IndexedTitle } from './types';
import { notifyHomeChange, setOwnedFilter } from '../data/homeFilters';
import { sourceMode, SOURCE_PRESENCE_CHANGED } from './presence';

export const OWNED_CHANGED = 'ls:owned-changed';
const PREF_KEY = 'laststream.ownedOnly';

export function ownedKeysOf(t: Pick<IndexedTitle, 'type' | 'tmdb' | 'imdb'>): string[] {
  const out: string[] = [];
  if (t.tmdb) out.push(t.type + ':' + t.tmdb);
  if (t.imdb) out.push('imdb:' + t.imdb);
  return out;
}

let owned: Set<string> | null = null;
let loading: Promise<void> | null = null;

async function load(): Promise<void> {
  const next = new Set<string>();
  for (const s of getServers()) {
    if (!s.enabled) continue;
    const idx = await getIndex(s.id).catch(() => null);
    for (const t of idx?.titles ?? []) for (const k of ownedKeysOf(t)) next.add(k);
  }
  owned = next;
  if (sourceMode() === 'owned') notifyHomeChange();
  try { globalThis.dispatchEvent?.(new Event(OWNED_CHANGED)); } catch {}
}

function reload(): Promise<void> {
  loading = load().finally(() => { loading = null; });
  return loading;
}

export function ownsTitle(key: string, imdb?: string): boolean | null {
  if (!owned) { if (!loading) void reload(); return null; }
  return owned.has(key) || (!!imdb && owned.has('imdb:' + imdb));
}

export function canPlayTitle(key: string, imdb?: string): boolean {
  const mode = sourceMode();
  if (mode === 'open') return true;
  if (mode === 'none') return false;
  return ownsTitle(key, imdb) === true;
}

export function getOwnedOnly(): boolean {
  try { return localStorage.getItem(PREF_KEY) !== '0'; } catch { return true; }
}
export function setOwnedOnly(on: boolean): void {
  try { localStorage.setItem(PREF_KEY, on ? '1' : '0'); } catch {}
  notifyHomeChange();
}

export function ownedHomeFilter(mode: string, on: boolean, set: ReadonlySet<string> | null): ((key: string) => boolean) | null {
  if (mode !== 'owned' || !on || !set) return null;
  return (key) => set.has(key);
}

setOwnedFilter(() => {
  const mode = sourceMode();
  const f = ownedHomeFilter(mode, getOwnedOnly(), mode === 'owned' ? owned : null);
  if (mode === 'owned' && !owned && !loading) void reload();
  return f;
});

if (typeof window !== 'undefined') {
  window.addEventListener(MEDIA_SERVERS_CHANGED, () => { void reload(); });
  window.addEventListener(SOURCE_PRESENCE_CHANGED, () => { notifyHomeChange(); });
}
