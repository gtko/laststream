import { auth, isKidProfile, kidMaxAge } from './auth';
import { getRegion } from './prefs';
import { getLocale } from '../i18n';

export interface GhostCard {
  n: string;
  h?: string;
  i?: string;
}
export interface GhostRow {
  id: string;
  t: string;
  y?: number;
  w?: number;
  m?: number;
  c: GhostCard[];
}
export interface HomeMemory {
  vw: number;
  rows: Record<string, GhostRow[]>;
  off: string[];
}

export const MEMORY_CARDS = 10;
const MEMORY_BLOCKS = 80;
const ROWS_PER_BLOCK = 6;
const storageKey = (): string => 'laststream.homerows.' + (auth.profile?.id ?? 'local');
const signature = (): string => [getLocale(), getRegion().code, isKidProfile() ? 'k' + kidMaxAge() : ''].join('|');

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 120) : '');
const size = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 && v < 4000 ? Math.round(v) : undefined);

function parseCard(v: unknown): GhostCard | null {
  if (!isRecord(v)) return null;
  const card: GhostCard = { n: text(v.n) };
  if (typeof v.h === 'string' && v.h.startsWith('#/')) card.h = v.h;
  if (typeof v.i === 'string' && /^https?:\/\//.test(v.i)) card.i = v.i;
  return card;
}

function parseRow(v: unknown): GhostRow | null {
  if (!isRecord(v) || !Array.isArray(v.c)) return null;
  const row: GhostRow = { id: text(v.id), t: text(v.t), c: v.c.slice(0, MEMORY_CARDS).map(parseCard).filter((c): c is GhostCard => c !== null) };
  for (const k of ['y', 'w', 'm'] as const) {
    const n = size(v[k]);
    if (n) row[k] = n;
  }
  return row;
}

export function parseMemory(raw: string | null, sig: string): HomeMemory {
  const empty: HomeMemory = { vw: 0, rows: {}, off: [] };
  let v: unknown = null;
  try { v = JSON.parse(raw ?? ''); } catch { return empty; }
  if (!isRecord(v) || v.sig !== sig || !isRecord(v.rows)) return empty;
  const rows: HomeMemory['rows'] = {};
  for (const [id, list] of Object.entries(v.rows).slice(0, MEMORY_BLOCKS)) {
    const ok = (Array.isArray(list) ? list : []).slice(0, ROWS_PER_BLOCK).map(parseRow).filter((r): r is GhostRow => r !== null);
    if (ok.length) rows[id] = ok;
  }
  return { vw: size(v.vw) ?? 0, rows, off: Array.isArray(v.off) ? v.off.filter((x): x is string => typeof x === 'string') : [] };
}

export function readMemory(): HomeMemory {
  try { return parseMemory(localStorage.getItem(storageKey()), signature()); } catch { return parseMemory(null, ''); }
}

export function writeMemory(m: HomeMemory): void {
  try { localStorage.setItem(storageKey(), JSON.stringify({ sig: signature(), ...m })); } catch { return; }
}
