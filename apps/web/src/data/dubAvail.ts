import { ltUrl } from './config';
import { postLt } from './lt';
import type { DeviceTarget, StreamsResult } from './sources';
import type { Stream } from './stream';
import { requestJson } from './transport';
import { firstDub, searchDeps, searchDub } from './vfWatch';
import { getLangPrefs } from './langPrefs';
import { DUB_LANGS, type VfWatch } from './vfWatchStore';

export type DubState = 1 | 0 | -1;
type Entry = [DubState, number];
type Table = Record<string, Entry>;
export interface DubRef { id: string; season: number; episode: number; lang: string }
export interface DubEp { episode: number; airDate?: string }
export interface DubMark { dubbed: boolean; sure: boolean }

export const PER_OPEN = 3;
export const PER_DAY = 30;
export const GAP_MS = 4_000;
export const PAUSE_MS = 3_600_000;
const HOUR_S = 3600;
const DAY_S = 24 * HOUR_S;
const YES_S = 90 * DAY_S;
const NO_S = 12 * HOUR_S;
const OLD_NO_S = 14 * DAY_S;
const OLD_AFTER_MS = 90 * DAY_S * 1000;
const MAX_KEYS = 60;

export interface DubDeps {
  probe: (ref: DubRef) => Promise<DubState>;
  sharedRead: (keys: string[]) => Promise<Record<string, unknown>>;
  sharedWrite: (verdicts: Array<{ key: string; ok: boolean }>) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  store: Pick<Storage, 'getItem' | 'setItem'> | null;
}

type NoteDeps = Pick<DubDeps, 'now' | 'store' | 'sharedWrite'>;

const BUDGET_KEY = 'laststream.dubBudget';
const tableKey = (id: string, lang: string): string => `laststream.dub2:${lang}:${id}`;
const sharedKey = (r: DubRef): string => `dub2-${r.lang}:${r.id}:${r.season}:${r.episode}`;

const isEntry = (v: unknown): v is Entry => Array.isArray(v) && (v[0] === 1 || v[0] === 0 || v[0] === -1) && typeof v[1] === 'number';

function readJson(store: DubDeps['store'], key: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(store?.getItem(key) ?? '{}');
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
}
function writeJson(store: DubDeps['store'], key: string, value: unknown): void {
  try { store?.setItem(key, JSON.stringify(value)); } catch { }
}

function readTable(store: DubDeps['store'], id: string, lang: string): Table {
  return Object.fromEntries(Object.entries(readJson(store, tableKey(id, lang))).filter((e): e is [string, Entry] => isEntry(e[1])));
}

function merge(store: DubDeps['store'], id: string, lang: string, add: Table): void {
  const table = readTable(store, id, lang);
  for (const [k, e] of Object.entries(add)) if (!table[k] || table[k][1] <= e[1]) table[k] = e;
  writeJson(store, tableKey(id, lang), table);
}

function fresh(e: Entry | undefined, airDate: string | undefined, now: number): DubState | null {
  if (!e) return null;
  const age = now / 1000 - e[1];
  const old = !!airDate && now - Date.parse(airDate) > OLD_AFTER_MS;
  return age >= -60 && age < (e[0] === 1 ? YES_S : old ? OLD_NO_S : NO_S) ? e[0] : null;
}

const statesOf = (table: Table, season: number, eps: readonly DubEp[], now: number): Map<number, DubState> =>
  new Map(eps.flatMap((e) => {
    const s = fresh(table[`${season}:${e.episode}`], e.airDate, now);
    return s === null ? [] : [[e.episode, s] as const];
  }));

export function inferDubs(states: ReadonlyMap<number, DubState>, eps: readonly DubEp[]): Map<number, DubMark> {
  const yes = Math.max(-1, ...[...states].filter(([, s]) => s === 1).map(([e]) => e));
  const no = Math.min(Infinity, ...[...states].filter(([e, s]) => s === 0 && e > yes).map(([e]) => e));
  const out = new Map<number, DubMark>();
  for (const { episode } of eps) {
    const s = states.get(episode);
    if (s === 1 || s === 0) out.set(episode, { dubbed: s === 1, sure: true });
    else if (episode < yes) out.set(episode, { dubbed: true, sure: false });
    else if (episode > no) out.set(episode, { dubbed: false, sure: false });
  }
  return out;
}

export function nextProbe(states: ReadonlyMap<number, DubState>, eps: readonly DubEp[]): number | null {
  const marks = inferDubs(states, eps);
  const left = eps.map((e) => e.episode).filter((e) => !marks.has(e) && !states.has(e));
  const last = eps[eps.length - 1]?.episode;
  if (last !== undefined && left.includes(last)) return last;
  return left[left.length >> 1] ?? null;
}

function spend(deps: DubDeps): boolean {
  const day = new Date(deps.now()).toISOString().slice(0, 10);
  const b = readJson(deps.store, BUDGET_KEY);
  if (typeof b.until === 'number' && deps.now() < b.until) return false;
  const n = b.day === day && typeof b.n === 'number' ? b.n : 0;
  if (n >= PER_DAY) return false;
  writeJson(deps.store, BUDGET_KEY, { day, n: n + 1 });
  return true;
}
const pause = (deps: DubDeps): void => writeJson(deps.store, BUDGET_KEY, { ...readJson(deps.store, BUDGET_KEY), until: deps.now() + PAUSE_MS });

