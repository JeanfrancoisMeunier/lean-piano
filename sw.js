// Hors ligne : le réseau d'abord, la copie locale sinon.
const CACHE = 'lean-piano-4';
const SOUNDS = 'lean-piano-sons-1'; // gardés d'une version à l'autre
const NOTES = ['A0', ...[1, 2, 3, 4, 5, 6, 7].flatMap((o) => ['C', 'Ds', 'Fs', 'A'].map((n) => n + o)), 'C8'].map((n) => `piano/${n}.mp3`);
const FILES = ['./', 'style.css', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest',
  ...['app', 'audio', 'hear', 'judge', 'mic', 'mic-worklet', 'midi', 'piano', 'progress', 'roll', 'session', 'song', 'store'].map((n) => `js/${n}.js`)];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  // les sons se chargent à part : leur échec ne doit pas bloquer l'application
  e.waitUntil(caches.open(SOUNDS).then((c) => Promise.all(NOTES.map(async (f) => {
    if (!(await c.match(f))) await c.add(f).catch(() => {});
  }))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('lean-piano-') && k !== CACHE && k !== SOUNDS).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    if (e.request.url.endsWith('.mp3')) {
      const sounds = await caches.open(SOUNDS);
      const kept = await sounds.match(e.request);
      if (kept) return kept;
      const res = await fetch(e.request);
      if (res.ok) sounds.put(e.request, res.clone());
      return res;
    }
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
