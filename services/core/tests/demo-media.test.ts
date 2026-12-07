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
