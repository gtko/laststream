import { encodeConfig } from '../src/config/codec.js';
import type { ConfigInput } from '../src/config/schema.js';

export const SECRET = 'lt-test-secret-with-more-than-32-chars';

export const KEYS = {
  tmdbToken: 'tmdb-token-abc123',
  tmdbApiKey: 'tmdb-v3-key-456',
  mdblistApiKey: 'mdblist-key-789',
  tvdbApiKey: 'tvdb-key-000',
  openrouterApiKey: 'openrouter-key-111',
  fanartApiKey: 'fanart-key-222',
} as const;

export function tokenFor(services: Record<string, string> = {}): string {
  const config: ConfigInput = { services };
  return encodeConfig(config, SECRET);
}

export function fullToken(): string {
  return tokenFor({ ...KEYS, openrouterModel: 'test/model' });
}

export interface UpstreamCall {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: string;
}

export type Handler = (call: UpstreamCall) => Response | Promise<Response>;

export interface MockUpstream {
  fetch: typeof fetch;
  calls: UpstreamCall[];
  callsTo(prefix: string): UpstreamCall[];
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export function text(body: string | Uint8Array, status = 200, contentType = 'text/plain'): Response {
  return new Response(body as ConstructorParameters<typeof Response>[0], { status, headers: { 'content-type': contentType } });
}

export function mockUpstream(handlers: Record<string, Handler>): MockUpstream {
  const calls: UpstreamCall[] = [];
  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: UpstreamCall = {
      method: (init.method ?? 'GET').toUpperCase(),
      url,
      headers,
      body: typeof init.body === 'string' ? init.body : '',
    };
    calls.push(call);
    const handler = handlers[url.origin + url.pathname];
    if (handler === undefined) return new Response('non mocké', { status: 599 });
    return handler(call);
  };
  return {
    fetch: fetchImpl as typeof fetch,
    calls,
    callsTo: (prefix) => calls.filter((c) => c.url.origin + c.url.pathname === prefix),
  };
}

export function fakeLookup(map: Record<string, string> = {}) {
  return async (hostname: string): Promise<readonly string[]> => [map[hostname] ?? '93.184.216.34'];
}

export interface RunningApp {
  baseUrl: string;
  close: () => Promise<void>;
}

export const DEFAULT_USER_RATE_LIMITS = { read: 10_000, write: 10_000, sensitive: 10_000, loginPerUsername: 10_000, authPerIp: 10_000 };

export function postJson(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) };
}
