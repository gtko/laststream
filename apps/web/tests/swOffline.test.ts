import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const SRC = fs.readFileSync(path.resolve(__dirname, '../public/ls-sw.js'), 'utf8');
const ORIGIN = 'https://app.laststream.app';

class FakeCache {
  store = new Map<string, Response>();
  key = (r: string | Request) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
  async match(r: string | Request) { const hit = this.store.get(this.key(r)); return hit ? hit.clone() : undefined; }
  async put(r: string | Request, res: Response) { this.store.set(this.key(r), res.clone()); }
  async add(r: string | Request) { const res = await env.fetch(typeof r === 'string' ? r : r.url); if (!res.ok) throw new Error('add'); await this.put(r, res); }
  async keys() { return [...this.store.keys()].map((p) => ({ url: ORIGIN + p })); }
  paths = () => [...this.store.keys()];
}
let env: { fetch: (u: string | Request) => Promise<Response> };

function boot(net: { online: boolean; html: string; status?: number; slow?: boolean }, page?: { active: boolean; navigated: string[] }) {
  const named = new Map<string, FakeCache>();
  const caches = {
    open: async (n: string) => { if (!named.has(n)) named.set(n, new FakeCache()); return named.get(n)!; },
    keys: async () => [...named.keys()],
    delete: async (n: string) => named.delete(n),
    match: async (r: string, o?: { cacheName?: string }) => {
      for (const [n, c] of named) if (!o?.cacheName || o.cacheName === n) { const hit = await c.match(r); if (hit) return hit; }
      return undefined;
    },
  };
  const fetched: string[] = [];
  env = {
    fetch: async (u) => {
      const url = new URL(typeof u === 'string' ? u : u.url, ORIGIN);
      fetched.push(url.pathname);
      if (!net.online) throw new TypeError('Failed to fetch');
      if (net.slow && url.pathname === '/') return new Promise<Response>(() => undefined);
      if (url.pathname === '/' || url.pathname === '/offline.html') return new Response(url.pathname === '/' ? net.html : 'offline', { status: url.pathname === '/' ? net.status ?? 200 : 200, headers: { 'content-type': 'text/html' } });
      return new Response('js:' + url.pathname, { headers: { 'content-type': 'text/javascript' } });
    },
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, fn: (e: unknown) => void) => { handlers[t] = fn; },
    skipWaiting: async () => undefined,
    clients: {
      claim: async () => undefined,
      matchAll: async () => [{ url: ORIGIN + '/#/movie/1', navigate: (u: string) => { page?.navigated.push(u); return new Promise(() => undefined); } }],
    },
    registration: { active: page?.active ? {} : null },
  };
  const SwRequest = function (u: string) { return { url: new URL(u, ORIGIN).href }; };
  vm.runInNewContext(SRC, { self, caches, fetch: (u: string | Request) => env.fetch(u), Response, Request: SwRequest, URL, setTimeout, clearTimeout, console });
  const waits: Promise<unknown>[] = [];
  const settle = async () => { while (waits.length) await waits.shift(); };
  const lifecycle = async (type: string) => { handlers[type]!({ waitUntil: (p: Promise<unknown>) => waits.push(p) }); await settle(); };
  const request = async (pathname: string, mode = 'cors'): Promise<Response | undefined> => {
    let out: Promise<Response> | undefined;
    const req = { url: ORIGIN + pathname, method: 'GET', mode };
    handlers.fetch!({ request: req, respondWith: (p: Promise<Response>) => { out = p; }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    const res = out ? await out : undefined;
    await settle();
    return res;
  };
  const message = async (data: unknown) => { handlers.message!({ data, waitUntil: (p: Promise<unknown>) => waits.push(p) }); await settle(); };
  return { named, fetched, lifecycle, request, message };
}

const HTML = '<script type="module" src="/assets/index-a1.js"></script><link rel="modulepreload" href="/assets/i18n-b2.js"><link href="/assets/index-c3.css" rel="stylesheet">';

describe('service worker : app ouvrable hors ligne', () => {
  it('installation : page et fichiers cités copiés ; hors ligne, la page et ses fichiers sont resservis', async () => {
    const net = { online: true, html: HTML };
    const sw = boot(net);
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect(sw.named.get('ls-assets-v1')!.paths()).toEqual(['/assets/index-a1.js', '/assets/i18n-b2.js', '/assets/index-c3.css']);
    net.online = false;
    expect(await (await sw.request('/', 'navigate'))!.text()).toBe(HTML);
    expect(await (await sw.request('/assets/index-a1.js'))!.text()).toBe('js:/assets/index-a1.js');
  });

  it('modèles lourds, API et autres pages ne sont jamais interceptés ; page inconnue hors ligne : écran hors ligne', async () => {
    const net = { online: true, html: HTML };
    const sw = boot(net);
    await sw.lifecycle('install');
    expect(await sw.request('/assets/model-x.onnx')).toBeUndefined();
    expect(await sw.request('/lt/tmdb/movie/1')).toBeUndefined();
    net.online = false;
    expect(await (await sw.request('/autre', 'navigate'))!.text()).toBe('offline');
  });

  it('nouvelle version de la page : les anciens fichiers sont oubliés', async () => {
    const net = { online: true, html: HTML };
    const sw = boot(net);
    await sw.lifecycle('install');
    await sw.request('/assets/lazy-old.js');
    net.html = '<script type="module" src="/assets/index-z9.js"></script>';
    await sw.request('/', 'navigate');
    expect(sw.named.get('ls-assets-v1')!.paths()).toEqual(['/assets/index-z9.js']);
  });

  it('fichiers signalés par la page (chargés avant le service worker) : copiés, sauf lourds ou d’une autre origine', async () => {
    const sw = boot({ online: true, html: HTML });
    await sw.message({ type: 'ls-keep-assets', urls: [ORIGIN + '/assets/main-1.js', ORIGIN + '/assets/m.wasm', 'https://cdn.example/assets/x.js', ORIGIN + '/lt/x'] });
    expect(sw.named.get('ls-assets-v1')!.paths()).toEqual(['/assets/main-1.js']);
  });

  const NEXT = '<script type="module" src="/assets/index-z9.js"></script>';

  it('après une mise en ligne : la nouvelle page est servie tout de suite, jamais l’ancienne sans ses fichiers', async () => {
    const net = { online: true, html: HTML };
    const sw = boot(net);
    await sw.lifecycle('install');
    net.html = NEXT;
    expect(await (await sw.request('/', 'navigate'))!.text()).toBe(NEXT);
  });

  it('serveur en erreur ou muet : la page gardée est servie et ses fichiers restent', async () => {
    const net = { online: true, html: HTML, status: 200, slow: false };
    const sw = boot(net);
    await sw.lifecycle('install');
    net.html = NEXT;
    net.status = 503;
    expect(await (await sw.request('/', 'navigate'))!.text()).toBe(HTML);
    net.status = 200;
    net.slow = true;
    expect(await (await sw.request('/', 'navigate'))!.text()).toBe(HTML);
    expect(sw.named.get('ls-assets-v1')!.paths()).toContain('/assets/index-a1.js');
  });

  it('remplacement du service worker : une page restée vide est rouverte, une page démarrée est laissée', async () => {
    const blank = { active: true, navigated: [] as string[] };
    const a = boot({ online: true, html: HTML }, blank);
    await a.lifecycle('install');
    await a.lifecycle('activate');
    expect(blank.navigated).toEqual([ORIGIN + '/#/movie/1']);

    const started = { active: true, navigated: [] as string[] };
    const b = boot({ online: true, html: HTML }, started);
    await b.request('/assets/main-x1.js');
    await b.lifecycle('install');
    await b.lifecycle('activate');
    expect(started.navigated).toEqual([]);

    const first = { active: false, navigated: [] as string[] };
    const c = boot({ online: true, html: HTML }, first);
    await c.lifecycle('install');
    await c.lifecycle('activate');
    expect(first.navigated).toEqual([]);
  });
});
