import { auth, isServerMode } from './auth';
import { call } from './userApi';

export type RecoKind =
  | 'impression' | 'open' | 'trailer' | 'play' | 'stop' | 'finish' | 'rewatch' | 'list' | 'later' | 'like' | 'dislike'
  | 'hide' | 'swipe_yes' | 'swipe_no' | 'search';
export type RecoDevice = 'tv' | 'mobile' | 'desktop';

export interface RecoFeatures {
  g?: number[];
  l?: string;
  y?: number;
  c?: string[];
}

interface RecoEvent {
  k: RecoKind;
  i: string;
  s?: string;
  device?: RecoDevice;
  hour?: number;
  v?: number;
  x?: boolean;
  f?: RecoFeatures;
}

export interface RankedItem {
  item: string;
  score: number;
  explore: boolean;
  why: { kind: string; key?: string } | null;
}

export const BATCH = 50;
const FLUSH_MS = 8000;
const KEY = /^(movie|tv):\d{1,9}$/;

interface RecoHooks {
  features(key: string): RecoFeatures | undefined;
  device(): RecoDevice;
  surface(): string;
}
const hooks: RecoHooks = { features: () => undefined, device: () => 'desktop', surface: () => 'other' };

export function setRecoHooks(next: Partial<RecoHooks>): void {
  Object.assign(hooks, next);
}

const explored = new Set<string>();
export const markExplored = (keys: readonly string[]): void => keys.forEach((k) => explored.add(k));

const queue: Array<{ profileId: string; event: RecoEvent }> = [];
let timer: ReturnType<typeof setTimeout> | null = null;

export function cleanFeatures(f: RecoFeatures | undefined): RecoFeatures | undefined {
  if (!f) return undefined;
  const out: RecoFeatures = {};
  const g = (f.g || []).filter((n) => Number.isInteger(n) && n >= 0 && n <= 1e9).slice(0, 8);
  if (g.length) out.g = g;
  if (f.l && /^[a-z]{2}$/.test(f.l)) out.l = f.l;
  if (Number.isInteger(f.y) && (f.y as number) >= 1870 && (f.y as number) <= 2100) out.y = f.y as number;
  const c = (f.c || []).filter((x) => /^[A-Z]{2}$/.test(x)).slice(0, 3);
  if (c.length) out.c = c;
  return Object.keys(out).length ? out : undefined;
}

export function recoSignal(kind: RecoKind, key: string, o: { value?: number; surface?: string } = {}): void {
  const profileId = auth.profile?.id;
  if (!isServerMode() || !profileId || !KEY.test(key)) return;
  const f = kind === 'impression' ? undefined : cleanFeatures(hooks.features(key));
  const event: RecoEvent = { k: kind, i: key, s: o.surface || hooks.surface(), device: hooks.device(), hour: new Date().getHours() };
  if (o.value !== undefined && Number.isFinite(o.value)) event.v = Math.max(-1, Math.min(10, o.value));
  if (explored.has(key)) event.x = true;
  if (f) event.f = f;
  queue.push({ profileId, event });
  if (queue.length >= BATCH) void flushReco();
  else if (!timer) timer = setTimeout(() => { void flushReco(); }, FLUSH_MS);
}

export async function flushReco(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  const pending = queue.splice(0, queue.length);
  const byProfile = new Map<string, RecoEvent[]>();
  for (const { profileId, event } of pending) byProfile.set(profileId, [...(byProfile.get(profileId) || []), event]);
  for (const [profileId, events] of byProfile) {
    for (let i = 0; i < events.length; i += BATCH) {
      try {
        await call('/profiles/' + encodeURIComponent(profileId) + '/reco/events', { method: 'POST', profileId, body: { events: events.slice(i, i + BATCH) } });
      } catch {}
    }
  }
}

export const pendingReco = (): number => queue.length;

export async function rankReco(keys: readonly string[], timeoutMs = 2500): Promise<RankedItem[] | null> {
  const profileId = auth.profile?.id;
  if (!isServerMode() || !profileId) return null;
  const candidates = keys.filter((k) => KEY.test(k)).slice(0, 200).map((i) => {
    const f = cleanFeatures(hooks.features(i));
    return f ? { i, f } : { i };
  });
  if (!candidates.length) return null;
  try {
    const res = await call<{ items: RankedItem[] }>('/profiles/' + encodeURIComponent(profileId) + '/reco/rank', {
      method: 'POST', profileId, timeoutMs, body: { candidates, device: hooks.device(), hour: new Date().getHours() },
    });
    return Array.isArray(res?.items) ? res.items : null;
  } catch {
    return null;
  }
}
