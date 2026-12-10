import type { R2Bucket, R2Range } from '@cloudflare/workers-types';
import type { DemoMedia } from '../types.js';

/** Préfixe des films libres du mode démo dans le bucket laststream-app-files. */
const PREFIX = 'demo/';

/** Premier octet et longueur d'une plage R2 résolue, pour l'en-tête Content-Range. */
function rangeBounds(range: R2Range, size: number): { start: number; length: number } {
  if ('suffix' in range && range.suffix !== undefined) {
    const length = Math.min(range.suffix, size);
    return { start: size - length, length };
  }
  const start = 'offset' in range && range.offset !== undefined ? range.offset : 0;
  const length = 'length' in range && range.length !== undefined ? range.length : size - start;
  return { start, length };
}

/**
 * Release GitHub où le workflow demo-media.yml publie les mêmes fichiers (pièces jointes) : secours quand R2 ne les a
 * pas. Le dépôt dans R2 se fait à la main ; sans ce secours, un dépôt oublié laissait la démo sans aucun film lisible.
 */
export const DEMO_RELEASE = 'https://github.com/gtko/laststream/releases/download/demo-media-v1/';

/** Taille totale lue dans « bytes 0-0/1234 ». */
const totalOf = (contentRange: string | null): string | null => /\/(\d+)$/.exec(contentRange ?? '')?.[1] ?? null;

/**
 * Fichier relayé en flux depuis la release GitHub, plages comprises (GitHub redirige vers son stockage, qui les sert).
 * HEAD : un octet demandé pour connaître la taille, sans corps rendu. Absent ou injoignable : null.
 */
async function serveFromRelease(fetcher: typeof fetch, request: Request, file: string): Promise<Response | null> {
  const head = request.method === 'HEAD';
  const range = head ? 'bytes=0-0' : request.headers.get('range');
  let upstream: Response;
  try {
    upstream = await fetcher(DEMO_RELEASE + file, { redirect: 'follow', headers: range ? { range } : {} });
  } catch {
    return null;
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel();
    return null;
  }
  const headers = new Headers({ 'Accept-Ranges': 'bytes' });
  const etag = upstream.headers.get('etag');
  if (etag) headers.set('ETag', etag);
  if (head) {
    await upstream.body?.cancel();
    const size = upstream.status === 206 ? totalOf(upstream.headers.get('content-range')) : upstream.headers.get('content-length');
    if (size) headers.set('Content-Length', size);
    return new Response(null, { status: 200, headers });
  }
  for (const name of ['Content-Length', 'Content-Range']) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

/**
 * Films libres du mode démo dans R2 (clés demo/<fichier>). Les plages (Range) sont servies en 206 : la vidéo se lit et
 * s'avance sans tout télécharger. HEAD sans corps. Fichier absent de R2 : relayé depuis la release GitHub si `fetcher`
 * est fourni, sinon null.
 */
export function createR2DemoMedia(bucket: R2Bucket, fetcher?: typeof fetch): DemoMedia {
  return {
    async serve(request, file) {
      const head = request.method === 'HEAD';
      const key = PREFIX + file;
      const wantsRange = request.headers.has('range');
      const object = head
        ? await bucket.head(key)
        : await bucket.get(key, wantsRange ? { range: request.headers as never } : undefined); // R2 lit l'en-tête Range lui-même
      if (object === null) return fetcher ? serveFromRelease(fetcher, request, file) : null;
      const headers = new Headers({ ETag: object.httpEtag, 'Accept-Ranges': 'bytes' });
      const body = !head && 'body' in object ? (object.body as unknown as ReadableStream) : null;
      if (wantsRange && !head && object.range !== undefined) {
        const { start, length } = rangeBounds(object.range, object.size);
        headers.set('Content-Range', `bytes ${start}-${start + length - 1}/${object.size}`);
        headers.set('Content-Length', String(length));
        return new Response(body, { status: 206, headers });
      }
      headers.set('Content-Length', String(object.size));
      return new Response(body, { status: 200, headers });
    },
  };
}
