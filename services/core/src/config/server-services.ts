import { type RuntimeEnv, runtimeEnv } from '../platform/index.js';
import type { UserRepo } from '../user/repo.js';
import { decryptJson, encryptJson } from './codec.js';
import type { Config } from './schema.js';
import { last4Label } from './secrets.js';

export const SERVER_SERVICE_FIELDS = [
  'tmdbToken',
  'tmdbApiKey',
  'mdblistApiKey',
  'tvdbApiKey',
  'tvdbPin',
  'fanartApiKey',
  'introdbApiKey',
  'skipdbApiKey',
  'animeskipClientId',
  'openrouterApiKey',
  'openrouterModel',
  'traktClientId',
  'traktClientSecret',
  'simklClientId',
  'simklClientSecret',
] as const;

export type ServerServiceField = (typeof SERVER_SERVICE_FIELDS)[number];

export const SYNC_SERVICE_FIELDS: ReadonlySet<ServerServiceField> = new Set(['traktClientId', 'traktClientSecret', 'simklClientId', 'simklClientSecret']);

const PUBLIC_FIELDS: ReadonlySet<ServerServiceField> = new Set(['openrouterModel']);

const SERVER_SERVICE_ENV: Record<ServerServiceField, string> = {
  tmdbToken: 'TMDB_TOKEN',
  tmdbApiKey: 'TMDB_API_KEY',
  mdblistApiKey: 'MDBLIST_API_KEY',
  tvdbApiKey: 'TVDB_API_KEY',
  tvdbPin: 'TVDB_PIN',
  openrouterApiKey: 'OPENROUTER_API_KEY',
  openrouterModel: 'OPENROUTER_MODEL',
  fanartApiKey: 'FANART_API_KEY',
  introdbApiKey: 'INTRODB_API_KEY',
  skipdbApiKey: 'SKIPDB_API_KEY',
  animeskipClientId: 'ANIMESKIP_CLIENT_ID',
  traktClientId: 'TRAKT_CLIENT_ID',
  traktClientSecret: 'TRAKT_CLIENT_SECRET',
  simklClientId: 'SIMKL_CLIENT_ID',
  simklClientSecret: 'SIMKL_CLIENT_SECRET',
};

const SEAL_PURPOSE = 'server-services';

const MAX_KEY_LENGTH = 500;

const CACHE_TTL_MS = 60_000;

const FAILURE_TTL_MS = 5_000;

const READ_TIMEOUT_MS = 3_000;

export type ServerServicesRepo = Pick<UserRepo, 'listServerServiceRows' | 'writeServerServices'>;

export interface ServerServicesEnv {
  readonly users: ServerServicesRepo;
  readonly secret: string;
  readonly runtime: RuntimeEnv;
}

export type ServerServices = Partial<Record<ServerServiceField, string>>;

type ServerServiceSource ='db' | 'env' | 'none';

interface ServerServiceState {
  set: boolean;
  last4?: string;
  value?: string;
  source: ServerServiceSource;
}

export type ServerServicesState = Record<ServerServiceField, ServerServiceState>;

export type ServerServicesPatch = Partial<Record<ServerServiceField, string | null>>;

type Stored = Partial<Record<ServerServiceField, string>>;

interface CacheEntry {
  expires: number;
  stored: Promise<Stored>;
}

const cache = new WeakMap<ServerServicesRepo, CacheEntry>();

function isServerServiceField(name: string): name is ServerServiceField {
  return (SERVER_SERVICE_FIELDS as readonly string[]).includes(name);
}

function runtimeValue(env: ServerServicesEnv, key: ServerServiceField): string | undefined {
  return env.runtime.get(SERVER_SERVICE_ENV[key])?.trim() || undefined;
}

function openRows(rows: readonly { field: string; sealed: string }[], secret: string): Stored {
  const stored: Stored = {};
  for (const { field, sealed } of rows) {
    if (!isServerServiceField(field)) continue;
    try {
      const value = decryptJson(sealed, secret, SEAL_PURPOSE);
      if (typeof value === 'string' && value !== '') stored[field] = value;
    } catch {
      console.warn(`[server-services] server_services indisponible (champ illisible : ${field})`);
    }
  }
  return stored;
}

async function loadStored(env: ServerServicesEnv, entry: CacheEntry): Promise<Stored> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error('délai de lecture dépassé');
      err.name = 'TimeoutError';
      reject(err);
    }, READ_TIMEOUT_MS);
  });
  try {
    const rows = await Promise.race([env.users.listServerServiceRows(), deadline]);
    const stored = openRows(rows, env.secret);
    entry.expires = Date.now() + CACHE_TTL_MS;
    return stored;
  } catch (err) {
    console.warn(
      `[server-services] server_services indisponible (lecture échouée : ${err instanceof Error ? err.name : 'inconnue'})`,
    );
    entry.expires = Date.now() + FAILURE_TTL_MS;
    return {};
  } finally {
    clearTimeout(timer);
  }
}

