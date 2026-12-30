import { AsyncLocalStorage } from 'node:async_hooks';

const DEBRID_HOST = /(^|\.)(alldebrid\.[a-z0-9.-]+|debrid\.it)$/i;

export const SERVER_SIDE_DISABLED = 'server_side_disabled';

function bareHost(host: string): string {
  return host.trim().replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

const RESOLVER_HOST = /debrid|stremthru|elfhosted|torbox|premiumize|lumio/i;
const RESOLVER_SEGMENT = /^(resolve|playback|play|streaming_provider|alldebrid|debrid|realdebrid|torbox|premiumize)$/i;

export function isDebridResolverUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (RESOLVER_HOST.test(url.hostname)) return true;
    return url.pathname.split('/').some((segment) => RESOLVER_SEGMENT.test(segment));
  } catch {
    return false;
  }
}

export function isDebridHost(host: string): boolean {
  return DEBRID_HOST.test(bareHost(host));
}

export interface EgressContext {
  trigger: string;
  requestId?: string;
}

const contextStore = new AsyncLocalStorage<EgressContext>();

export function runWithEgressContext<T>(context: EgressContext, work: () => T): T {
  return contextStore.run(context, work);
}

export class DebridEgressBlockedError extends Error {
  readonly code = SERVER_SIDE_DISABLED;
  readonly host: string;
  readonly trigger: string;
  readonly requestId: string | undefined;

  constructor(host: string, trigger: string, requestId: string | undefined) {
    super('appel serveur vers un hôte de débridage bloqué');
    this.name = 'DebridEgressBlockedError';
    this.host = host;
    this.trigger = trigger;
    this.requestId = requestId;
  }
}

export type DebridBlockReporter = (error: DebridEgressBlockedError) => void;

let reporter: DebridBlockReporter | undefined;

export function setDebridBlockReporter(next: DebridBlockReporter | undefined): void {
  reporter = next;
}

const REPORT_INTERVAL_MS = 10 * 60_000;
const MAX_TRACKED = 200;
const lastReported = new Map<string, number>();

export function resetDebridReportThrottle(): void {
  lastReported.clear();
}

function dueForReport(error: DebridEgressBlockedError, now: number): boolean {
  const key = `${error.host}|${error.trigger}`;
  const last = lastReported.get(key);
  if (last !== undefined && now - last < REPORT_INTERVAL_MS) return false;
  if (lastReported.size >= MAX_TRACKED) lastReported.clear();
  lastReported.set(key, now);
  return true;
}

function report(error: DebridEgressBlockedError): void {
  try {
    console.error(
      JSON.stringify({ level: 'error', event: 'server_side_debrid_call_blocked', host: error.host, trigger: error.trigger, requestId: error.requestId }),
    );
  } catch {
  }
  try {
    if (reporter !== undefined && dueForReport(error, Date.now())) reporter(error);
  } catch {
  }
}

export function assertNotDebrid(target: string | URL, site: string): void {
  let host: string;
  try {
    host = (typeof target === 'string' ? new URL(target) : target).hostname;
  } catch {
    return;
  }
  if (!isDebridHost(host)) return;
  const context = contextStore.getStore();
  const trigger = [context?.trigger, site].filter((part): part is string => part !== undefined).join('/');
  const error = new DebridEgressBlockedError(bareHost(host), trigger, context?.requestId);
  report(error);
  throw error;
}

type FetchFn = typeof fetch;

const MAX_REDIRECTS = 20;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const WRAPPED = new WeakSet<object>();

function targetOf(input: Parameters<FetchFn>[0]): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

function isReplayable(body: RequestInit['body']): boolean {
  return body === undefined || body === null || typeof body === 'string' || body instanceof URLSearchParams || body instanceof ArrayBuffer || ArrayBuffer.isView(body);
}

function withFinalUrl(response: Response, url: string): Response {
  try {
    Object.defineProperty(response, 'url', { value: url, configurable: true });
    Object.defineProperty(response, 'redirected', { value: true, configurable: true });
  } catch {
  }
  return response;
}

export function guardedFetch(inner: FetchFn, site: string): FetchFn {
  if (WRAPPED.has(inner)) return inner;
  const guarded: FetchFn = async (input, init) => {
    let current = targetOf(input);
    assertNotDebrid(current, site);
    const mode = init?.redirect ?? (input instanceof Request ? input.redirect : 'follow');
    if (mode !== 'follow') return inner(input, init);

    const fromRequest: RequestInit & { cf?: unknown } = {};
    if (input instanceof Request) {
      Object.assign(fromRequest, { method: input.method, headers: input.headers, signal: input.signal });
      if (input.cache !== 'default') Object.assign(fromRequest, { cache: input.cache });
      const cf = (input as { cf?: unknown }).cf;
      if (cf !== undefined) fromRequest.cf = cf;
    }
    let hopInput: Parameters<FetchFn>[0] = input;
    let hopInit: RequestInit = { ...fromRequest, ...init, redirect: 'manual' };
    for (let hops = 0; ; hops += 1) {
      const response = await inner(hopInput, hopInit);
      const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get('location') : null;
      if (location === null) return hops === 0 ? response : withFinalUrl(response, current);
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return response;
      }
      await response.body?.cancel().catch(() => undefined);
      assertNotDebrid(next, site);
      if (hops + 1 > MAX_REDIRECTS) throw new TypeError('fetch failed: too many redirects');
      const method = (hopInit.method ?? (hopInput instanceof Request ? hopInput.method : 'GET')).toUpperCase();
      const toGet = response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST');
      const consumed = hopInput instanceof Request && hopInput.body !== null && hopInit.body === undefined;
      if (!toGet && (consumed || !isReplayable(hopInit.body))) return response;
      const headers = new Headers(hopInit.headers ?? (hopInput instanceof Request ? hopInput.headers : undefined));
      if (next.origin !== new URL(current).origin) {
        headers.delete('authorization');
        headers.delete('proxy-authorization');
        headers.delete('cookie');
      }
      if (toGet) {
        headers.delete('content-type');
        headers.delete('content-length');
        const { body: _body, ...rest } = hopInit;
        hopInit = { ...rest, method: 'GET', headers, redirect: 'manual' };
      } else {
        hopInit = { ...hopInit, headers, redirect: 'manual' };
      }
      hopInput = next.href;
      current = next.href;
    }
  };
  WRAPPED.add(guarded);
  return guarded;
}

const INSTALLED = Symbol.for('laststream.egress-guard');

export function installEgressGuard(): void {
  const holder = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (holder[INSTALLED] === true) return;
  holder[INSTALLED] = true;
  globalThis.fetch = guardedFetch(globalThis.fetch.bind(globalThis), 'global-fetch');
}
