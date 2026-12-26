// Hors ligne : chaque version est copiée d'un bloc puis servie telle quelle, pour ne jamais mélanger deux versions.
// Sur l'ordinateur (localhost), le réseau passe d'abord : les fichiers y sont toujours à jour.
const CACHE = 'lean-piano-6';
const SOUNDS = 'lean-piano-sons-1'; // gardés d'une version à l'autre
const NOTES = ['A0', ...[1, 2, 3, 4, 5, 6, 7].flatMap((o) => ['C', 'Ds', 'Fs', 'A'].map((n) => n + o)), 'C8'].map((n) => `piano/${n}.mp3`);
const FILES = ['./', 'style.css', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest',
  ...['app', 'audio', 'backup', 'catalogue', 'dom', 'errormap', 'feedback', 'fingering', 'hear', 'history', 'judge', 'mic', 'mic-worklet', 'midi', 'piano', 'pieces', 'progress', 'progressview', 'roll', 'sections', 'session', 'song', 'store'].map((n) => `js/${n}.js`),
  ...['arabesque-burgmuller', 'clair-de-lune', 'entertainer', 'etude-czerny', 'gymnopedie-1', 'lettre-a-elise', 'menuet-sol', 'prelude-bach-do', 'prelude-chopin-4', 'prelude-chopin-7'].map((n) => `catalogue/${n}.json`)];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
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
    const kept = () => cache.match(e.request, { ignoreSearch: true });
    if (['localhost', '127.0.0.1'].includes(location.hostname)) {
      return fetch(e.request).catch(async () => (await kept()) ?? Response.error());
    }
    return (await kept()) ?? fetch(e.request);
  })());
});
