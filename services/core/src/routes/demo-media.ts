import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { App, Ctx } from '../http/app-env.js';
import type { DemoMedia } from '../platform/index.js';

const DEMO_FILE = /^[a-z0-9][a-z0-9-]{0,63}\.(mp4|srt|vtt|jpg)$/;
const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  srt: 'application/x-subrip; charset=utf-8',
  vtt: 'text/vtt; charset=utf-8',
  jpg: 'image/jpeg',
};
const CACHE = 'public, max-age=604800';

async function serve(c: Ctx, media: DemoMedia): Promise<Response> {
  const file = c.req.param('file') ?? '';
  const m = DEMO_FILE.exec(file);
  const response = m ? await media.serve(c.req.raw, file) : null;
  if (m === null || response === null) return c.body(null, 404, { 'Cache-Control': 'no-store' });
  const headers = new Headers(response.headers);
  headers.set('Content-Type', TYPES[m[1]]);
  headers.set('Cache-Control', CACHE);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  const status = response.status as ContentfulStatusCode;
  const values = Object.fromEntries(headers);
  return response.body === null ? c.body(null, status, values) : c.body(response.body, status, values);
}

export function registerDemoMediaRoutes(app: App, media: DemoMedia): void {
  app.on(['GET', 'HEAD'], '/demo/media/:file', (c) => serve(c, media));
}
