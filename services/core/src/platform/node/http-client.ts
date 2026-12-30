import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { Agent, request } from 'undici';
import { isNonPublicAddress } from '../../sources/ip.js';
import { SourceError, UnsafeTargetError } from '../../sources/http.js';
import type { HostLookup, HttpClient, RawResponse, StreamRequestOptions } from '../types.js';

async function resolveHost(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

export function pinnedLookup(resolve: HostLookup = resolveHost): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0 || addresses.some((address) => isNonPublicAddress(address))) {
          callback(new UnsafeTargetError(), '', 4);
          return;
        }
        const records: LookupAddress[] = addresses.map((address) => ({ address, family: isIP(address) === 6 ? 6 : 4 }));
        const [first] = records;
        if (options.all === true || first === undefined) {
          callback(null, records);
          return;
        }
        callback(null, first.address, first.family);
      },
      (err: unknown) => callback(err instanceof Error ? err : new SourceError('hôte non résolu'), '', 4),
    );
  };
}

export function createPinnedAgent(resolve: HostLookup = resolveHost): Agent {
  return new Agent({ connect: { lookup: pinnedLookup(resolve) } });
}

let pinned: Agent | undefined;
let plain: Agent | undefined;

async function streamRequest(url: URL, options: StreamRequestOptions): Promise<RawResponse> {
  const dispatcher = options.allowLocal ? (plain ??= new Agent()) : (pinned ??= createPinnedAgent());
  const upstream = await request(url, {
    method: options.method,
    headers: { ...options.headers },
    dispatcher,
    headersTimeout: options.headersTimeoutMs,
    bodyTimeout: options.bodyTimeoutMs,
  });
  return {
    statusCode: upstream.statusCode,
    headers: upstream.headers,
    body: upstream.body,
    dump: () => upstream.body.dump(),
  };
}

export const nodeHttpClient: HttpClient = {
  fetch: (...args) => globalThis.fetch(...args),
  resolveHost,
  pinnedDispatcher: (lookupHost) => createPinnedAgent(lookupHost),
  stream: streamRequest,
};
