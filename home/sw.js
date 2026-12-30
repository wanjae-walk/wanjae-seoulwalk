'use strict';
// Homepage only. Network first means updated route data is fetched without reinstalling.
// Never cache maps, external sites, location data or search-result destinations.
const PREFIX = 'wanjae-seoulwalk-home-';
const CACHE = PREFIX + 'v1';
const BASE = new URL(self.registration.scope);
const url = name => new URL(name, BASE).href;
const HOME = url('./');
const INDEX = url('index.html');
const FILES = [HOME, url('search-data.js'), url('manifest.webmanifest'),
  url('icon-192.png'), url('icon-512.png'), url('icon-maskable-512.png'),
  url('apple-touch-icon.png')];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map(href => new Request(href, {cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const target = new URL(req.url);
  if (target.origin !== BASE.origin) return;
  const isHome = target.pathname === BASE.pathname ||
    target.pathname === new URL(INDEX).pathname;
  const canonical = isHome ? HOME : target.href;
  if (!FILES.includes(canonical)) return;
  // Don't use an old HTTP cache when online. Save only successful, nonredirected same-origin responses.
  event.respondWith((async () => {
    try {
      const response = await fetch(req, {cache:'no-cache'});
      if (response.ok && !response.redirected && response.type === 'basic') {
        try {
          const cache = await caches.open(CACHE);
          await cache.put(canonical, response.clone());
        } catch (_) { /* online response remains usable if storage is unavailable */ }
      }
      return response;
    } catch (error) {
      const stored = await caches.match(canonical, {cacheName:CACHE});
      if (stored) return stored;
      throw error;
    }
  })());
});
