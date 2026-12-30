import type { R2Bucket } from '@cloudflare/workers-types';
import type { AvatarAssets } from '../types.js';

function etagMatches(header: string, etag: string): boolean {
  if (header.trim() === '*') return true;
  const weak = (value: string): string => value.trim().replace(/^W\//, '');
  return header.split(',').some((candidate) => weak(candidate) === weak(etag));
}

export function createR2AvatarAssets(bucket: R2Bucket): AvatarAssets {
  return {
    async serve(request, key) {
      const object = await bucket.get(key);
      if (object === null) return null;
      const headers = new Headers({ ETag: object.httpEtag });
      const ifNoneMatch = request.headers.get('if-none-match');
      if (ifNoneMatch !== null && etagMatches(ifNoneMatch, object.httpEtag)) {
        await object.body.cancel();
        return new Response(null, { status: 304, headers });
      }
      return new Response(object.body, { status: 200, headers });
    },
  };
}
