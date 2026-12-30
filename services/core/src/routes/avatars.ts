import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { App } from '../http/app-env.js';
import type { AvatarAssets } from '../platform/index.js';

const PREFIX = '/avatars/';
const AVATAR_KEY = /^(?:catalog\.json|c\/[a-z0-9][a-z0-9-]{0,47}\.json|i\/[a-z0-9][a-z0-9-]{0,47}\/[a-z0-9][a-z0-9-]{0,47}\.webp)$/;
const IMAGE_CACHE = 'public, max-age=31536000, immutable';
const JSON_CACHE = 'public, max-age=3600';

export function registerAvatarRoutes(app: App, assets: AvatarAssets): void {
  app.get('/avatars/*', async (c) => {
    const key = c.req.path.slice(PREFIX.length);
    const response = AVATAR_KEY.test(key) ? await assets.serve(c.req.raw, key) : null;
    if (response === null) return c.body(null, 404, { 'Cache-Control': 'no-store' });
    const image = key.endsWith('.webp');
    const headers = new Headers(response.headers);
    headers.set('Content-Type', image ? 'image/webp' : 'application/json; charset=utf-8');
    headers.set('Cache-Control', image ? IMAGE_CACHE : JSON_CACHE);
    const status = response.status as ContentfulStatusCode;
    const values = Object.fromEntries(headers);
    return response.body === null ? c.body(null, status, values) : c.body(response.body, status, values);
  });
}
