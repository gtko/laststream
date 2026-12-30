import type { Stream } from '../data/stream';
import type { SourceView } from '../sources/info';
import { overCap } from '../sources/resolutionCap';
import { webCompatOf, type WebCompatContext } from '../sources/webCompat';

const KEY = 'laststream.player.launch.v1';
export const LAUNCH_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 30;

export interface LaunchEntry {
  at: number;
  source: string;
  stream: Stream;
  imdb: string;
  lang: string;
}

type Store = Record<string, LaunchEntry>;

const isEntry = (v: unknown): v is LaunchEntry => {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return typeof e.at === 'number' && typeof e.source === 'string' && typeof e.imdb === 'string' && typeof e.lang === 'string'
    && !!e.stream && typeof e.stream === 'object';
};

function read(): Store {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Store = {};
    for (const [k, e] of Object.entries(v as Record<string, unknown>)) if (isEntry(e)) out[k] = e;
    return out;
  } catch {
    return {};
  }
}

function write(all: Store): void {
  try {
    const keys = Object.keys(all);
    const keep = keys.sort((a, b) => (all[b]?.at ?? 0) - (all[a]?.at ?? 0)).slice(0, MAX_ENTRIES);
    const out: Store = {};
    for (const k of keep) { const e = all[k]; if (e) out[k] = e; }
    globalThis.localStorage?.setItem(KEY, JSON.stringify(out));
  } catch {}
}

export function rememberLaunch(episode: string, entry: Omit<LaunchEntry, 'at'>, now = Date.now()): void {
  const all = read();
  all[episode] = { ...entry, at: now };
  write(all);
}

export function recallLaunch(episode: string, lang: string, now = Date.now()): LaunchEntry | null {
  const all = read();
  const e = all[episode];
  if (!e) return null;
  if (now - e.at >= LAUNCH_TTL_MS || e.at > now + 60_000 || e.lang !== lang) {
    delete all[episode];
    write(all);
    return null;
  }
  return e;
}

export function forgetLaunch(episode: string, source?: string): void {
  const all = read();
  const e = all[episode];
  if (!e || (source !== undefined && e.source !== source)) return;
  delete all[episode];
  write(all);
}

export function clearLaunchCache(): void {
  try { globalThis.localStorage?.removeItem(KEY); } catch {}
}

export const MEMORY_INDEX = -1;

export function reconcileLaunch<V extends { index: number }>(mine: V, loaded: readonly V[], keyOf: (v: V) => string, tried: ReadonlySet<number>): { view: V; tried: Set<number> } {
  const key = keyOf(mine);
  const view = loaded.find((v) => keyOf(v) === key) ?? mine;
  return { view, tried: new Set([...tried].map((i) => (i === mine.index ? view.index : i))) };
}

export interface LaunchCheck {
  compat: WebCompatContext;
  hasDebrid: boolean;
  bad: ReadonlySet<string>;
  keyOf: (v: SourceView) => string;
  maxHeight?: number | null;
}

export function launchUsable(view: SourceView, c: LaunchCheck): boolean {
  if (!view.playable) return false;
  if (view.client && !c.hasDebrid) return false;
  if (c.bad.has(c.keyOf(view))) return false;
  if (overCap(view.group, c.maxHeight ?? null)) return false;
  return webCompatOf(view, c.compat).level === 'ok';
}
