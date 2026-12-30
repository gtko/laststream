import { isIP } from 'node:net';
import type { ContentRef } from '../types.js';
import { isNonPublicAddress } from './ip.js';
import { upstreamDisplayName, upstreamStreamUrl, type UpstreamSource } from './upstream.js';

export interface DeviceFetchEntry {
  addonId: string;
  url: string;
}

function isPublicHost(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0) return !isNonPublicAddress(host);
  return host.includes('.') && !/\.(?:local|lan|internal|localhost)$/i.test(host);
}

export function deviceFetchEntry(source: UpstreamSource, ref: ContentRef): DeviceFetchEntry | undefined {
  let target: URL;
  try {
    target = new URL(source.url);
  } catch {
    return undefined;
  }
  if ((target.protocol !== 'https:' && target.protocol !== 'http:') || !isPublicHost(target)) return undefined;
  return { addonId: upstreamDisplayName(source), url: upstreamStreamUrl(source.url, ref) };
}
