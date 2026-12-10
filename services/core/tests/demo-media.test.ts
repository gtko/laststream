import { describe, expect, it } from 'vitest';
import { newApp } from '../src/http/app-env.js';
import { createR2DemoMedia } from '../src/platform/workers/demo-media.js';
import { registerDemoMediaRoutes } from '../src/routes/demo-media.js';

// Films libres du mode démo (LAST-1751) : /demo/media/<fichier> depuis R2 (clés demo/), plages 206 pour la vidéo.
const BYTES = new Uint8Array(100).map((_, i) => i);

function fakeBucket(seen: string[]) {
  const object = (key: string, range?: { offset: number; length: number }) => ({
    key, size: BYTES.length, httpEtag: '"e1"', range,
    body: new Response(range ? BYTES.slice(range.offset, range.offset + range.length) : BYTES).body,
  });
  return {
    async get(key: string, opts?: { range?: Headers }) {
      seen.push('get ' + key);
      if (key !== 'demo/tears-of-steel-1080p.mp4' && key !== 'demo/tears-of-steel-fr.srt') return null;
      const m = /^bytes=(\d+)-(\d+)$/.exec(opts?.range?.get('range') ?? '');
      return object(key, m ? { offset: +m[1], length: +m[2] - +m[1] + 1 } : undefined);
    },
    async head(key: string) {
      seen.push('head ' + key);
      return key === 'demo/tears-of-steel-1080p.mp4' ? { key, size: BYTES.length, httpEtag: '"e1"' } : null;
    },
  };
}

function appWith(seen: string[] = []) {
  const app = newApp();
  registerDemoMediaRoutes(app, createR2DemoMedia(fakeBucket(seen) as never));
  return app;
}

describe('GET /demo/media/:file', () => {
  it('vidéo entière : 200, type MP4, longueur, CORS ouvert, cache', async () => {
    const res = await appWith().request('/demo/media/tears-of-steel-1080p.mp4');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('content-length')).toBe('100');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toBe('public, max-age=604800');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(BYTES);
  });

  it('plage : 206 et Content-Range', async () => {
    const res = await appWith().request('/demo/media/tears-of-steel-1080p.mp4', { headers: { range: 'bytes=10-19' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(res.headers.get('content-length')).toBe('10');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(BYTES.slice(10, 20));
  });

  it('HEAD : taille sans corps', async () => {
    const res = await appWith().request('/demo/media/tears-of-steel-1080p.mp4', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('100');
    expect(await res.text()).toBe('');
  });

  it('sous-titres : type SubRip', async () => {
    const res = await appWith().request('/demo/media/tears-of-steel-fr.srt');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/x-subrip; charset=utf-8');
  });

  it('nom invalide ou absent : 404 sans lecture de R2 pour un nom invalide', async () => {
    const seen: string[] = [];
    const app = appWith(seen);
    for (const p of ['/demo/media/..%2Fwindows%2Fx.exe', '/demo/media/Evil.mp4', '/demo/media/x.exe', '/demo/media/.mp4']) {
      expect((await app.request(p)).status, p).toBe(404);
    }
    expect(seen).toEqual([]);
    expect((await app.request('/demo/media/sintel-1080p.mp4')).status).toBe(404);
    expect(seen).toEqual(['get demo/sintel-1080p.mp4']);
  });
});

// Secours : fichier absent de R2, relayé depuis la release GitHub demo-media-v1 (workflow demo-media.yml).
describe('GET /demo/media/:file, secours release GitHub', () => {
  const calls: { url: string; range: string | null }[] = [];
  const fetcher = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input);
    const range = new Headers(init?.headers).get('range');
    calls.push({ url, range });
    if (!url.endsWith('/demo-media-v1/sintel-1080p.mp4')) return new Response('Not Found', { status: 404 });
    const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
    if (!m) return new Response(BYTES, { status: 200, headers: { 'content-length': '100', etag: '"gh"' } });
    const part = BYTES.slice(+m[1], +m[2] + 1);
    return new Response(part, { status: 206, headers: { 'content-length': String(part.length), 'content-range': `bytes ${m[1]}-${m[2]}/100`, etag: '"gh"' } });
  }) as typeof fetch;
  const app = () => {
    const a = newApp();
    registerDemoMediaRoutes(a, createR2DemoMedia(fakeBucket([]) as never, fetcher));
    return a;
  };

  it('vidéo absente de R2 : servie depuis la release, entière et par plage', async () => {
    const full = await app().request('/demo/media/sintel-1080p.mp4');
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/mp4');
    expect(full.headers.get('content-length')).toBe('100');
    expect(full.headers.get('access-control-allow-origin')).toBe('*');
    const part = await app().request('/demo/media/sintel-1080p.mp4', { headers: { range: 'bytes=10-19' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(BYTES.slice(10, 20));
  });

  it('HEAD : taille totale lue sur un octet, sans corps', async () => {
    calls.length = 0;
    const res = await app().request('/demo/media/sintel-1080p.mp4', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('100');
    expect(await res.text()).toBe('');
    expect(calls).toEqual([{ url: 'https://github.com/gtko/laststream/releases/download/demo-media-v1/sintel-1080p.mp4', range: 'bytes=0-0' }]);
  });

  it('présent dans R2 : la release n’est pas interrogée ; absent partout ou injoignable : 404', async () => {
    calls.length = 0;
    expect((await app().request('/demo/media/tears-of-steel-1080p.mp4')).status).toBe(200);
    expect(calls).toEqual([]);
    expect((await app().request('/demo/media/charge-1080p.mp4')).status).toBe(404);
    const down = newApp();
    registerDemoMediaRoutes(down, createR2DemoMedia(fakeBucket([]) as never, (async () => { throw new Error('réseau'); }) as never));
    expect((await down.request('/demo/media/sintel-1080p.mp4')).status).toBe(404);
  });
});
