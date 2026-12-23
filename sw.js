/* Parle service worker.
   GitHub Pages serves the shell with max-age=600 and a browser will happily
   keep running the old copy behind it. This worker skips the HTTP cache for
   the shell, claims new clients immediately, and tells the page when the
   build changed so the page can reload once. */

const VERSION = 'parle-v1.0.3';
const SHELL = ['./', './index.html', './styles.css?v=4', './app.js?v=4', './manifest.webmanifest', './icon-192.png'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(VERSION).then((cache) =>
      Promise.all(SHELL.map((url) =>
        fetch(new Request(url, { cache: 'no-store' })).then((res) => {
          if (res && res.ok) return cache.put(url, res.clone());
          return null;
        }).catch(() => null)
      ))
    ).catch(() => null)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key)));
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((client) => client.postMessage({ type: 'parle:activated', version: VERSION }));
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'parle:version') {
    event.source && event.source.postMessage({ type: 'parle:version', version: VERSION });
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isShell = request.mode === 'navigate' ||
    /\.(html|css|js|webmanifest)$/.test(url.pathname) ||
    url.pathname.endsWith('/');

  if (isShell) {
    /* Network first, straight past the HTTP cache, so a new build is visible
       on the first reload after it is published. */
    event.respondWith((async () => {
      try {
        const fresh = await fetch(new Request(request.url, { cache: 'no-store' }));
        if (fresh && fresh.ok) {
          const cache = await caches.open(VERSION);
          cache.put(request, fresh.clone());
          return fresh;
        }
      } catch { /* offline: fall through to the cache */ }
      const cached = await caches.match(request);
      if (cached) return cached;
      const fallback = await caches.match('./index.html');
      return fallback || new Response('', { status: 504 });
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const fresh = await fetch(request);
      if (fresh && fresh.ok) {
        const cache = await caches.open(VERSION);
        cache.put(request, fresh.clone());
      }
      return fresh;
    } catch {
      return new Response('', { status: 504 });
    }
  })());
});
