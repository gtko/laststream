import { isIP } from 'node:net';
import { isPublicMode } from '../config/runtime-env.js';
import { recordOutbound } from '../metrics/index.js';
import { assertNotDebrid, DebridEgressBlockedError } from '../egress/debrid-guard.js';
import { providerOfUrl } from '../metrics/providers.js';
import { platform, type HostLookup, type OutboundDispatcher } from '../platform/index.js';
import { isNonPublicAddress } from './ip.js';

export type FetchFn = typeof fetch;

const DEFAULT_TIMEOUT_MS = 8000;

export interface HttpOptions {
  fetch?: FetchFn;
  timeoutMs?: number;
}

export interface SourceTestResult {
  ok: boolean;
  error?: string;
}

export class SourceError extends Error {
  readonly blocked: boolean;

  constructor(message: string, blocked = false) {
    super(message);
    this.name = 'SourceError';
    this.blocked = blocked;
  }
}

export class UnsafeTargetError extends SourceError {
  constructor() {
    super('adresse non publique refusée');
    this.name = 'UnsafeTargetError';
  }
}

export class CrossHostRedirectError extends SourceError {
  constructor() {
    super('redirection vers un autre hôte refusée');
    this.name = 'CrossHostRedirectError';
  }
}

const SECRET_PARAMS = 'apikey|api_key|access_token|token|passkey|key|secret|password';

export function redactUrl(url: string): string {
  return url
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, '$1***@')
    .replace(new RegExp(`([?&](?:${SECRET_PARAMS})=)[^&#]*`, 'gi'), '$1***')
    .replace(/(\/config\/)[^/?#]+/gi, '$1***');
}

const MIN_MASKED_SECRET_LENGTH = 6;
const GENERIC_ERROR = 'erreur inattendue';

function secretVariants(secret: string): string[] {
  const bytes = Buffer.from(secret, 'utf8');
  const variants = new Set([secret, encodeURIComponent(secret), bytes.toString('base64'), bytes.toString('base64url')]);
  return [...variants].filter((variant) => variant.length > 0).sort((a, b) => b.length - a.length);
}

export function maskSecrets(message: string, secrets: readonly string[]): string {
  let text = message;
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    const variants = secretVariants(secret);
    if (secret.length < MIN_MASKED_SECRET_LENGTH) {
      if (variants.some((variant) => message.includes(variant))) return GENERIC_ERROR;
      continue;
    }
    for (const variant of variants) text = text.split(variant).join('***');
  }
  return text;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function resolveOptions(opts: HttpOptions = {}): { fetchFn: FetchFn; timeoutMs: number } {
  return { fetchFn: opts.fetch ?? fetch, timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS };
}

export async function fetchWithTimeout(
  fetchFn: FetchFn,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } catch (err) {
    throw transportError(err, timeoutMs);
  } finally {
    clearTimeout(timer);
  }
}

export interface TextResult {
  status: number;
  ok: boolean;
  text: string;
}

export const MAX_REDIRECTS = 3;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export async function checkOutboundUrl(
  raw: string,
  publicMode: boolean,
  lookupHost: HostLookup = resolveHost,
  dnsAtConnect = false,
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SourceError('URL invalide');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SourceError('schéma non autorisé (http ou https attendu)');
  }
  if (!publicMode) return url;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (dnsAtConnect && isIP(host) === 0) return url;
  let addresses: readonly string[];
  if (isIP(host) !== 0) {
    addresses = [host];
  } else {
    try {
      addresses = await lookupHost(host);
    } catch {
      throw new SourceError('hôte non résolu');
    }
  }
  if (addresses.length === 0 || addresses.some((address) => isNonPublicAddress(address))) {
    throw new SourceError('adresse non publique refusée (mode public)');
  }
  return url;
}

export type { HostLookup };

function resolveHost(hostname: string): Promise<readonly string[]> {
  return platform().http.resolveHost(hostname);
}

let defaultAgent: OutboundDispatcher | undefined;

function defaultPinnedAgent(): OutboundDispatcher | undefined {
  defaultAgent ??= platform().http.pinnedDispatcher();
  return defaultAgent;
}

