import { isIOS } from './appDownload';

const AV_ON_WEB = false;

export function avUsable(): boolean {
  if (!AV_ON_WEB) return false;
  try {
    const g = globalThis as unknown as Record<string, unknown>;
    if (typeof WebAssembly !== 'object' || typeof g.AudioContext !== 'function' || typeof g.Worker !== 'function') return false;
    return !isIOS() || typeof g.VideoDecoder === 'function';
  } catch (_) {
    return false;
  }
}

export async function corsReadable(url: string, opts: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<boolean> {
  if (typeof url !== 'string' || !/^https?:/i.test(url)) return true;
  let target: URL;
  try { target = new URL(url, globalThis.location ? globalThis.location.href : undefined); } catch (_) { return true; }
  if (globalThis.location && target.origin === globalThis.location.origin) return true;
  const known = corsMemo.get(url);
  if (known !== undefined) return known;
  const doFetch = opts.fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') return true;
  const ctl = new AbortController();
  const onAbort = (): void => ctl.abort();
  if (opts.signal) { if (opts.signal.aborted) return true; opts.signal.addEventListener('abort', onAbort, { once: true }); }
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, opts.timeoutMs ?? 5000);
  try {
    const r = await doFetch(url, { headers: { Range: 'bytes=0-1' }, signal: ctl.signal });
    try { await r.body?.cancel(); } catch (_) {}
    corsMemo.set(url, true);
    return true;
  } catch (_) {
    if (timedOut || ctl.signal.aborted) return true;
    corsMemo.set(url, false);
    return false;
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
  }
}

const corsMemo = new Map<string, boolean>();

export function resetCorsMemo(): void { corsMemo.clear(); }

export function isFetchRefusal(err: unknown): boolean {
  const msg = String((err && (err as Error).message) || err || '');
  return /failed to fetch|networkerror|load failed|cors/i.test(msg);
}
