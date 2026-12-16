/* PropPulse service worker: cache-first app shell, network-first API. Offline API fallbacks keep their original capture times, so the UI flags them as stale. */
// The build stamps __BUILD_ID__ (vite.config.ts), so every deploy ships a byte-different sw.js:
// that is what makes the browser notice an update and lets the app show its "update ready" toast.
const VERSION = 'proppulse-v3-__BUILD_ID__';
const SHELL = ['./', './index.html', './manifest.json', './favicon.svg', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll(SHELL))
      // First install: take over straight away. An update waits until the user taps the
      // "update ready" toast (SKIP_WAITING below), so a page is never swapped mid-session.
      .then(() => (self.registration.active ? undefined : self.skipWaiting())),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Sign-in, account, owner and per-account (parlays) endpoints are never cached or intercepted.
  if (/\/api\/(me|logout|whop-|admin-|parlay)/.test(url.pathname)) return;

  // API: network-first, fall back to the last good response when offline.
  if (url.pathname.includes('/api/')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Members-only data is kept for offline use only while signed in (sign-out clears it).
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || Response.error())),
    );
    return;
  }

  // Navigations: network-first so new deploys show up, cached shell offline.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('./index.html')));
    return;
  }

  // Hashed static assets: cache-first.
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && (url.pathname.includes('/assets/') || url.pathname.includes('/icons/'))) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
