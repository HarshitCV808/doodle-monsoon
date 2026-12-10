// Offline support: cache everything the game has loaded, serve from cache first, refresh the page shell in the background.
const CACHE = 'doodle-monsoon-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => {
  if (e.data?.cache) e.waitUntil(caches.open(CACHE).then((c) => c.addAll(e.data.cache).catch(() => {})));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const fresh = fetch(req).then((res) => {
    if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
    return res;
  });
  // pages: network first so a new deploy shows up; everything else (hashed assets, model, wasm): cache first
  e.respondWith(req.mode === 'navigate' ? fresh.catch(() => caches.match(req)) : caches.match(req).then((hit) => hit || fresh));
});
