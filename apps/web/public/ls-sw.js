// Service worker de Laststream : rend l'app installable et la garde ouvrable SANS connexion.
// - Pages (navigations) : stale-while-revalidate (copie locale servie instantanément, rafraîchie en arrière-plan) ;
//   hors ligne, la dernière page reçue est resservie (accueil hors connexion : téléchargements, médiathèque). Sans copie : écran hors ligne.
// - Fichiers de l'app (/assets/*, noms à empreinte, donc immuables) : copie d'abord, sinon réseau puis copie. Les modèles
//   lourds (.onnx, .bin, .wasm, vidéos) ne sont pas copiés. Une nouvelle version de l'app (page différente) repart d'un cache vide.
// - Tout le reste (API, TMDB, flux) n'est jamais touché.
// (L'ancien service-worker.js reste le coupe-circuit qui nettoie l'ancienne app.)
const OFFLINE = 'ls-offline-v1';
const SHELL = 'ls-shell-v1';
const ASSETS = 'ls-assets-v1';
const KEEP = [OFFLINE, SHELL, ASSETS];
const PAGE = '/';
const HEAVY = /\.(onnx|bin|wasm|mp4|webm|m4a)$/i;
const NAV_TIMEOUT_MS = 6000;

/** Fichiers de l'app cités par la page (script d'entrée, préchargements, feuilles de style). */
function assetsOf(html) {
  const out = new Set();
  const re = /(?:src|href)="(\/assets\/[^"]+)"/g;
  let m;
  while ((m = re.exec(html))) if (!HEAVY.test(m[1])) out.add(m[1]);
  return [...out];
}

/** Page reçue : gardée pour le hors ligne ; nouvelle version : les anciens fichiers sont oubliés, ceux de la page copiés. */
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

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const c = await caches.open(OFFLINE);
    await c.add(new Request('/offline.html', { cache: 'reload' }));
    // Première installation : la page et ses fichiers tout de suite, pour un démarrage hors ligne dès la prochaine ouverture.
    try { const res = await fetch(PAGE, { cache: 'no-store' }); if (res.ok) await keepPage(res); } catch (_) { /* hors ligne */ }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

const isAppPage = (url) => url.origin === self.location.origin && (url.pathname === '/' || url.pathname === '/index.html');

async function onNavigate(event) {
  const app = isAppPage(new URL(event.request.url));
  const kept = app ? await caches.match(PAGE, { cacheName: SHELL }) : undefined;
  if (kept) {
    // Stale-while-revalidate : démarre instantanément depuis le cache et met à jour la coque en arrière-plan.
    event.waitUntil(
      withTimeout(fetch(event.request), NAV_TIMEOUT_MS)
        .then((res) => {
          if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) return keepPage(res);
        })
        .catch(() => undefined),
    );
    return kept;
  }
  try {
    const res = await fetch(event.request);
    if (app && res.ok && (res.headers.get('content-type') || '').includes('text/html')) event.waitUntil(keepPage(res).catch(() => undefined));
    return res;
  } catch (_) {
    return (await caches.match('/offline.html')) || Response.error();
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

// La page signale les fichiers de l'app qu'elle a chargés avant que ce service worker ne la contrôle (premier lancement) :
// copiés eux aussi, sinon l'app ne pourrait pas démarrer hors ligne.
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
      } catch (_) { /* fichier introuvable ou hors ligne */ }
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

// Notifications push (LAST-1701) : message chiffré du serveur Laststream { title, body, url, tag }, affiché même si aucun
// onglet n'est ouvert. Un clic ramène un onglet existant de l'app (ou en ouvre un) sur la route du message.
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
      // Même document, autre ancre : l'app change de page sans se recharger.
      try { await win.navigate(target); } catch (_) { /* onglet d'une autre version : il reste au premier plan */ }
      return;
    }
    await self.clients.openWindow(target);
  })());
});
