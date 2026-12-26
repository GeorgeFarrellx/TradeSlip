/* Easy Invoice: opens the app straight away, with or without a signal. All its files are saved together, as one version,
   and used from the phone. A new version is fetched in the background and used the next time the app is opened.
   VERSION is worked out from the files by tools/stamp.py: run that before publishing. */
const VERSION = '824d60b97996';
const FILES = ['./', 'app.css', 'config.js', 'ui.js', 'invoice.js', 'pdf.js', 'api.js', 'store.js', 'app.js',
  'admin.html', 'admin.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
// The app is at two addresses (config.js). Each keeps its own copy, so updating one never takes the other's away.
const HERE = new URL('./', self.location).pathname, MINE = 'tradeslip-' + HERE;
const CACHE = MINE + VERSION;
// Before there were two, the copy was only named by its version.
const mine = function (k) { return k.indexOf(MINE) === 0 || (HERE !== '/easyinvoice/' && /^tradeslip-[0-9a-f]{12}$/.test(k)); };

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return mine(k) && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   // the server is never saved here
  const page = req.mode === 'navigate' && /\/(index\.html)?$/.test(url.pathname);
  event.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(page ? './' : req, { ignoreSearch: true }).then(function (hit) { return hit || fetch(req); });
  }));
});
