import type { App, Ctx } from './http/app-env.js';
import type { UiAssets } from './platform/index.js';

const UI_INDEX_FILE = 'index.html';
const NO_CACHE_FILES: readonly string[] = [UI_INDEX_FILE, 'service-worker.js'];
const ASSET_CACHE = 'public, max-age=31536000, immutable';

const API_ROOT = /^\/(health|manifest\.json|config|user)(\/|$)/;
const API_CONFIG_ROUTE = /^\/[^/]+\/(manifest\.json|stream|play|lt|catalog)(\/|$)/;

export function isApiPath(path: string): boolean {
  return API_ROOT.test(path) || API_CONFIG_ROUTE.test(path);
}

export function sameOriginsFor(port: number, publicUrl?: string): string[] {
  const origins = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
  if (publicUrl !== undefined) origins.push(new URL(publicUrl).origin);
  return origins;
}

function fileNameOf(pathname: string): string {
  if (pathname.endsWith('/')) return UI_INDEX_FILE;
  return pathname.slice(pathname.lastIndexOf('/') + 1);
}

function withCacheHeaders(res: Response, pathname: string): Response {
  const headers = new Headers(res.headers);
  if (NO_CACHE_FILES.includes(fileNameOf(pathname))) {
    headers.set('Cache-Control', 'no-cache');
  } else if (pathname.startsWith('/assets/')) {
    headers.set('Cache-Control', ASSET_CACHE);
  }
  return new Response(res.body, { status: res.status, headers });
}

const SHARE_PAGE = /^\/t\/[^/]+\/?$/;

function withSharePageHeaders(res: Response, pathname: string): Response {
  if (!SHARE_PAGE.test(pathname)) return res;
  const headers = new Headers(res.headers);
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Robots-Tag', 'noindex');
  return new Response(res.body, { status: res.status, headers });
}

function isNavigation(c: Ctx): boolean {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return false;
  if (isApiPath(c.req.path)) return false;
  return /text\/html/i.test(c.req.header('accept') ?? '');
}

export function registerUiRoutes(app: App, ui: UiAssets): void {
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      await next();
      return;
    }
    const pathname = c.req.path;
    const file = await ui.serve(c.req.raw, pathname === '/' ? `/${UI_INDEX_FILE}` : pathname);
    if (file !== null) return withSharePageHeaders(withCacheHeaders(file, pathname), pathname);
    if (!isNavigation(c)) {
      await next();
      return;
    }
    const index = await ui.serve(c.req.raw, `/${UI_INDEX_FILE}`);
    if (index === null) {
      await next();
      return;
    }
    const headers = new Headers(index.headers);
    headers.set('Cache-Control', 'no-cache');
    return withSharePageHeaders(new Response(index.body, { status: index.status, headers }), pathname);
  });
}
