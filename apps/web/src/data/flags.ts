import { getBase } from './config';

export interface PosthogConfig {
  key: string;
  host: string;
}

export interface Flags {
  beta: boolean;
  tarifs: boolean;
  inscriptionLibre: boolean;
  chaines: boolean;
  posthog: PosthogConfig | null;
}

const STORAGE_KEY = 'laststream.flags';
const OFF: Flags = { beta: false, tarifs: false, inscriptionLibre: false, chaines: false, posthog: null };
const TIMEOUT_MS = 5_000;
const REFRESH_MS = 60_000;

function sanitize(raw: unknown): Flags {
  if (raw === null || typeof raw !== 'object') return { ...OFF };
  const r = raw as Record<string, unknown>;
  const ph = r.posthog as Record<string, unknown> | null | undefined;
  const posthog =
    ph && typeof ph.key === 'string' && /^phc_[A-Za-z0-9]{20,64}$/.test(ph.key) && typeof ph.host === 'string' && /^https:\/\/[a-z0-9.-]+$/i.test(ph.host)
      ? { key: ph.key, host: ph.host }
      : null;
  return { beta: r.beta === true, tarifs: r.tarifs === true, inscriptionLibre: r.inscriptionLibre === true, chaines: r.chaines === true, posthog };
}

function readStored(): Flags {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? sanitize(JSON.parse(raw)) : { ...OFF };
  } catch {
    return { ...OFF };
  }
}

let current: Flags = readStored();
let loadedAt = 0;
let inflight: Promise<Flags> | null = null;
const listeners = new Set<(flags: Flags) => void>();

export const flags = (): Flags => current;
export const isBeta = (): boolean => current.beta;
export const isOpenSignup = (): boolean => current.inscriptionLibre;
export const channelsOn = (): boolean => current.chaines;
export const showPrices = (): boolean => current.tarifs && !current.beta;

export function onFlags(fn: (flags: Flags) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function apply(next: Flags): void {
  const changed = JSON.stringify(next) !== JSON.stringify(current);
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
  }
  if (!changed) return;
  for (const fn of listeners) {
    try {
      fn(next);
    } catch {
    }
  }
}

export function loadFlags(fetchFn: typeof fetch = fetch): Promise<Flags> {
  const base = getBase();
  if (!base) return Promise.resolve(current);
  inflight ??= (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetchFn(base + '/flags', { signal: controller.signal, credentials: 'omit' });
      if (res.status === 404) apply({ ...OFF });
      else if (res.ok) apply(sanitize(await res.json()));
      loadedAt = Date.now();
    } catch {
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
    return current;
  })();
  return inflight;
}

export function initFlags(): void {
  void loadFlags();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - loadedAt > REFRESH_MS) void loadFlags();
  });
}

export function resetFlagsForTests(next: Partial<Flags> = {}): void {
  current = { ...OFF, ...next };
  loadedAt = 0;
  inflight = null;
  listeners.clear();
}
