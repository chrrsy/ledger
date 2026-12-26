// Offline support: the app's files are cached on first visit, so it opens without a network.
// Each launch serves the cached copy immediately and refreshes the cache in the background.
// Updates always fetch from the server (cache: 'reload' / 'no-cache'): GitHub Pages lets browsers
// reuse files for 10 minutes, and a new version must never be filled with old files.
const CACHE = 'habit-ledger-v69';
const FILES = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './core.js',
  './text.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  // The app's symbols as Twemoji images (CC-BY 4.0), so they look the same on every device
  ...['2705', '2611', '274c', '2716', '2747', '2796', '2753', '1f4a1', '1faa6', '1fabd'].map((cp) => `./emoji/${cp}.svg`),
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (/\/(android-app\.json|ledger\.apk)$/.test(new URL(req.url).pathname)) return; // the Android app: always from the server
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const key = req.mode === 'navigate' ? './index.html' : req;
      const cached = await cache.match(key, { ignoreSearch: true });
      const refresh = fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) cache.put(key, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(refresh);
        return cached;
      }
      return (await refresh) || new Response('Offline', { status: 503 });
    })
  );
});
