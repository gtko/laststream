// Service worker minimal de Laststream (rend l'app installable). Aucun cache agressif :
// le réseau passe toujours en premier ; seul un écran « hors ligne » sert de repli aux navigations.
// (L'ancien service-worker.js reste le coupe-circuit qui nettoie l'ancienne app.)
const OFFLINE = 'ls-offline-v1';
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(OFFLINE).then((c) => c.add(new Request('/offline.html', { cache: 'reload' }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== OFFLINE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.mode !== 'navigate') return;
  event.respondWith(fetch(req).catch(async () => (await caches.match('/offline.html')) || Response.error()));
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
