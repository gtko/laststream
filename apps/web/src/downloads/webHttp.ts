import { parseDebridUrl } from '../sources/debrid/hosts';
import { MAX_FULL_BODY_BYTES, type HttpFn } from './types';
import { httpFetch } from '../data/network';

export const BLOCKED_STATUS = 0;
const EXPIRED_STATUS = 410;

const IDLE_TIMEOUT_MS = 30_000;

export interface WebHttpOptions {
  fetchImpl?: typeof fetch;
  allowHost?: (url: URL) => boolean;
  idleTimeoutMs?: number;
  online?: () => boolean;
}

const defaultAllow = (url: URL): boolean => parseDebridUrl(url.href) !== null;

const blocked = (status = BLOCKED_STATUS): { status: number; headers: Record<string, string>; body: Uint8Array } => ({
  status,
  headers: {},
  body: new Uint8Array(0),
});

const concat = (parts: Uint8Array[], total: number): Uint8Array => {
  const [only] = parts;
  if (parts.length === 1 && only) return only;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export function createWebDownloadHttp(opts: WebHttpOptions = {}): HttpFn {
  const fetchImpl = opts.fetchImpl ?? ((input, init) => httpFetch(input, init));
  const allow = opts.allowHost ?? defaultAllow;
  const allowedUrl = (raw: string): boolean => {
    try {
      return allow(new URL(raw));
    } catch {
      return false;
    }
  };
  const idleMs = opts.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const online = opts.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);

  const reachable = async (url: string, signal: AbortSignal | undefined): Promise<boolean> => {
    const probe = new AbortController();
    const onAbort = (): void => probe.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => probe.abort(), idleMs);
    try {
      await fetchImpl(url, { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: probe.signal });
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      probe.abort();
    }
  };

  return async (req) => {
    let parsed: URL;
    try {
      parsed = new URL(req.url);
    } catch {
      return blocked();
    }
    if (!allow(parsed)) return blocked();

    const ctl = new AbortController();
    const onAbort = (): void => ctl.abort();
    if (req.signal?.aborted) throw new Error('aborted');
    req.signal?.addEventListener('abort', onAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(), req.timeoutMs ?? idleMs);
    };

    try {
      arm();
      const asked = /^bytes=(\d+)-/.exec(req.headers?.Range ?? req.headers?.range ?? '');
      const send = (): Promise<Response> =>
        fetchImpl(req.url, {
          method: req.method ?? 'GET',
          headers: req.headers,
          body: req.body,
          signal: ctl.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        });
      let res: Response;
      try {
        res = await send();
      } catch (err) {
        const firstChunk = !asked || Number(asked[1]) === 0;
        if (req.signal?.aborted || !(err instanceof TypeError) || !online() || !(await reachable(req.url, req.signal))) throw err;
        try {
          res = await send();
        } catch (again) {
          if (req.signal?.aborted || !(again instanceof TypeError)) throw again;
          return blocked(firstChunk ? BLOCKED_STATUS : EXPIRED_STATUS);
        }
      }

      if (res.url !== '' && !allowedUrl(res.url)) {
        ctl.abort();
        return blocked();
      }

      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });

      const declared = Number(headers['content-length']);
      if (res.status === 200 && asked && declared > MAX_FULL_BODY_BYTES) {
        ctl.abort();
        return { status: 200, headers, body: new Uint8Array(0) };
      }

      const reader = res.body?.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          arm();
          parts.push(value);
          total += value.length;
          if (res.status === 200 && asked && total > MAX_FULL_BODY_BYTES) {
            ctl.abort();
            return { status: 200, headers: { ...headers, 'content-length': String(total) }, body: new Uint8Array(0) };
          }
        }
      }
      const body = parts.length === 0 ? new Uint8Array(0) : concat(parts, total);

      if (asked) {
        const first = Number(asked[1]);
        if (res.status === 206 && headers['content-range'] === undefined && body.length > 0) {
          headers['content-range'] = `bytes ${first}-${first + body.length - 1}/*`;
        } else if (res.status === 416 && headers['content-range'] === undefined) {
          headers['content-range'] = `bytes */${first}`;
        }
      }
      return { status: res.status, headers, body };
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onAbort);
    }
  };
}
