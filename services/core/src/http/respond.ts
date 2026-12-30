import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Ctx } from './app-env.js';

export function sendJson(c: Ctx, body: unknown, status: ContentfulStatusCode = 200): Response {
  return c.body(JSON.stringify(body), status, { 'Content-Type': 'application/json; charset=utf-8' });
}

export function sendEmpty(c: Ctx, status: 204 | 302 = 204): Response {
  return c.body(null, status);
}

export function sendBody(c: Ctx, body: string | Uint8Array, status: ContentfulStatusCode, contentType: string): Response {
  const data = typeof body === 'string' ? body : new Uint8Array(body);
  return c.body(data as string & Uint8Array, status, { 'Content-Type': contentType });
}

export function queryParams(c: Ctx): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of new URL(c.req.url).searchParams) {
    const previous = out[key];
    if (previous === undefined) out[key] = value;
    else if (Array.isArray(previous)) previous.push(value);
    else out[key] = [previous, value];
  }
  return out;
}

export function originalUrl(c: Ctx): string {
  const url = new URL(c.req.url);
  return `${url.pathname}${url.search}`;
}
