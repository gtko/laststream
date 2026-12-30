import { MEMORY_SYNC_KEY, MEMORY_SYNC_PENDING_KEY } from '../data/prefsSync';
import { getSession } from '../data/session';
import { isKidProfile, pushPrefs } from '../data/auth';

export interface TitleMemory {
  audio?: string;
  sub?: string;
}

const LEGACY_KEY = 'laststream.player.memory';
const MAX_ENTRIES = 300;
const SYNC_ENTRIES = 80;
const SYNC_MAX_BYTES = 3500;

const store = globalThis.localStorage as Storage | undefined;
const get = (k: string): string | null => { try { return store?.getItem(k) ?? null; } catch { return null; } };
const set = (k: string, v: string): void => { try { store?.setItem(k, v); } catch {} };

const profileKey = (): string => {
  const id = getSession()?.profileId;
  return id ? LEGACY_KEY + '.' + id : LEGACY_KEY;
};

function parse(raw: string | null): Record<string, unknown> | null {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const okLang = (v: unknown): v is string => typeof v === 'string' && /^[a-z]{2,3}$|^off$/.test(v);

function mergeSync(all: Record<string, TitleMemory>): void {
  const snap = parse(get(MEMORY_SYNC_KEY)) ?? {};
  for (const [k, v] of Object.entries(snap)) {
    if (!Array.isArray(v) || k.length > 200) continue;
    const m: TitleMemory = {};
    if (okLang(v[0]) && v[0] !== 'off') m.audio = v[0];
    if (okLang(v[1])) m.sub = v[1];
    if (!m.audio && !m.sub) continue;
    delete all[k];
    all[k] = m;
  }
}

function readAll(): Record<string, TitleMemory> {
  const key = profileKey();
  let all = parse(get(key)) as Record<string, TitleMemory> | null;
  if (!all) all = key === LEGACY_KEY || isKidProfile() ? {} : (parse(get(LEGACY_KEY)) as Record<string, TitleMemory> | null) ?? {};
  if (get(MEMORY_SYNC_PENDING_KEY)) {
    mergeSync(all);
    try { store?.removeItem(MEMORY_SYNC_PENDING_KEY); } catch {}
    writeAll(all, false);
  }
  return all;
}

function writeAll(all: Record<string, TitleMemory>, push = true): void {
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete all[k];
  set(profileKey(), JSON.stringify(all));
  set(MEMORY_SYNC_KEY, JSON.stringify(memorySnapshot(all)));
  if (push) pushPrefs();
}

export function getMemory(titleKey: string): TitleMemory {
  const m = readAll()[titleKey];
  return m && typeof m === 'object' ? m : {};
}

export function remember(titleKey: string, patch: TitleMemory): void {
  const all = readAll();
  const merged = { ...all[titleKey], ...patch };
  delete all[titleKey];
  all[titleKey] = merged;
  writeAll(all);
}

export function rememberedCount(): number {
  return Object.keys(readAll()).length;
}

export function forgetAllMemory(): void {
  writeAll({});
}

export function memorySnapshot(all: Record<string, TitleMemory> = readAll()): Record<string, [string, string]> {
  const entries = Object.entries(all).slice(-SYNC_ENTRIES);
  const pick = (from: number): Record<string, [string, string]> => Object.fromEntries(entries.slice(from).map(([k, m]) => [k, [m.audio || '', m.sub || '']]));
  let from = 0;
  let out = pick(from);
  while (from < entries.length && JSON.stringify(out).length > SYNC_MAX_BYTES) out = pick(from += 10);
  return out;
}

export interface SubSync {
  offset: number;
  rate: number;
  by?: 'hand' | 'auto2';
}

const SYNC_KEY = 'laststream.player.subsync';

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
  try { globalThis.localStorage?.setItem(SYNC_KEY, JSON.stringify(all)); } catch {}
}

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
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k];
  try { globalThis.localStorage?.setItem(BAD_KEY, JSON.stringify(all)); } catch {}
}

export function badSources(title: string, now = Date.now()): Map<string, string> {
  const out = new Map<string, string>();
  const t = readBad()[title] ?? {};
  for (const [k, e] of Object.entries(t)) if (e && now - e.at < BAD_TTL_MS) out.set(k, e.reason);
  return out;
}
