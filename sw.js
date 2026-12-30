/* Offline-capable app shell + CS Training Manual v1.0 & Phone OT Reference Cards cache.
   Cache-first for static shell assets (Kalyx pattern); API requests stay on the network. */
const CACHE = 'maieutix-v1.1.1';
const CACHE_PREFIX = 'maieutix-';
const SHELL = [
  './', 'index.html', 'css/app.css', 'css/manual.css',
  'js/config.js', 'js/client.js', 'js/app.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'content/cards.json', 'content/selfcheck.json', 'content/study.json',
  'assets/bonney/fig_15_1.png', 'assets/bonney/fig_15_3.png', 'assets/bonney/fig_15_4.png',
  'assets/bonney/fig_15_5.png', 'assets/bonney/fig_15_6.png', 'assets/bonney/fig_3_14.png',
  'assets/bonney/fig_3_15.png', 'assets/bonney/fig_3_7.png', 'assets/bonney/fig_3_8.png',
  'assets/bonney/fig_3_9.png', 'assets/bonney/fig_4_10.png', 'assets/bonney/fig_4_8.png',
  'assets/qr/bl.png', 'assets/qr/s2.png', 'assets/qr/v1.png', 'assets/qr/v2.png',
  'assets/qr/v3.png', 'assets/qr/v4.png', 'assets/qr/v5.png', 'assets/qr/v6.png',
];
function shellUrl(s) { return new URL(s, self.registration.scope).href; }
let claimWhenActive = false;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      c.addAll(SHELL.map((s) => (typeof Request === 'function' ? new Request(shellUrl(s), { cache: 'reload' }) : shellUrl(s))))
    )
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') {
    claimWhenActive = true;
    self.skipWaiting();
  }
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => (claimWhenActive ? self.clients.claim() : undefined))
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url); url.search = ''; url.hash = '';
  if (!SHELL.some((s) => shellUrl(s) === url.href)) return;
  e.respondWith(
    caches.match(url.href).then((hit) => {
      if (hit) return hit;
      return fetch(e.request).then((r) => {
        if (r && r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(url.href, copy)); }
        return r;
      }).catch(() => caches.match(shellUrl('index.html')));
    })
  );
});
