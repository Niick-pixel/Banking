/* Northstar Economy service worker: makes the installed app open, and every page work, offline.
   - On install it stores the whole app: every built file of this version (the build writes the list below),
     not just the pages you happened to open, so a page you've never visited still opens without a connection.
   - Built assets (hashed file names) are cache-first: they never change.
   - Pages are network-first, falling back to the cached app shell offline.
   - Each version has its own cache; older ones are removed once this one is active.
   Your financial data is never sent anywhere; it lives in IndexedDB on the device. */
const CACHE = 'aufwind-__VERSION__';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
const BUILT = [/*__PRECACHE__*/];

self.addEventListener('install', (e) => {
  // One missing file must not stop the rest from being stored.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all([...SHELL, ...BUILT].map((u) => c.add(u).catch(() => undefined)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy)); return res; }).catch(() => caches.match('./index.html', { ignoreVary: true })));
    return;
  }
  if (new URL(req.url).pathname.includes('/assets/')) {
    // ignoreVary: module scripts are requested with an Origin header and servers may answer "Vary: Origin";
    // the stored copy is the same file either way.
    e.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; })));
  }
});
