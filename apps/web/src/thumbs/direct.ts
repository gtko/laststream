import type { FetchRange, RangeResponse } from './bytes';

export type FetchFn = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<HttpRangeReply>;
interface HttpRangeReply { status: number; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }

export class RangeAuthError extends Error {
  constructor() { super('range_auth'); }
}

export function totalFromContentRange(value: string | null): number | null {
  const m = value === null ? null : /\/(\d+)\s*$/.exec(value);
  return m === null ? null : Number(m[1]);
}

async function toResult(res: HttpRangeReply): Promise<RangeResponse> {
  if (res.status === 416) return { data: new Uint8Array(0), total: totalFromContentRange(res.headers.get('content-range')) };
  if (res.status === 401 || res.status === 403) throw new RangeAuthError();
  if (res.status !== 206) throw new Error(`range_http_${res.status}`);
  return { data: new Uint8Array(await res.arrayBuffer()), total: totalFromContentRange(res.headers.get('content-range')) };
}

export function directFetchRange(url: string, fetchFn: FetchFn): FetchRange {
  return async (start, end, signal) => toResult(await fetchFn(url, { signal, headers: { Range: `bytes=${start}-${end}` } }));
}
