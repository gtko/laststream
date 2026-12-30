import { runtimeEnv } from '../platform/index.js';

export interface FeatureFlags {
  beta: boolean;
  tarifs: boolean;
  inscriptionLibre: boolean;
  chaines: boolean;
}

const FLAG_KEYS: Readonly<Record<keyof FeatureFlags, string>> = { beta: 'beta', tarifs: 'tarifs', inscriptionLibre: 'inscription-libre', chaines: 'youtube-twitch' };

export interface PosthogSettings {
  key: string;
  host: string;
}

const FLAGS_TTL_MS = 60_000;
const RETRY_MS = 15_000;
const TIMEOUT_MS = 1_500;
const DEFAULT_HOST = 'https://eu.i.posthog.com';
const SERVER_DISTINCT_ID = 'laststream-server';

function env(name: string): string | undefined {
  const raw = runtimeEnv().get(name)?.trim();
  return raw ? raw : undefined;
}

export function posthogSettings(): PosthogSettings | undefined {
  const key = env('POSTHOG_KEY');
  if (key === undefined || !/^phc_[A-Za-z0-9]{20,64}$/.test(key)) return undefined;
  const rawHost = env('POSTHOG_HOST') ?? DEFAULT_HOST;
  try {
    const url = new URL(rawHost);
    if (url.protocol !== 'https:') return undefined;
    return { key, host: url.origin };
  } catch {
    return undefined;
  }
}

function defaultFlags(): FeatureFlags {
  return { beta: env('LASTADDON_BETA') === '1', tarifs: env('LASTADDON_TARIFS') === '1', inscriptionLibre: env('LASTADDON_OPEN_SIGNUP') === '1', chaines: env('LASTADDON_CHAINES') === '1' };
}

let cache: { flags: FeatureFlags; until: number } | undefined;
let inflight: Promise<FeatureFlags> | undefined;

export function currentFlags(): FeatureFlags {
  return cache?.flags ?? defaultFlags();
}

function readFlag(body: Record<string, unknown>, key: string): boolean | undefined {
  const v2 = body.flags;
  if (v2 !== null && typeof v2 === 'object') {
    const entry = (v2 as Record<string, unknown>)[key];
    if (entry !== null && typeof entry === 'object' && typeof (entry as { enabled?: unknown }).enabled === 'boolean') {
      return (entry as { enabled: boolean }).enabled;
    }
  }
  const legacy = body.featureFlags;
  if (legacy !== null && typeof legacy === 'object') {
    const value = (legacy as Record<string, unknown>)[key];
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.length > 0;
  }
  return undefined;
}

export async function fetchFlags(settings: PosthogSettings, previous: FeatureFlags, fetchFn: typeof fetch = fetch): Promise<FeatureFlags> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(settings.host + '/flags/?v=2', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: settings.key, distinct_id: SERVER_DISTINCT_ID }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('posthog_flags_' + res.status);
    const body = (await res.json()) as unknown;
    if (body === null || typeof body !== 'object') throw new Error('posthog_flags_body');
    const record = body as Record<string, unknown>;
    const partial = record.errorsWhileComputingFlags === true;
    const next = { ...previous };
    for (const [name, key] of Object.entries(FLAG_KEYS) as [keyof FeatureFlags, string][]) {
      const value = readFlag(record, key);
      if (value !== undefined) next[name] = value;
      else if (!partial) next[name] = false;
    }
    return next;
  } finally {
    clearTimeout(timer);
  }
}

async function refresh(settings: PosthogSettings, fetchFn: typeof fetch, now: () => number): Promise<FeatureFlags> {
  const previous = currentFlags();
  try {
    const flags = await fetchFlags(settings, previous, fetchFn);
    cache = { flags, until: now() + FLAGS_TTL_MS };
  } catch {
    cache = { flags: previous, until: now() + RETRY_MS };
  }
  return cache.flags;
}

export async function ensureFlags(fetchFn: typeof fetch = fetch, now: () => number = Date.now): Promise<FeatureFlags> {
  const settings = posthogSettings();
  if (settings === undefined) return currentFlags();
  if (cache !== undefined && cache.until > now()) return cache.flags;
  inflight ??= refresh(settings, fetchFn, now).finally(() => {
    inflight = undefined;
  });
  if (cache === undefined) return inflight;
  return cache.flags;
}

export function resetFlagsForTests(): void {
  cache = undefined;
  inflight = undefined;
}

export function publicFlags(): FeatureFlags & { posthog: PosthogSettings | null } {
  return { ...currentFlags(), posthog: posthogSettings() ?? null };
}
