/* App-shell cache only. Requests outside the shell are left to the network untouched. */
const CACHE = 'maieutix-v0.1.20';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/config.js', 'js/client.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
function shellUrl(s) { return new URL(s, self.registration.scope).href; }
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map(shellUrl))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url); url.search = ''; url.hash = '';
  if (!SHELL.some((s) => shellUrl(s) === url.href)) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(url.href, copy)); }
    return r;
  }).catch(() => caches.match(url.href).then((hit) => hit || caches.match(shellUrl('index.html')))));
});
