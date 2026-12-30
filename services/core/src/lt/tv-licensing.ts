import { isIP } from 'node:net';

const CREDENTIAL_PARAMS: ReadonlySet<string> = new Set(['u', 'p', 'user', 'username', 'pass', 'password', 'token', 'key']);

const XTREAM_LIVE = /^\/live\/[^/]+\/[^/]+\/\d+(\.[a-z0-9]+)?$/i;

const RESELLER_PATH = /^\/[a-z0-9]+\/[a-z0-9]+\/\d+\/?$/i;

export function isOfficialStreamUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0) return false;
  if (url.username !== '' || url.password !== '') return false;
  for (const name of url.searchParams.keys()) {
    if (CREDENTIAL_PARAMS.has(name.toLowerCase())) return false;
  }
  if (XTREAM_LIVE.test(url.pathname)) return false;
  if (url.port !== '' && RESELLER_PATH.test(url.pathname)) return false;
  return true;
}
