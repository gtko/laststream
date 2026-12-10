/* Titres présents sur les serveurs de médias activés (Plex, Jellyfin, Emby, dossiers, NAS, bibliothèque du débrideur…),
 * lus dans leurs index locaux (IndexedDB) : aucune requête réseau. Sert quand il n'y a que ces sources (mode « owned ») :
 * « Lecture » et « Télécharger » seulement pour un titre possédé, et l'option d'accueil « Seulement ce que je possède ». */

import { getIndex, getServers, MEDIA_SERVERS_CHANGED } from './store';
import type { IndexedTitle } from './types';
import { notifyHomeChange, setOwnedFilter } from '../data/homeFilters';
import { sourceMode, SOURCE_PRESENCE_CHANGED } from './presence';

export const OWNED_CHANGED = 'ls:owned-changed';
const PREF_KEY = 'laststream.ownedOnly';

/** Clés d'un titre d'index : `movie:550` (TMDB, comme les clés de l'app) et `imdb:tt0137523`. */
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
  try { globalThis.dispatchEvent?.(new Event(OWNED_CHANGED)); } catch { /* hors navigateur */ }
}

function reload(): Promise<void> {
  loading = load().finally(() => { loading = null; });
  return loading;
}

/** Le titre est-il sur un serveur de médias activé ? null tant que les index ne sont pas lus (lecture lancée). */
export function ownsTitle(key: string, imdb?: string): boolean | null {
  if (!owned) { if (!loading) void reload(); return null; }
  return owned.has(key) || (!!imdb && owned.has('imdb:' + imdb));
}

/** Lecture possible de ce titre : toujours avec une extension, jamais sans source, sinon seulement s'il est possédé. */
export function canPlayTitle(key: string, imdb?: string): boolean {
  const mode = sourceMode();
  if (mode === 'open') return true;
  if (mode === 'none') return false;
  return ownsTitle(key, imdb) === true;
}

/** Option d'accueil « Seulement ce que je possède » (par appareil, activée par défaut). */
export function getOwnedOnly(): boolean {
  try { return localStorage.getItem(PREF_KEY) !== '0'; } catch { return true; }
}
export function setOwnedOnly(on: boolean): void {
  try { localStorage.setItem(PREF_KEY, on ? '1' : '0'); } catch { /* stockage indisponible */ }
  notifyHomeChange();
}

/** Prédicat pur de l'accueil : seulement en mode « owned », option active et index lus ; sinon tout reste visible. */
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
  // Extensions ajoutées ou retirées : l'accueil passe du catalogue complet à « ce que je possède », ou l'inverse.
  window.addEventListener(SOURCE_PRESENCE_CHANGED, () => { notifyHomeChange(); });
}
