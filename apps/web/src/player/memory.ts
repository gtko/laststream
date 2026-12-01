/*
 * Choix de pistes retenus par titre (série entière ou film) : langue audio, sous-titres. Choisir une langue sur un
 * épisode la garde pour les suivants. Propres à chaque profil, et synchronisés avec le compte (les plus récents) par les
 * réglages du profil : `memorySnapshot` / `mergeMemorySnapshot`, voir data/prefsSync.ts.
 */
import { getSession } from '../data/session';

export interface TitleMemory {
  /** Code de langue audio (fr, en…). */
  audio?: string;
  /** `off` ou code de langue des sous-titres. */
  sub?: string;
}

/** Ancienne clé commune à tous les profils de l'appareil (avant LAST-1681) : reprise par les profils adultes seulement. */
const LEGACY_KEY = 'laststream.player.memory';
const MAX_ENTRIES = 300;
/** Titres envoyés au compte : les plus récents, sous la limite de 4 Ko d'une valeur de réglage. */
const SYNC_ENTRIES = 80;
const SYNC_MAX_BYTES = 3500;

let kidProfile = (): boolean => false;
let pusher: () => void = () => undefined;

/** Branchements fournis par data/auth.ts (pas d'import direct : dépendance circulaire). */
export function setMemoryHooks(hooks: { isKid?: () => boolean; push?: () => void }): void {
  if (hooks.isKid) kidProfile = hooks.isKid;
  if (hooks.push) pusher = hooks.push;
}

const profileKey = (): string => {
  const id = getSession()?.profileId;
  return id ? LEGACY_KEY + '.' + id : LEGACY_KEY;
};

function parse(raw: string | null | undefined): Record<string, TitleMemory> | null {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, TitleMemory>) : null;
  } catch {
    return null;
  }
}

function readAll(): Record<string, TitleMemory> {
  const key = profileKey();
  let own: Record<string, TitleMemory> | null = null;
  try { own = parse(globalThis.localStorage?.getItem(key)); } catch { /* stockage indisponible */ }
  if (own || key === LEGACY_KEY || kidProfile()) return own ?? {};
  // Première lecture sur ce profil : les choix déjà retenus sur l'appareil, jamais pour un profil enfant.
  try { return parse(globalThis.localStorage?.getItem(LEGACY_KEY)) ?? {}; } catch { return {}; }
}

function writeAll(all: Record<string, TitleMemory>): void {
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete all[k];
  try { globalThis.localStorage?.setItem(profileKey(), JSON.stringify(all)); } catch { /* quota */ }
}

export function getMemory(titleKey: string): TitleMemory {
  const m = readAll()[titleKey];
  return m && typeof m === 'object' ? m : {};
}

export function remember(titleKey: string, patch: TitleMemory): void {
  const all = readAll();
  // Le plus récent en dernier ; on garde les 300 derniers titres.
  const merged = { ...all[titleKey], ...patch };
  delete all[titleKey];
  all[titleKey] = merged;
  writeAll(all);
  pusher();
}

/** Nombre de titres dont les langues sont retenues. */
export function rememberedCount(): number {
  return Object.keys(readAll()).length;
}

/** Oublie toutes les langues retenues de ce profil (les réglages s'appliquent de nouveau partout). */
export function forgetAllMemory(): void {
  writeAll({});
  pusher();
}

/** Forme envoyée au compte : `{ titre: [audio, sous-titres] }`, chaînes vides pour « non retenu ». */
export type MemorySnapshot = Record<string, [string, string]>;

/** Les titres les plus récents, pour les réglages du profil (moins de 3,5 Ko). */
export function memorySnapshot(): MemorySnapshot {
  const entries = Object.entries(readAll()).slice(-SYNC_ENTRIES);
  const pick = (from: number): MemorySnapshot => Object.fromEntries(entries.slice(from).map(([k, m]) => [k, [m.audio || '', m.sub || '']]));
  let from = 0;
  let out = pick(from);
  while (from < entries.length && JSON.stringify(out).length > SYNC_MAX_BYTES) out = pick(from += 10);
  return out;
}

