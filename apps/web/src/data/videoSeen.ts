/* Vidéos YouTube vues (espace Streaming, flag « youtube-twitch ») : coche « Vu » des cartes, par profil.
 * Synchronisées entre appareils dans un réglage du profil (`channelsSeen`) : identifiants de 11 caractères collés bout à bout,
 * la plus récente d'abord, pour tenir dans les 4 Ko d'un réglage (SEEN_MAX vidéos). Copie sur l'appareil pour l'affichage immédiat.
 * Remplies par le lecteur (vidéo vue à 90 %), à la main (bouton ou clic droit) et par l'import de l'historique Google Takeout. */
import { auth, isServerMode } from './auth';
import * as api from './userApi';

/** 4096 octets par réglage, guillemets JSON compris : 370 identifiants de 11 caractères au plus. */
export const SEEN_MAX = 370;
export const SEEN_SETTING = 'channelsSeen';
export const SEEN_EVENT = 'laststream:ytseen';
/** Part de la vidéo à partir de laquelle elle compte comme vue (générique et écran de fin compris). */
export const SEEN_RATIO = 0.9;

const ID = /^[A-Za-z0-9_-]{11}$/;
const profileId = (): string => auth.profile?.id ?? 'local';
const storageKey = (): string => 'laststream.ytSeen.' + profileId();

/** Liste → chaîne compacte (identifiants valides, sans doublon, bornée). */
export function encodeSeen(ids: readonly string[]): string {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.size >= SEEN_MAX) break;
    if (ID.test(id)) seen.add(id);
  }
  return [...seen].join('');
}

/** Chaîne compacte → liste (morceaux de 11 caractères ; une valeur abîmée donne une liste vide). */
export function decodeSeen(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw.length % 11 !== 0 || !/^[A-Za-z0-9_-]*$/.test(raw)) return [];
  const out: string[] = [];
  for (let i = 0; i < raw.length && out.length < SEEN_MAX; i += 11) out.push(raw.slice(i, i + 11));
  return [...new Set(out)];
}

let list: string[] | null = null;
let set = new Set<string>();
let loadedFor = '';

function use(ids: string[]): void {
  list = ids;
  set = new Set(ids);
}

function ensure(): void {
  if (list !== null && loadedFor === profileId()) return;
  loadedFor = profileId();
  let raw: string | null = null;
  try { raw = localStorage.getItem(storageKey()); } catch { /* lu comme vide */ }
  use(decodeSeen(raw));
}

function notify(): void {
  try { window.dispatchEvent(new Event(SEEN_EVENT)); } catch { /* hors navigateur */ }
}

async function save(ids: string[]): Promise<void> {
  const packed = encodeSeen(ids);
  use(decodeSeen(packed));
  try { localStorage.setItem(storageKey(), packed); } catch { /* stockage plein : gardé en mémoire */ }
  notify();
  if (isServerMode()) await api.putSettings(profileId(), { [SEEN_SETTING]: packed });
}

/** Vidéos vues du profil, la plus récente d'abord. */
export function seenVideos(): string[] {
  ensure();
  return list ?? [];
}

export function isVideoSeen(id: string): boolean {
  ensure();
  return set.has(id);
}

/** Coche ou décoche une vidéo. Ne fait rien (ni écriture ni appel) si l'état ne change pas. */
export async function setVideoSeen(id: string, on: boolean): Promise<void> {
  if (!ID.test(id) || isVideoSeen(id) === on) return;
  const rest = seenVideos().filter((x) => x !== id);
  await save(on ? [id, ...rest] : rest);
}

/**
 * Ajoute des vidéos vues (import de l'historique, du plus récent au plus ancien), devant les anciennes.
 * Renvoie le nombre de vidéos qui n'étaient pas encore cochées et qui ont trouvé leur place.
 */