function isUnsafeTarget(err: unknown, depth = 0): boolean {
  if (err instanceof UnsafeTargetError) return true;
  if (depth >= 6 || typeof err !== 'object' || err === null) return false;
  if (err instanceof AggregateError && err.errors.some((inner: unknown) => isUnsafeTarget(inner, depth + 1))) return true;
  return isUnsafeTarget((err as { cause?: unknown }).cause, depth + 1);
}

export class SourceTooLargeError extends SourceError {
  constructor(maxBytes: number) {
    super(`réponse trop volumineuse (plus de ${maxBytes / (1024 * 1024)} Mo)`);
    this.name = 'SourceTooLargeError';
  }
}

async function readBytesLimited(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (response.headers.get('content-length') !== null && declared > maxBytes) {
    await discardBody(response);
    throw new SourceTooLargeError(maxBytes);
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new SourceTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export type UrlGuard = (url: URL) => Promise<void>;

export interface BodyOptions {
  maxBytes?: number;
  guard?: UrlGuard;
  sameHostOnly?: boolean;
  dispatcher?: OutboundDispatcher;
}

export interface BytesResult {
  status: number;
  ok: boolean;
  url: string;
  bytes: Uint8Array;
  headers: Headers;
}

async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

export async function fetchBytes(
  fetchFn: FetchFn,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  body: BodyOptions = {},
): Promise<BytesResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const provider = providerOfUrl(url);
  const started = Date.now();
  const originHost = hostnameOf(url);
  try {
    const publicMode = isPublicMode();
    const dispatcher = body.dispatcher ?? (publicMode || body.guard !== undefined ? defaultPinnedAgent() : undefined);
    let target = url;
    for (let redirects = 0; ; redirects++) {
      assertNotDebrid(target, 'fetch-bytes');
      await checkOutboundUrl(target, publicMode || dispatcher !== undefined, resolveHost, true);
      if (body.guard !== undefined) await body.guard(new URL(target));
      const request: RequestInit = { ...init, redirect: 'manual', signal: controller.signal };
      if (dispatcher !== undefined) Object.assign(request, { dispatcher });
      const response = await fetchFn(target, request);
      const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get('location') : null;
      if (location === null) {
        const bytes = await readBytesLimited(response, body.maxBytes ?? MAX_BODY_BYTES);
        if (provider !== undefined) recordOutbound(provider, response.status >= 500 ? 'fail' : 'ok', Date.now() - started);
        return { status: response.status, ok: response.ok, url: target, bytes, headers: response.headers };
      }
      await discardBody(response);
      if (redirects >= MAX_REDIRECTS) {
        throw new SourceError(`trop de redirections (plus de ${MAX_REDIRECTS})`);
      }
      const next = resolveLocation(location, target);
      if (body.sameHostOnly === true && hostnameOf(next) !== originHost) throw new CrossHostRedirectError();
      target = next;
    }
  } catch (err) {
    if (err instanceof SourceError || err instanceof DebridEgressBlockedError) throw err;
    if (isUnsafeTarget(err)) throw new UnsafeTargetError();
    if (provider !== undefined) recordOutbound(provider, 'fail', Date.now() - started);
    throw transportError(err, timeoutMs);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchText(
  fetchFn: FetchFn,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<TextResult> {
  const result = await fetchBytes(fetchFn, url, init, timeoutMs);
  return { status: result.status, ok: result.ok, text: new TextDecoder('utf-8').decode(result.bytes) };
}

function hostnameOf(value: string): string {
  try {
    return new URL(value).hostname;
  } catch {
    return '';
  }
}

function resolveLocation(location: string, base: string): string {
  try {
    return new URL(location, base).href;
  } catch {
    throw new SourceError('redirection invalide');
  }
}

export function sourceFailure(label: string, err: unknown): SourceError {
  const detail = err instanceof SourceError ? err.message : 'erreur inattendue';
  return new SourceError(`Source "${label}" : ${detail}`, err instanceof SourceError && err.blocked);
}

function transportError(err: unknown, timeoutMs: number): SourceError {
  if (isAbortError(err)) return new SourceError(`délai dépassé (${timeoutMs} ms)`, true);
  const code = networkErrorCode(err);
  return new SourceError(code ? `erreur réseau (${code})` : 'erreur réseau', true);
}

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

function networkErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const cause: unknown = (err as { cause?: unknown }).cause;
  if (typeof cause !== 'object' || cause === null) return undefined;
  const code: unknown = (cause as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : undefined;
}
