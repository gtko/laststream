import { netFetch } from './net';

export type Progress = (loaded: number, total: number) => void;

export async function openModelCache(name: string): Promise<Cache | null> {
  try { return typeof caches === 'undefined' ? null : await caches.open(name); } catch { return null; }
}

async function readBody(res: Response, url: string, onProgress?: Progress): Promise<ArrayBuffer> {
  const total = Number(res.headers.get('content-length')) || 0;
  let loaded = 0;
  const counted = res.body
    ? res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) { loaded += chunk.byteLength; onProgress?.(loaded, total); ctl.enqueue(chunk); },
    }))
    : null;
  if (!counted) return res.arrayBuffer();
  const body = url.endsWith('.gz') ? counted.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>) : counted;
  return new Response(body).arrayBuffer();
}

export async function fetchFirst(urls: readonly string[], onProgress?: Progress): Promise<ArrayBuffer> {
  let last: unknown = new Error('model_no_source');
  for (const url of urls) {
    try {
      const res = await netFetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) throw new Error('model_http_' + res.status);
      return await readBody(res, url, onProgress);
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

export async function cachedFile(cache: Cache | null, key: string, urls: readonly string[], onProgress?: Progress): Promise<ArrayBuffer> {
  const hit = cache ? await cache.match(key).catch(() => undefined) : undefined;
  if (hit) return hit.arrayBuffer();
  const buf = await fetchFirst(urls, onProgress);
  if (cache) await cache.put(key, new Response(buf.slice(0))).catch(() => undefined);
  return buf;
}

export async function fileIsCached(cacheName: string, key: string): Promise<boolean> {
  const cache = await openModelCache(cacheName);
  return !!cache && !!(await cache.match(key).catch(() => undefined));
}
