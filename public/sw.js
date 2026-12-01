// What's in My Fridge — service worker.
// Caches the app shell (HTML/CSS/JS/icons) so the app opens fast and
// survives a flaky connection. API calls are NEVER cached — your fridge
// data always comes fresh from the server.
const CACHE = 'fridge-shell-v9'; // bump on every shell change (camera POSSIBLE_FORMATS fix Dec 1)
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/css/style.css',
  '/js/app.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never cache API traffic or non-GET requests.
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  // Same-origin shell files: cache-first, fall back to network.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request)),
    );
  }
});
