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
 * Films libres du mode démo dans R2 (clés demo/<fichier>). Les plages (Range) sont servies en 206 : la vidéo se lit et
 * s'avance sans tout télécharger. HEAD sans corps. Fichier absent : null.
 */
export function createR2DemoMedia(bucket: R2Bucket): DemoMedia {
  return {
    async serve(request, file) {
      const head = request.method === 'HEAD';
      const key = PREFIX + file;
      const wantsRange = request.headers.has('range');
      const object = head
        ? await bucket.head(key)
        : await bucket.get(key, wantsRange ? { range: request.headers as never } : undefined); // R2 lit l'en-tête Range lui-même
      if (object === null) return null;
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