const okLang = (v: unknown): v is string => typeof v === 'string' && /^[a-z]{2,3}$|^off$/.test(v);

/** Reprend les choix retenus sur un autre appareil : ceux du compte remplacent ceux de l'appareil pour les mêmes titres. */
export function mergeMemorySnapshot(snap: unknown): void {
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return;
  const all = readAll();
  for (const [k, v] of Object.entries(snap as Record<string, unknown>)) {
    if (!Array.isArray(v) || k.length > 200) continue;
    const m: TitleMemory = {};
    if (okLang(v[0]) && v[0] !== 'off') m.audio = v[0];
    if (okLang(v[1])) m.sub = v[1];
    if (!m.audio && !m.sub) continue;
    delete all[k];
    all[k] = m;
  }
  writeAll(all);
}

// ---------- Calage des sous-titres, par fichier et par piste ----------

export interface SubSync {
  /** Décalage en secondes (positif : sous-titres plus tard). */
  offset: number;
  /** Rapport de vitesse (1 : aucun). */
  rate: number;
}

const SYNC_KEY = 'laststream.player.subsync';

/** Clé d'un fichier : nom + taille (deux releases différentes ne partagent pas leur calage). */
export function fileKey(filename: string, size: number): string {
  return (filename || 'inconnu').toLowerCase() + '|' + (size > 0 ? Math.round(size) : 0);
}

function readSync(): Record<string, SubSync> {
  try {
    const raw = globalThis.localStorage?.getItem(SYNC_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, SubSync>) : {};
  } catch {
    return {};
  }
}

export function getSubSync(file: string, subKey: string): SubSync | null {
  const v = readSync()[file + '#' + subKey];
  return v && Number.isFinite(v.offset) && Number.isFinite(v.rate) ? v : null;
}

export function setSubSync(file: string, subKey: string, sync: SubSync): void {
  const all = readSync();
  const k = file + '#' + subKey;
  delete all[k];
  if (sync.offset !== 0 || sync.rate !== 1) all[k] = sync;
  const keys = Object.keys(all);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete all[old];
  try { globalThis.localStorage?.setItem(SYNC_KEY, JSON.stringify(all)); } catch { /* quota */ }
}

// ---------- Sources lentes ou en échec, par titre (24 h) ----------

const BAD_KEY = 'laststream.player.badsources';
export const BAD_TTL_MS = 24 * 60 * 60 * 1000;

interface BadEntry { reason: string; at: number }

function readBad(): Record<string, Record<string, BadEntry>> {
  try {
    const raw = globalThis.localStorage?.getItem(BAD_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Record<string, BadEntry>>) : {};
  } catch {
    return {};
  }
}

/** Identité d'une source : torrent (infoHash) ou lien sans paramètres (les jetons changent d'une fois à l'autre). */
export function sourceKey(v: { stream: { url?: unknown; infoHash?: unknown } }): string {
  const s = v.stream;
  if (typeof s.infoHash === 'string' && s.infoHash) return 'h:' + s.infoHash.toLowerCase();
  if (typeof s.url === 'string') {
    try { const u = new URL(s.url); return 'u:' + u.origin + u.pathname; } catch { return 'u:' + s.url; }
  }
  return 'x:?';
}

export function markBad(title: string, source: string, reason: string, now = Date.now()): void {
  const all = readBad();
  const t = { ...all[title] };
  t[source] = { reason, at: now };
  all[title] = t;
  // On ne garde que les 100 derniers titres.
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k];
  try { globalThis.localStorage?.setItem(BAD_KEY, JSON.stringify(all)); } catch { /* quota */ }
}

/** Sources à éviter pour ce titre (moins de 24 h) : clé → raison. */
export function badSources(title: string, now = Date.now()): Map<string, string> {
  const out = new Map<string, string>();
  const t = readBad()[title] ?? {};
  for (const [k, e] of Object.entries(t)) if (e && now - e.at < BAD_TTL_MS) out.set(k, e.reason);
  return out;
}
