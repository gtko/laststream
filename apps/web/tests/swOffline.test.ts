// Service worker public/ls-sw.js : l'app reste ouvrable sans connexion. Page gardée et resservie hors ligne, fichiers de
// l'app copiés (sauf modèles lourds), fichiers signalés par la page copiés, API jamais touchée. Exécuté dans un faux
// environnement de service worker (vm) avec un faux CacheStorage et un faux fetch.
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
  async keys() { return [...this.store.keys()]; }
}
let env: { fetch: (u: string | Request) => Promise<Response> };

function boot(net: { online: boolean; html: string }) {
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
      if (url.pathname === '/' || url.pathname === '/offline.html') return new Response(url.pathname === '/' ? net.html : 'offline', { headers: { 'content-type': 'text/html' } });
      return new Response('js:' + url.pathname, { headers: { 'content-type': 'text/javascript' } });
    },
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, fn: (e: unknown) => void) => { handlers[t] = fn; },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
    registration: {},
  };
  // Request relatif à l'origine du service worker, comme dans un navigateur.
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
    expect(await sw.named.get('ls-assets-v1')!.keys()).toEqual(['/assets/index-a1.js', '/assets/i18n-b2.js', '/assets/index-c3.css']);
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
    expect(await sw.named.get('ls-assets-v1')!.keys()).toEqual(['/assets/index-z9.js']);
  });

  it('fichiers signalés par la page (chargés avant le service worker) : copiés, sauf lourds ou d’une autre origine', async () => {
    const sw = boot({ online: true, html: HTML });
    await sw.message({ type: 'ls-keep-assets', urls: [ORIGIN + '/assets/main-1.js', ORIGIN + '/assets/m.wasm', 'https://cdn.example/assets/x.js', ORIGIN + '/lt/x'] });
    expect(await sw.named.get('ls-assets-v1')!.keys()).toEqual(['/assets/main-1.js']);
  });
});