export async function addSeenVideos(ids: readonly string[]): Promise<number> {
  const before = new Set(seenVideos());
  const merged = decodeSeen(encodeSeen([...ids, ...seenVideos()]));
  const added = merged.filter((x) => !before.has(x)).length;
  if (added > 0) await save(merged);
  return added;
}

/** Valeur du réglage lue sur le compte (par data/channels, avec les chaînes suivies) : elle remplace la copie de l'appareil.
 * Renvoie true si la liste a changé. */
export function applySeenSetting(raw: unknown): boolean {
  ensure();
  if (typeof raw !== 'string' || raw === encodeSeen(seenVideos())) return false;
  use(decodeSeen(raw));
  try { localStorage.setItem(storageKey(), encodeSeen(seenVideos())); } catch { /* gardé en mémoire */ }
  notify();
  return true;
}

/** Visionnage lu dans l'historique : vidéo et chaîne (identifiant UC…, vide si inconnue). */
export interface WatchedEntry {
  id: string;
  ch: string;
}

const WATCH_URL = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/;
const CHANNEL_URL = /https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/;

function fromJson(rows: unknown[]): WatchedEntry[] {
  const out: WatchedEntry[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as { header?: unknown; titleUrl?: unknown; details?: unknown; subtitles?: unknown };
    // YouTube Music a son propre en-tête ; les publicités portent des « details » (« From Google Ads »).
    if (row.header !== 'YouTube' || typeof row.titleUrl !== 'string' || Array.isArray(row.details)) continue;
    const id = WATCH_URL.exec(row.titleUrl)?.[1];
    if (!id) continue;
    const sub: unknown = Array.isArray(row.subtitles) ? row.subtitles[0] : null;
    const url = sub && typeof sub === 'object' && typeof (sub as { url?: unknown }).url === 'string' ? (sub as { url: string }).url : '';
    out.push({ id, ch: CHANNEL_URL.exec(url)?.[1] ?? '' });
  }
  return out;
}

function fromHtml(text: string): WatchedEntry[] {
  const out: WatchedEntry[] = [];
  // Une cellule par visionnage ; les publicités portent « Google Ads ». YouTube Music pointe vers music.youtube.com.
  for (const cell of text.split('<div class="outer-cell')) {
    if (cell.includes('Google Ads')) continue;
    const id = /https:\/\/www\.youtube\.com\/watch\?v(?:=|&#61;)([A-Za-z0-9_-]{11})/.exec(cell)?.[1];
    if (id) out.push({ id, ch: CHANNEL_URL.exec(cell)?.[1] ?? '' });
  }
  return out;
}

/**
 * Historique des vidéos vues exporté par Google Takeout (« YouTube et YouTube Music » › historique), en JSON
 * (watch-history.json) ou en HTML (watch-history.html), dans l'ordre du fichier : le plus récent d'abord, sans doublon.
 * Rien n'est lu sur le compte Google : le fichier reste sur l'appareil.
 */
export function parseWatchHistory(text: string): WatchedEntry[] {
  let rows: unknown = null;
  if (text.trimStart().startsWith('[')) {
    try { rows = JSON.parse(text); } catch { /* lu comme du HTML */ }
  }
  const all = Array.isArray(rows) ? fromJson(rows) : fromHtml(text);
  const seen = new Set<string>();
  return all.filter((e) => !seen.has(e.id) && !!seen.add(e.id));
}

/** Vidéos à cocher : celles des chaînes suivies d'abord (ce sont elles qui s'affichent), puis les autres s'il reste de la place. */
export function pickWatched(entries: readonly WatchedEntry[], followed: ReadonlySet<string>): string[] {
  const mine = entries.filter((e) => followed.has(e.ch)).map((e) => e.id);
  const rest = entries.filter((e) => !followed.has(e.ch)).map((e) => e.id);
  return [...mine, ...rest].slice(0, SEEN_MAX);
}

/** Tests : oublie l'état en mémoire. */
export function resetSeenForTests(): void {
  list = null;
  set = new Set();
  loadedFor = '';
}
