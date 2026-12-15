// Offline support. Bump VERSION on every deploy so phones pick up the new files.
const VERSION = 'p5-1-20261215';
const SHELL_CACHE = `anime-tracker-${VERSION}`;
const COVER_CACHE = 'anime-tracker-covers'; // kept across versions
const COVER_HOST = 's4.anilist.co';
const MAX_COVERS = 4000;
const SHELL = [
  './', 'index.html', 'css/app.css', 'js/app.js', 'js/store.js', 'manifest.webmanifest', 'data/catalog.json',
  'icons/app-180.png', 'icons/app-192.png', 'icons/app-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('anime-tracker-') && k !== SHELL_CACHE && k !== COVER_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

let putsSinceTrim = 0;
async function trimCovers() {
  const cache = await caches.open(COVER_CACHE);
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_COVERS))) await cache.delete(k);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Cover images: cache first (they never change), so covers you've seen work offline.
  if (url.hostname === COVER_HOST) {
    e.respondWith(caches.open(COVER_CACHE).then(async cache => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === 'cors') {
        cache.put(req, res.clone());
        if (++putsSinceTrim >= 100) { putsSinceTrim = 0; trimCovers(); }
      }
      return res;
    }));
    return;
  }

  // App files and catalog: network first (so updates show up), cache when offline.
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))),
  );
});
