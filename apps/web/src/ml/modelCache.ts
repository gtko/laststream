/*
 * Fichiers de modèles téléchargés à la demande (karaoké, floutage des scènes sensibles) : une seule fois, au premier usage,
 * puis gardés dans le cache du navigateur (Cache Storage, qui survit aux redémarrages, aussi dans la WebView Android et
 * Windows). Les adresses sont essayées dans l'ordre ; une adresse finissant par « .gz » est décompressée sur l'appareil.
 */

import { netFetch } from './net';

export type Progress = (loaded: number, total: number) => void;

export async function openModelCache(name: string): Promise<Cache | null> {
  try { return typeof caches === 'undefined' ? null : await caches.open(name); } catch { return null; }
}

/** Lit la réponse en comptant les octets reçus ; décompresse si l'adresse finit par « .gz ». */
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

/** Premier fichier lisible parmi `urls`, sans passer par le cache. */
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

/** Fichier rangé sous `key` (clé fixe, quelle que soit l'adresse qui a servi) ; téléchargé s'il n'y est pas encore. */
export async function cachedFile(cache: Cache | null, key: string, urls: readonly string[], onProgress?: Progress): Promise<ArrayBuffer> {
  const hit = cache ? await cache.match(key).catch(() => undefined) : undefined;
  if (hit) return hit.arrayBuffer();
  const buf = await fetchFirst(urls, onProgress);
  if (cache) await cache.put(key, new Response(buf.slice(0))).catch(() => undefined);
  return buf;
}

/** Le fichier est-il déjà sur l'appareil ? (pour annoncer ou non un téléchargement) */
export async function fileIsCached(cacheName: string, key: string): Promise<boolean> {
  const cache = await openModelCache(cacheName);
  return !!cache && !!(await cache.match(key).catch(() => undefined));
}
