import type { MiddlewareHandler } from 'hono';
import type { AppEnv, Ctx } from '../http/app-env.js';
import type { MaintenanceSetting } from '../user/app-settings.js';
import type { MaintenanceGate } from './maintenance.js';

/** Adaptateur HTTP du mode maintenance : réponse 503 et middleware. L'état (cache, lecture) vit dans maintenance.ts. */
export type { MaintenanceGate } from './maintenance.js';

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const DEFAULT_MESSAGE = 'Le service est en maintenance. Merci de réessayer dans quelques instants.';

/** Réponse 503 de maintenance : page HTML pour un navigateur, JSON sinon. */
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

/** Chemins qui répondent même en maintenance : administration, sonde de santé, connexion (le propriétaire doit pouvoir entrer). */
function exempt(c: Ctx): boolean {
  const path = c.req.path;
  if (path === '/admin' || path.startsWith('/admin/')) return true;
  if (path === '/health') return true;
  // Webhook Stripe : un paiement reçu pendant la maintenance doit quand même être enregistré.
  if (c.req.method === 'POST' && path === '/billing/stripe/webhook') return true;
  // Écran d'inscription : doit pouvoir annoncer la maintenance au lieu d'échouer.
  if (c.req.method === 'GET' && (path === '/user/signup-info' || path === '/user/signup-info/')) return true;
  return c.req.method === 'POST' && (path === '/user/login' || path === '/user/login/');
}

/** Mode maintenance : tout répond 503 (JSON ou page) sauf /admin, /health et la connexion (refusée ensuite aux non-propriétaires). */
export function maintenanceMiddleware(gate: MaintenanceGate): MiddlewareHandler<AppEnv> {
  return async (c, next): Promise<Response | undefined> => {
    const state = exempt(c) ? undefined : await gate.current();
    if (state?.enabled === true) return maintenanceResponse(c, state);
    await next();
    return undefined;
  };
}
