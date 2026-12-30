import type { MiddlewareHandler } from 'hono';
import type { AppEnv, Ctx } from '../http/app-env.js';
import type { MaintenanceSetting } from '../user/app-settings.js';
import type { MaintenanceGate } from './maintenance.js';

export type { MaintenanceGate } from './maintenance.js';

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const DEFAULT_MESSAGE = 'Le service est en maintenance. Merci de réessayer dans quelques instants.';

export function maintenanceResponse(c: Ctx, state: MaintenanceSetting): Response {
  const message = state.message === '' ? DEFAULT_MESSAGE : state.message;
  const headers = { 'Retry-After': '300', 'Cache-Control': 'no-store' };
  const accept = c.req.header('accept') ?? '';
  const htmlFirst = accept.includes('text/html') && !accept.startsWith('application/json');
  if (!htmlFirst) {
    return c.body(JSON.stringify({ error: 'maintenance', message }), 503, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
  }
  const page = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Maintenance</title>
<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:32rem;padding:2rem;text-align:center}h1{font-size:1.4rem}</style></head>
<body><main><h1>Maintenance en cours</h1><p>${escapeHtml(message)}</p></main></body></html>`;
  return c.body(page, 503, { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
}

function exempt(c: Ctx): boolean {
  const path = c.req.path;
  if (path === '/admin' || path.startsWith('/admin/')) return true;
  if (path === '/health') return true;
  if (c.req.method === 'POST' && path === '/billing/stripe/webhook') return true;
  if (c.req.method === 'GET' && (path === '/user/signup-info' || path === '/user/signup-info/')) return true;
  return c.req.method === 'POST' && (path === '/user/login' || path === '/user/login/');
}

export function maintenanceMiddleware(gate: MaintenanceGate): MiddlewareHandler<AppEnv> {
  return async (c, next): Promise<Response | undefined> => {
    const state = exempt(c) ? undefined : await gate.current();
    if (state?.enabled === true) return maintenanceResponse(c, state);
    await next();
    return undefined;
  };
}
