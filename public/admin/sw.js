// LM Admin service worker: telepíthetőség, alap offline héj, push-értesítések.
// Személyes adatot NEM gyorsítótárazunk: az /api/ kérések mindig a hálózatról jönnek.
const CACHE = 'lm-admin-v1';
const SHELL = ['/admin/', '/admin/admin.css', '/admin/js/main.js', '/admin/js/api.js', '/admin/js/ui.js', '/admin/js/state.js', '/admin/js/views.js', '/admin/js/calendar.js', '/admin/js/booking-sheet.js', '/admin/js/push-client.js', '/admin/icons/icon-192.png', '/admin/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (!url.pathname.startsWith('/admin/')) return;
  // Hálózat először, hiba esetén a mentett héj
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/admin/'))));
});

// A szerver tartalom nélküli push-t küld; itt kérjük le a legfrissebb olvasatlan értesítést.
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let title = 'LM Massage Studio';
    let body = 'Új esemény történt – nyisd meg az alkalmazást.';
    let tag = 'lm-admin';
    try {
      const res = await fetch('/api/admin/notifications?unread=1&limit=1', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        const n = data.notifications && data.notifications[0];
        if (n) { title = n.title; body = n.body || ''; tag = `lm-${n.id}`; }
      }
    } catch { /* hálózati hiba: általános üzenet */ }
    await self.registration.showNotification(title, { body, tag, icon: '/admin/icons/icon-192.png', badge: '/admin/icons/icon-192.png', data: { url: '/admin/#attekinto' } });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = all.find((c) => c.url.includes('/admin/'));
    if (existing) { await existing.focus(); existing.postMessage({ type: 'refresh' }); return; }
    await self.clients.openWindow(e.notification.data?.url || '/admin/');
  })());
});
