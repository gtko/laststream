import { hostFromUrl } from './hosts.js';
import type { PlayCopy } from './token.js';

const RESOLVE_ERROR_CODES = [
  'not_cached',
  'dead_link',
  'host_unavailable',
  'file_not_found',
  'subscription_expired',
  'invalid_key',
  'quota',
  'not_ready',
  'unsupported',
  'no_copy',
  'unknown',
] as const;

export type ResolveErrorCode = (typeof RESOLVE_ERROR_CODES)[number];

export interface ResolvedLink {
  url: string;
  filename?: string;
  size?: number;
}

export type ResolveFn = (copy: PlayCopy, signal: AbortSignal) => Promise<ResolvedLink>;

type AttemptFailure = ResolveErrorCode | 'timeout' | 'aborted';
type AttemptOutcome = 'ok' | 'host_down' | AttemptFailure;

interface Attempt {
  index: number;
  outcome: AttemptOutcome;
}

export type FailoverReason = ResolveErrorCode | 'no_copy' | 'timeout' | 'aborted';

export type FailoverResult =
  | { ok: true; link: ResolvedLink; attempts: Attempt[] }
  | { ok: false; reason: FailoverReason; attempts: Attempt[] };

export interface FailoverOptions {
  copies: readonly PlayCopy[];
  resolve: ResolveFn;
  budgetMs?: number;
  now?: () => number;
  isHostDown?: (host: string) => boolean;
  markHostDown?: (host: string) => void;
  signal?: AbortSignal;
}

type AttemptResult = { kind: 'ok'; link: ResolvedLink } | { kind: 'failed'; reason: AttemptFailure };

const DEFAULT_BUDGET_MS = 12_000;
const GLOBAL_CODES: ReadonlySet<AttemptFailure> = new Set<AttemptFailure>(['invalid_key', 'subscription_expired', 'quota']);

function isResolveErrorCode(value: string): value is ResolveErrorCode {
  return (RESOLVE_ERROR_CODES as readonly string[]).includes(value);
}

function isGlobalCode(reason: AttemptFailure): reason is 'invalid_key' | 'subscription_expired' | 'quota' {
  return GLOBAL_CODES.has(reason);
}

function hostOf(copy: PlayCopy): string | undefined {
  if (copy.url === undefined) return undefined;
  return hostFromUrl(copy.url);
}

function classifyError(error: unknown): ResolveErrorCode {
  if (typeof error !== 'object' || error === null || !('code' in error)) return 'unknown';
  const { code } = error;
  return typeof code === 'string' && isResolveErrorCode(code) ? code : 'unknown';
}

function isUsableLink(link: ResolvedLink): boolean {
  return typeof link?.url === 'string' && link.url.length > 0;
}

async function attemptOnce(
  copy: PlayCopy,
  timeoutMs: number,
  resolve: ResolveFn,
  external: AbortSignal | undefined,
): Promise<AttemptResult> {
  const controller = new AbortController();
  let finish: (result: AttemptResult) => void = () => undefined;
  const interrupted = new Promise<AttemptResult>((settle) => {
    finish = settle;
  });
  const interrupt = (reason: 'timeout' | 'aborted'): void => {
    controller.abort();
    finish({ kind: 'failed', reason });
  };
  const onExternalAbort = (): void => interrupt('aborted');
  const timer = setTimeout(() => interrupt('timeout'), timeoutMs);
  external?.addEventListener('abort', onExternalAbort, { once: true });

  const call = new Promise<ResolvedLink>((settle) => settle(resolve(copy, controller.signal))).then(
    (link): AttemptResult => (isUsableLink(link) ? { kind: 'ok', link } : { kind: 'failed', reason: 'unknown' }),
    (error: unknown): AttemptResult => ({ kind: 'failed', reason: classifyError(error) }),
  );
  try {
    return await Promise.race([call, interrupted]);
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onExternalAbort);
  }
}

export async function resolveWithFailover(options: FailoverOptions): Promise<FailoverResult> {
  const { copies, resolve, isHostDown, markHostDown, signal } = options;
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const now = options.now ?? Date.now;
  const deadline = now() + budgetMs;
  const attempts: Attempt[] = [];
  const fail = (reason: FailoverReason): FailoverResult => ({ ok: false, reason, attempts });

  if (copies.length === 0) return fail('no_copy');

  let lastFailure: FailoverReason | undefined;
  for (const [index, copy] of copies.entries()) {
    if (signal?.aborted) return fail('aborted');
    const remaining = deadline - now();
    if (remaining <= 0) return fail('timeout');

    const host = hostOf(copy);
    if (host !== undefined && isHostDown?.(host) === true) {
      attempts.push({ index, outcome: 'host_down' });
      continue;
    }

    const result = await attemptOnce(copy, remaining, resolve, signal);
    if (result.kind === 'ok') {
      attempts.push({ index, outcome: 'ok' });
      return { ok: true, link: result.link, attempts };
    }

    const { reason } = result;
    attempts.push({ index, outcome: reason });
    if (reason === 'timeout' || reason === 'aborted' || isGlobalCode(reason)) return fail(reason);
    lastFailure = reason;
    if (reason === 'host_unavailable' && host !== undefined) markHostDown?.(host);
  }

  return fail(lastFailure ?? 'host_unavailable');
}