function storedKeys(env: ServerServicesEnv): Promise<Stored> {
  const hit = cache.get(env.users);
  if (hit !== undefined && Date.now() < hit.expires) return hit.stored;
  const entry: CacheEntry = { expires: Date.now() + FAILURE_TTL_MS, stored: Promise.resolve({}) };
  entry.stored = loadStored(env, entry);
  cache.set(env.users, entry);
  return entry.stored;
}

interface TvdbPair {
  origin: 'db' | 'env';
  key: string;
  pin: string | undefined;
}

function tvdbPair(env: ServerServicesEnv, stored: Stored): TvdbPair | undefined {
  if (stored.tvdbApiKey !== undefined) return { origin: 'db', key: stored.tvdbApiKey, pin: stored.tvdbPin };
  const key = runtimeValue(env, 'tvdbApiKey');
  if (key === undefined) return undefined;
  return { origin: 'env', key, pin: runtimeValue(env, 'tvdbPin') };
}

export async function getServerServices(env: ServerServicesEnv): Promise<ServerServices> {
  const stored = await storedKeys(env);
  const services: ServerServices = {};
  for (const field of SERVER_SERVICE_FIELDS) {
    if (field === 'tvdbApiKey' || field === 'tvdbPin') continue;
    const value = stored[field] ?? runtimeValue(env, field);
    if (value !== undefined) services[field] = value;
  }
  const pair = tvdbPair(env, stored);
  if (pair !== undefined) {
    services.tvdbApiKey = pair.key;
    if (pair.pin !== undefined) services.tvdbPin = pair.pin;
  }
  return services;
}

export async function withServerServices(config: Config, env: ServerServicesEnv): Promise<Config> {
  const server = await getServerServices(env);
  let services: Config['services'] | undefined;
  for (const field of SERVER_SERVICE_FIELDS) {
    if (field === 'tvdbApiKey' || field === 'tvdbPin' || SYNC_SERVICE_FIELDS.has(field)) continue;
    const value = server[field];
    if (value === undefined) continue;
    services ??= { ...config.services };
    (services as Record<string, unknown>)[field] = value;
  }
  if (server.tvdbApiKey !== undefined) {
    services ??= { ...config.services };
    services.tvdbApiKey = server.tvdbApiKey;
    if (server.tvdbPin !== undefined) services.tvdbPin = server.tvdbPin;
    else delete services.tvdbPin;
  }
  return services === undefined ? config : { ...config, services };
}

function stateOf(value: string | undefined, source: ServerServiceSource, field?: ServerServiceField): ServerServiceState {
  if (value === undefined) return { set: false, source: 'none' };
  if (field !== undefined && PUBLIC_FIELDS.has(field)) return { set: true, value, source };
  const last4 = last4Label(value);
  return last4 === undefined ? { set: true, source } : { set: true, last4, source };
}

export async function serverServicesState(env: ServerServicesEnv): Promise<ServerServicesState> {
  const stored = await storedKeys(env);
  const state = {} as ServerServicesState;
  for (const field of SERVER_SERVICE_FIELDS) {
    if (field === 'tvdbApiKey' || field === 'tvdbPin') continue;
    const fromDb = stored[field];
    state[field] = stateOf(fromDb ?? runtimeValue(env, field), fromDb === undefined ? 'env' : 'db', field);
  }
  const pair = tvdbPair(env, stored);
  const source = pair?.origin ?? 'none';
  state.tvdbApiKey = stateOf(pair?.key, source);
  state.tvdbPin = stateOf(pair?.pin, source);
  return state;
}

export async function setServerServices(env: ServerServicesEnv, patch: ServerServicesPatch): Promise<ServerServicesState> {
  const writes: { field: string; sealed: string | null }[] = [];
  for (const field of SERVER_SERVICE_FIELDS) {
    const value = patch[field];
    if (value === undefined) continue;
    if (value === null) {
      writes.push({ field, sealed: null });
      continue;
    }
    const trimmed = value.trim();
    if (trimmed === '') continue;
    if (trimmed.length > MAX_KEY_LENGTH) throw new RangeError(`clé serveur trop longue : ${field}`);
    writes.push({ field, sealed: encryptJson(trimmed, env.secret, SEAL_PURPOSE) });
  }
  try {
    if (writes.length > 0) await env.users.writeServerServices(writes);
  } finally {
    cache.delete(env.users);
  }
  return serverServicesState(env);
}

export function serverServicesEnv(secret: string, users: ServerServicesRepo): ServerServicesEnv {
  return { users, secret, runtime: runtimeEnv() };
}
