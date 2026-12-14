// Offline support: cache everything the game has loaded, serve from cache first, refresh the rest in the background.
const CACHE = 'doodle-monsoon-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// the page hands over what it loaded before the worker took over; each file on its own (one failure must not drop
// the rest), then the page is told what is really cached, so 'Runs offline' is never shown when it isn't true
self.addEventListener('message', (e) => {
  if (!e.data?.cache) return;
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    const got = await Promise.all(e.data.cache.map((u) => c.match(u).then((hit) => hit || c.add(u)).then(() => new URL(u, location.href).href, () => null)));
    e.ports[0]?.postMessage({ cached: got.filter(Boolean) });
  }));
});
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // keep the worker alive until the copy is stored (a 15 MB engine takes a while)
  const save = (res) => {
    if (res.ok) e.waitUntil(caches.open(CACHE).then((c) => c.put(req, res.clone())).catch(() => {}));
    return res;
  };
  // build files carry a hash in their name and never change: a cached copy needs no network at all
  // (refreshing them every visit re-downloaded the 15 MB AI engine each time, costly on mobile data). The model,
  // sounds and fonts too: refreshing them cost 3 MB a visit. shortcut: a changed model or sound needs a new file name
  // (e.g. sketch-v2.onnx) to reach players who already have the old one cached.
  if (/\/(assets|models|sounds|fonts)\//.test(url.pathname)) return e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(save)));
  // pages: network first so a new deploy shows up; anything else: cache first, refreshed in the background
  const fresh = fetch(req).then(save);
  fresh.catch(() => {}); // offline: the cached copy answers, no error needed
  e.respondWith(req.mode === 'navigate' ? fresh.catch(() => caches.match(req, { ignoreSearch: true })) : caches.match(req).then((hit) => hit || fresh)); // a page link with ?anything still opens offline
});
