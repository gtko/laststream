import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

const HKDF_INFO = 'lastaddon/lt/tv-hls/v1';

export interface UrlSigner {
  sign(scope: string, url: string): string;
  verify(scope: string, url: string, signature: string | null): boolean;
}

export function createUrlSigner(secret: string): UrlSigner {
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), HKDF_INFO, 32));
  const sign = (scope: string, url: string): string =>
    createHmac('sha256', key).update(JSON.stringify([scope, url])).digest('base64url');
  return {
    sign,
    verify(scope, url, signature) {
      if (signature === null || signature === '') return false;
      const expected = Buffer.from(sign(scope, url));
      const given = Buffer.from(signature);
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}
