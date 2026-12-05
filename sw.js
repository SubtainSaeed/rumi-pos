// Offline support: precache the app shell, cache Google Fonts on first use.
const VERSION = 'rumi-pos-v17';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/ctx.js', 'js/util.js', 'js/store.js', 'js/defaults.js', 'js/calc.js', 'js/ui.js',
  'js/print.js', 'js/sell.js', 'js/shift.js', 'js/orders.js', 'js/reports.js', 'js/purchases.js', 'js/money.js', 'js/audit.js', 'js/activity.js', 'js/golive.js', 'js/pralix-2026-12.js', 'js/sync.js', 'js/online.js', 'js/admin.js', 'js/remote.js', 'js/owner.js', 'js/kds.js', 'js/import.js', 'owner.html', 'kitchen.html', 'menu/js/config.js',
  'assets/logo-white.png', 'assets/logo-dark.png', 'assets/review-qr.svg', 'assets/icon-192.png', 'assets/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // network first so updates arrive when online; cache when offline
    // no-cache: always revalidate with the server (304 when unchanged), so a fix is never hidden by the browser's 10-min HTTP cache
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res;
    })));
  }
});