export interface SeasonDubs { id: string; season: number; lang: string; eps: readonly DubEp[]; alive: () => boolean; onMarks: (marks: Map<number, DubMark>) => void; ready?: Promise<unknown> | null }

let queue: Promise<void> = Promise.resolve();

export function seasonDubs(o: SeasonDubs, deps: DubDeps = defaultDeps()): Promise<void> {
  const show = (): Map<number, DubState> => {
    const states = statesOf(readTable(deps.store, o.id, o.lang), o.season, o.eps, deps.now());
    if (o.alive()) o.onMarks(inferDubs(states, o.eps));
    return states;
  };
  if (!o.eps.length) return Promise.resolve();
  show();
  queue = queue.then(() => run(o, deps, show)).catch(() => undefined);
  return queue;
}

async function run(o: SeasonDubs, deps: DubDeps, show: () => Map<number, DubState>): Promise<void> {
  if (!o.alive()) return;
  const keys = o.eps.slice(-MAX_KEYS).map((e) => sharedKey({ ...o, episode: e.episode }));
  const shared = await deps.sharedRead(keys).catch(() => ({} as Record<string, unknown>));
  const prefix = `dub2-${o.lang}:${o.id}:`;
  merge(deps.store, o.id, o.lang, Object.fromEntries(Object.entries(shared).filter((e): e is [string, Entry] => e[0].startsWith(prefix) && isEntry(e[1])).map(([k, e]) => [k.slice(prefix.length), e])));
  show();
  await o.ready?.catch(() => undefined);
  for (let i = 0; i < PER_OPEN; i += 1) {
    await deps.wait(GAP_MS);
    if (!o.alive()) return;
    const episode = nextProbe(show(), o.eps);
    if (episode === null || !spend(deps)) return;
    const ref: DubRef = { id: o.id, season: o.season, episode, lang: o.lang };
    let state: DubState;
    try { state = await deps.probe(ref); } catch { pause(deps); return; }
    record(ref, state, deps);
    show();
  }
}

function record(ref: DubRef, state: DubState, deps: NoteDeps): void {
  const { id, season, episode, lang } = ref;
  const known = readTable(deps.store, id, lang)[`${season}:${episode}`];
  const at = Math.floor(deps.now() / 1000);
  if (known && known[0] === state && at - known[1] < HOUR_S) return;
  merge(deps.store, id, lang, { [`${season}:${episode}`]: [state, at] });
  if (state !== -1) void deps.sharedWrite([{ key: sharedKey(ref), ok: state === 1 }]).catch(() => undefined);
}

export function noteSearch(ref: DubRef, streams: readonly Stream[], complete: boolean, deps: NoteDeps = defaultDeps()): void {
  if (firstDub(streams, ref.lang)) record(ref, 1, deps);
  else if (complete && streams.length) record(ref, 0, deps);
}

export function noteRequest(req: { id: string; season?: number | null; episode?: number | null }, streams: readonly Stream[], complete: boolean): void {
  const lang = getLangPrefs().audio;
  if (req.season == null || req.episode == null || !DUB_LANGS.includes(lang)) return;
  noteSearch({ id: req.id, season: req.season, episode: req.episode, lang }, streams, complete);
}

export async function probeDub(w: VfWatch, search: Parameters<typeof searchDub>[1]): Promise<DubState> {
  let copies = 0;
  let pending = false;
  let deviceSilent = false;
  const tag = await searchDub(w, {
    wait: search.wait,
    streams: async (imdb: string, x: VfWatch): Promise<StreamsResult> => {
      const res = await search.streams(imdb, x);
      copies += res.streams.length;
      pending = res.pending.length > 0;
      return res;
    },
    device: async (targets: DeviceTarget[]): Promise<Stream[]> => {
      const out = await search.device(targets);
      copies += out.length;
      deviceSilent = out.length === 0;
      return out;
    },
  });
  if (tag === undefined) throw new Error('dub-search-failed');
  if (tag) return 1;
  return copies > 0 && !pending && !deviceSilent ? 0 : -1;
}

function defaultDeps(): DubDeps {
  const search = searchDeps();
  return {
    probe: ({ id, season, episode, lang }) => probeDub({ key: 'tv:' + id, title: '', poster: '', season, episode, series: false, lang, addedAt: 0 }, search),
    sharedRead: async (keys) => (await requestJson<{ verdicts?: Record<string, unknown> }>(ltUrl('docs-avail', { keys: keys.join(',') }), { timeoutMs: 4_000 }))?.verdicts ?? {},
    sharedWrite: async (verdicts) => { await postLt('docs-avail', { verdicts }, { timeoutMs: 8_000 }); },
    wait: search.wait,
    now: () => Date.now(),
    store: globalThis.localStorage ?? null,
  };
}
