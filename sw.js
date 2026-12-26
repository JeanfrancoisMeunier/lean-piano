// Hors ligne : le réseau d'abord, la copie locale sinon.
const CACHE = 'lean-piano-3';
const FILES = ['./', 'style.css', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest',
  ...['app', 'audio', 'hear', 'judge', 'mic', 'mic-worklet', 'midi', 'piano', 'progress', 'roll', 'session', 'song', 'store'].map((n) => `js/${n}.js`)];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('lean-piano-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) ?? Response.error();
    }
  })());
});
