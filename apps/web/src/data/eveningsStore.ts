import { auth, isKidProfile, isServerMode } from './auth';
import { UserApiError } from './userApi';
import { getEvening, listEvenings, respondToEvening, type Evening, type EveningEvent, type EveningScope } from './socialV3Api';

export interface ScopeState {
  items: Evening[];
  nextCursor: string | null;
  loaded: boolean;
  loading: boolean;
  error: boolean;
  at: number;
}

const SCOPES: readonly EveningScope[] = ['upcoming', 'past', 'invites'];
const PAGE = 20;
const INVITES_PAGE = 50;
export const EVENINGS_MAX_AGE_MS = 30_000;

const fresh = (): ScopeState => ({ items: [], nextCursor: null, loaded: false, loading: false, error: false, at: 0 });
const freshAll = (): Record<EveningScope, ScopeState> => ({ upcoming: fresh(), past: fresh(), invites: fresh() });

let lists = freshAll();
let gen = 0;
const flights = new Map<EveningScope, Promise<void>>();
const stamps: Record<EveningScope, number> = { upcoming: 0, past: 0, invites: 0 };
const subs = new Set<() => void>();
const active: Record<EveningScope, number> = { upcoming: 0, past: 0, invites: 0 };
const firstReads: Record<EveningScope, number> = { upcoming: 0, past: 0, invites: 0 };
const resetSubs = new Set<() => void>();

export function onEveningsReset(fn: () => void): () => void {
  resetSubs.add(fn);
  return () => { resetSubs.delete(fn); };
}

const emit = (): void => {
  subs.forEach((fn) => {
    try { fn(); } catch {}
  });
};

export const eveningsAvailable = (): boolean => isServerMode() && !isKidProfile() && !!auth.profile;

export const getEveningList = (scope: EveningScope): ScopeState => lists[scope];

export function subscribeEvenings(fn: () => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

export function resetEvenings(): void {
  gen++;
  flights.clear();
  for (const s of SCOPES) { active[s] = 0; firstReads[s] = 0; }
  lists = freshAll();
  [...resetSubs].forEach((fn) => { try { fn(); } catch {} });
  emit();
}

export function loadEvenings(scope: EveningScope, o: { more?: boolean; force?: boolean; maxAge?: number } = {}): Promise<void> {
  if (!eveningsAvailable()) return Promise.resolve();
  const cur = lists[scope];
  if (o.more) {
    if (!cur.nextCursor || cur.loading) return flights.get(scope) ?? Promise.resolve();
  } else {
    const inflight = flights.get(scope);
    if (inflight) return inflight;
    if (!o.force && cur.loaded && !cur.error && Date.now() - cur.at < (o.maxAge ?? EVENINGS_MAX_AGE_MS)) return Promise.resolve();
  }
  const g = gen;
  const stamp = stamps[scope];
  const read = o.more ? firstReads[scope] : ++firstReads[scope];
  active[scope]++;
  const cursor = o.more ? cur.nextCursor ?? undefined : undefined;
  lists[scope] = { ...cur, loading: true, error: false };
  emit();
  let run: Promise<void> | undefined;
  run = (async () => {
    try {
      const page = await listEvenings(scope, { cursor, limit: scope === 'invites' ? INVITES_PAGE : PAGE });
      if (g !== gen) return;
      if (!Array.isArray(page?.items)) throw new Error('page');
      if (!(o.more && read !== firstReads[scope])) {
        const prev = lists[scope];
        const seen = new Set(prev.items.map((e) => e.id));
        const items = o.more ? [...prev.items, ...page.items.filter((e) => !seen.has(e.id))] : page.items;
        lists[scope] = { items, nextCursor: page.nextCursor ?? null, loaded: true, loading: false, error: false, at: o.more ? prev.at : Date.now() };
      }
    } catch {
      if (g !== gen) return;
      if (!(o.more && read !== firstReads[scope])) lists[scope] = { ...lists[scope], error: true };
    }
    active[scope]--;
    lists[scope] = { ...lists[scope], loading: active[scope] > 0 };
    if (flights.get(scope) === run) flights.delete(scope);
    emit();
    if (stamps[scope] !== stamp && !o.more) void loadEvenings(scope, { force: true });
  })();
  if (!o.more) flights.set(scope, run);
  return run;
}

export function reloadEvenings(): void {
  for (const scope of SCOPES) {
    stamps[scope]++;
    if (lists[scope].loaded) {
      lists[scope] = { ...lists[scope], at: 0 };
      void loadEvenings(scope, { force: true });
    }
  }
}

const has = (id: string): boolean => SCOPES.some((s) => lists[s].items.some((e) => e.id === id));

function removeEvening(id: string): void {
  for (const scope of SCOPES) lists[scope] = { ...lists[scope], items: lists[scope].items.filter((e) => e.id !== id) };
  emit();
}

function applyEvening(e: Evening): void {
  for (const scope of SCOPES) {
    const l = lists[scope];
    if (!l.items.some((x) => x.id === e.id)) continue;
    const gone = scope === 'invites' && (e.myResponse !== 'pending' || e.status === 'cancelled');
    lists[scope] = { ...l, items: gone ? l.items.filter((x) => x.id !== e.id) : l.items.map((x) => (x.id === e.id ? e : x)) };
  }
  emit();
}

export async function refreshEvening(id: string): Promise<void> {
  if (!eveningsAvailable()) return;
  const g = gen;
  try {
    const e = await getEvening(id);
    if (g !== gen) return;
    if (has(id)) applyEvening(e);
    else reloadEvenings();
  } catch (err) {
    if (g !== gen) return;
    if (err instanceof UserApiError && err.status === 404) removeEvening(id);
  }
}

export function handleEveningEvent(ev: EveningEvent): void {
  if (!eveningsAvailable() || !SCOPES.some((s) => lists[s].loaded)) return;
  switch (ev.type) {
    case 'evening_invite':
      reloadEvenings();
      return;
    case 'evening_reminder':
      emit();
      return;
    case 'evening_update':
    case 'evening_response':
    case 'evening_open':
      void refreshEvening(ev.eveningId);
      return;
    default:
  }
}

export async function answerEvening(id: string, response: 'yes' | 'maybe' | 'no', onError?: (err: unknown) => void): Promise<boolean> {
  if (!eveningsAvailable()) return false;
  const g = gen;
  try {
    await respondToEvening(id, response);
  } catch (err) {
    if (g === gen) {
      if (err instanceof UserApiError && err.status === 404) removeEvening(id);
      else if (err instanceof UserApiError && err.code === 'evening_closed') void refreshEvening(id);
      if (onError) onError(err);
    }
    return false;
  }
  if (g === gen) await refreshEvening(id);
  return true;
}

export function putEvening(e: Evening): void {
  if (has(e.id)) applyEvening(e);
}

export function findEvening(id: string): Evening | undefined {
  for (const scope of SCOPES) {
    const e = lists[scope].items.find((x) => x.id === id);
    if (e) return e;
  }
  return undefined;
}

export async function commitEvening(run: () => Promise<unknown>, id?: string): Promise<boolean> {
  if (!eveningsAvailable()) return false;
  const g = gen;
  try {
    await run();
  } catch (err) {
    if (id && g === gen) void refreshEvening(id);
    throw err;
  }
  if (g !== gen) return false;
  if (id) await refreshEvening(id);
  else reloadEvenings();
  return g === gen;
}
