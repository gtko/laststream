import { parseDebridUrl } from '../sources/debrid/hosts';
import { shellHttp, type HttpFn, type HttpResponse } from '../sources/debrid/http';
import { shellRangeHttp } from '../sources/debrid/nativeRange';
import { DebridError } from '../sources/debrid/types';
import { isAddonLinkUrl, isNativeLinkUrl } from './linkHosts';
import { BLOCKED_STATUS, createWebDownloadHttp } from './webHttp';

export type DownloadHttpKind = 'android' | 'shell' | 'web';

export interface DownloadHttpDeps {
  fetchImpl?: typeof fetch;
  shell?: HttpFn;
}

const BRIDGE_TIMEOUT_MS = 60_000;

const BLOCKING_CODES: ReadonlySet<string> = new Set(['host_not_allowed', 'redirect_not_allowed', 'range_unsupported', 'too_large', 'method_not_allowed']);

const isErrorStatus = (status: number | undefined): status is number => status !== undefined && status >= 400 && status <= 599;

const responseOf = (status: number): HttpResponse => ({ status, headers: {}, body: new Uint8Array(0) });

function bridgeOutcome(err: unknown): HttpResponse {
  if (err instanceof DebridError) {
    if (err.code === 'bad_status' && isErrorStatus(err.status)) return responseOf(err.status);
    if (BLOCKING_CODES.has(err.code)) return responseOf(BLOCKED_STATUS);
  }
  throw err;
}

function bridgeTransport(bridge: HttpFn, fallback?: HttpFn): HttpFn {
  return async (req) => {
    try {
      return await bridge({ ...req, timeoutMs: req.timeoutMs ?? BRIDGE_TIMEOUT_MS });
    } catch (err) {
      if (fallback && err instanceof DebridError && err.code === 'host_not_allowed') return fallback(req);
      return bridgeOutcome(err);
    }
  };
}

function isNativeAddonLink(raw: string): boolean {
  try {
    return isNativeLinkUrl(new URL(raw));
  } catch {
    return false;
  }
}

export function createDownloadHttp(kind: DownloadHttpKind, deps: DownloadHttpDeps = {}): HttpFn {
  const web = createWebDownloadHttp({ allowHost: isAddonLinkUrl, fetchImpl: deps.fetchImpl });
  if (kind !== 'shell') return web;
  const shell = deps.shell ?? shellRangeHttp(shellHttp());
  const debridBridge = bridgeTransport(shell);
  const addonBridge = bridgeTransport(shell, web);
  return (req) => {
    if (parseDebridUrl(req.url) !== null) return debridBridge(req);
    return isNativeAddonLink(req.url) ? addonBridge(req) : web(req);
  };
}
