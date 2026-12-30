const OFFLINE = 'ls-offline-v1';
const SHELL = 'ls-shell-v1';
const ASSETS = 'ls-assets-v1';
const KEEP = [OFFLINE, SHELL, ASSETS];
const PAGE = '/';
const HEAVY = /\.(onnx|bin|wasm|mp4|webm|m4a)$/i;
const NAV_TIMEOUT_MS = 3000;
const APP_SCRIPT = /\/assets\/main-[^/]+\.js$/;
let replacing = false;

function assetsOf(html) {
  const out = new Set();
  const re = /(?:src|href)="(\/assets\/[^"]+)"/g;
  let m;
  while ((m = re.exec(html))) if (!HEAVY.test(m[1])) out.add(m[1]);
  return [...out];
}

async function keepPage(res) {
  const html = await res.clone().text();
  const shell = await caches.open(SHELL);
  const old = await shell.match(PAGE);
  const oldHtml = old ? await old.text() : '';
  await shell.put(PAGE, new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  if (oldHtml === html) return;
  if (oldHtml) await caches.delete(ASSETS);
  const assets = await caches.open(ASSETS);
  await Promise.all(assetsOf(html).map((u) => assets.match(u, { ignoreVary: true }).then((hit) => hit || assets.add(u)).catch(() => undefined)));
}

async function reopenBlankPages() {
  const assets = await caches.open(ASSETS);
  if ((await assets.keys()).some((r) => APP_SCRIPT.test(new URL(r.url).pathname))) return;
  const pages = await self.clients.matchAll({ type: 'window' });
  for (const c of pages) if (isAppPage(new URL(c.url))) c.navigate(c.url).catch(() => undefined);
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('install', (event) => {
  replacing = !!self.registration.active;
  event.waitUntil((async () => {
    const c = await caches.open(OFFLINE);
    await c.add(new Request('/offline.html', { cache: 'reload' }));
    try { const res = await fetch(PAGE, { cache: 'no-store' }); if (res.ok) await keepPage(res); } catch (_) {}
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
    if (replacing) await reopenBlankPages();
  })());
});

const isAppPage = (url) => url.origin === self.location.origin && (url.pathname === '/' || url.pathname === '/index.html');

async function onNavigate(event) {
  const app = isAppPage(new URL(event.request.url));
  const kept = app ? await caches.match(PAGE, { cacheName: SHELL }) : undefined;
  try {
    const res = await (kept ? withTimeout(fetch(event.request), NAV_TIMEOUT_MS) : fetch(event.request));
    if (kept && res.status >= 500) return kept;
    if (app && res.ok && (res.headers.get('content-type') || '').includes('text/html')) event.waitUntil(keepPage(res).catch(() => undefined));
    return res;
  } catch (_) {
    return kept || (await caches.match('/offline.html')) || Response.error();
  }
}

async function onAsset(req) {
  const c = await caches.open(ASSETS);
  const hit = await c.match(req, { ignoreVary: true, ignoreSearch: false });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) c.put(req, res.clone()).catch(() => undefined);
  return res;
}

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || msg.type !== 'ls-keep-assets' || !Array.isArray(msg.urls)) return;
  event.waitUntil((async () => {
    const c = await caches.open(ASSETS);
    await Promise.all(msg.urls.slice(0, 500).map(async (raw) => {
      try {
        const url = new URL(raw, self.location.origin);
        if (url.origin !== self.location.origin || !url.pathname.startsWith('/assets/') || HEAVY.test(url.pathname)) return;
        if (await c.match(url.pathname, { ignoreVary: true })) return;
        await c.add(url.pathname);
      } catch (_) {}
    }));
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') { event.respondWith(onNavigate(event)); return; }
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/assets/') || HEAVY.test(url.pathname)) return;
  event.respondWith(onAsset(req));
});

self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch (_) { msg = {}; }
  if (!msg || typeof msg.title !== 'string') return;
  const url = typeof msg.url === 'string' && /^#\/[\w\-/.?=&]*$/.test(msg.url) ? msg.url : '#/';
  event.waitUntil(self.registration.showNotification(msg.title, {
    body: typeof msg.body === 'string' ? msg.body : '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: typeof msg.tag === 'string' ? msg.tag : undefined,
    data: { url },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = (event.notification.data && event.notification.data.url) || '#/';
  event.waitUntil((async () => {
    const target = new URL('/' + route, self.location.origin).href;
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      await win.focus();
      try { await win.navigate(target); } catch (_) {}
      return;
    }
    await self.clients.openWindow(target);
  })());
});
