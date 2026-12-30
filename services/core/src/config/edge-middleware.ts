import { isIP } from 'node:net';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv, Ctx } from '../http/app-env.js';
import { runtimeEnv } from '../platform/index.js';
import { safeEqual } from '../user/crypto.js';

const EDGE_HEADER = 'x-laststream-edge';
const CLIENT_IP_HEADER = 'x-laststream-client-ip';
const CLIENT_ASN_HEADER = 'x-laststream-client-asn';
const CLIENT_ASORG_HEADER = 'x-laststream-client-asorg';
const CLIENT_COUNTRY_HEADER = 'x-laststream-client-country';

function decodeHeader(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  try {
    return decodeURIComponent(raw).slice(0, 200);
  } catch {
    return undefined;
  }
}
const MIN_SECRET_LENGTH = 16;

function edgeSecret(): string | undefined {
  const raw = runtimeEnv().get('LASTADDON_EDGE_SECRET')?.trim();
  return raw !== undefined && raw.length >= MIN_SECRET_LENGTH ? raw : undefined;
}

export function isEdgeRequest(c: Ctx): boolean {
  return c.get('edge') === true;
}

export function edgeTrust(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const secret = edgeSecret();
    const given = c.req.header(EDGE_HEADER);
    if (secret !== undefined && given !== undefined && safeEqual(given, secret)) {
      c.set('edge', true);
      const clientIp = c.req.header(CLIENT_IP_HEADER)?.trim();
      if (clientIp !== undefined && isIP(clientIp) !== 0) c.set('ip', clientIp);
      const asn = Number(c.req.header(CLIENT_ASN_HEADER));
      const country = c.req.header(CLIENT_COUNTRY_HEADER)?.trim().toUpperCase();
      const net = c.get('net');
      c.set('net', {
        asn: Number.isInteger(asn) && asn > 0 ? asn : net.asn,
        asOrg: decodeHeader(c.req.header(CLIENT_ASORG_HEADER)) ?? net.asOrg,
        country: country !== undefined && /^[A-Z][A-Z0-9]$/.test(country) ? country : net.country,
      });
    }
    await next();
  };
}
