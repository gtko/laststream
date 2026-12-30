import { browserFetchHttp, capacitorHttp, nativeKind, shellHttp, type HttpFn, type HttpRequest, type HttpResponse, type NativeKind } from '../sources/debrid/http';
import { shellRangeHttp } from '../sources/debrid/nativeRange';
import { DebridError } from '../sources/debrid/types';
import type { RangeSource } from './host';
import { RelayError } from './protocol';

const TIMEOUT_MS = 30_000;

function rangeTransport(kind: NativeKind = nativeKind()): HttpFn {
  if (kind === 'shell') return shellRangeHttp(shellHttp());
  if (kind === 'capacitor') return capacitorHttp();
  return browserFetchHttp();
}

export interface UrlSourceOptions {
  url: string;
  http?: HttpFn;
  mime?: string;
  maxConcurrent?: number;
}

export const MAX_SOURCE_READS = 3;

export function parseContentRange(raw: string | undefined): { start: number; end: number; total: number | null } | null {
  const m = raw ? /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(raw.trim()) : null;
  if (!m) return null;
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? null : Number(m[3]) };
}

async function call(http: HttpFn, req: HttpRequest, web: boolean): Promise<HttpResponse> {
  try {
    return await http(req);
  } catch (err) {
    if (req.signal?.aborted) throw new RelayError('cancelled');
    if (err instanceof DebridError && err.code === 'busy') throw new RelayError('busy');
    throw new RelayError(web ? 'unshareable' : 'source');
  }
}

class ReadGate {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  enter(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new RelayError('cancelled'));
    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const granted = (): void => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      const cancel = (): void => {
        const i = this.queue.indexOf(granted);
        if (i >= 0) this.queue.splice(i, 1);
        reject(new RelayError('cancelled'));
      };
      this.queue.push(granted);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  leave(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.active -= 1;
  }
}

function sourceUrlOk(url: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(url);
}

export function urlRangeSource(opts: UrlSourceOptions): RangeSource {
  if (!sourceUrlOk(opts.url)) throw new RelayError('bad_request');
  const http = opts.http ?? rangeTransport();
  const web = opts.http === undefined && nativeKind() === null;
  const gate = new ReadGate(Math.max(1, opts.maxConcurrent ?? MAX_SOURCE_READS));
  const { url } = opts;
  let sizeP: Promise<number> | null = null;

  const probeSize = async (): Promise<number> => {
    const head = await call(http, { url, method: 'HEAD', timeoutMs: TIMEOUT_MS }, web).catch((err: unknown) => {
      if (err instanceof RelayError && err.code === 'cancelled') throw err;
      return null;
    });
    const len = head?.headers['content-length'];
    if (head && head.status >= 200 && head.status < 300 && typeof len === 'string' && /^\d+$/.test(len)) return Number(len);
    const probe = await call(http, { url, method: 'GET', headers: { Range: 'bytes=0-0' }, timeoutMs: TIMEOUT_MS }, web);
    const total = probe.status === 206 ? parseContentRange(probe.headers['content-range'])?.total : null;
    if (typeof total !== 'number' || !Number.isSafeInteger(total)) throw new RelayError('source');
    return total;
  };

  return {
    mime: opts.mime,
    size(): Promise<number> {
      if (!sizeP) {
        sizeP = probeSize().catch((err: unknown) => {
          sizeP = null;
          throw err;
        });
      }
      return sizeP;
    },
    async read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) throw new RelayError('bad_request');
      await gate.enter(signal);
      try {
        const res = await call(http, {
          url,
          method: 'GET',
          headers: { Range: `bytes=${start}-${end - 1}` },
          timeoutMs: TIMEOUT_MS,
          signal,
        }, web);
        if (res.status === 429 || res.status === 503) throw new RelayError('busy');
        if (res.status !== 206) throw new RelayError('source');
        const cr = res.headers['content-range'];
        if (cr !== undefined) {
          const parsed = parseContentRange(cr);
          if (!parsed || parsed.start !== start) throw new RelayError('source');
        }
        if (!res.body || res.body.byteLength !== end - start) throw new RelayError('source');
        return res.body;
      } finally {
        gate.leave();
      }
    },
  };
}
