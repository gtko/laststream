import { isIP } from 'node:net';
import { isDebridHost } from '../egress/debrid-guard.js';
import { isNonPublicAddress } from '../sources/ip.js';
import { UnsafeTargetError, type UrlGuard } from '../sources/http.js';

export { UnsafeTargetError };

const LOCAL_NAME = /(^|\.)(localhost|local|internal)$/;

function bareHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

export function isLiteralSafe(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = bareHost(url);
  if (host === '' || LOCAL_NAME.test(host) || isDebridHost(host)) return false;
  if (isIP(host) !== 0 && isNonPublicAddress(host)) return false;
  return true;
}

export function parseSafeUrl(raw: string | null | undefined): URL | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return isLiteralSafe(url) ? url : null;
}

export function createPublicGuard(): UrlGuard {
  return async (url) => {
    if (!isLiteralSafe(url)) throw new UnsafeTargetError();
  };
}
