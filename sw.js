/* Easy Invoice: opens the app straight away, with or without a signal. All its files are saved together, as one version,
   and used from the phone. A new version is fetched in the background and used the next time the app is opened.
   VERSION is worked out from the files by tools/stamp.py: run that before publishing. */
const VERSION = 'c1b34151978b';
const FILES = ['./', 'app.css', 'config.js', 'ui.js', 'invoice.js', 'pdf.js', 'api.js', 'store.js', 'app.js',
  'admin.html', 'admin.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
const CACHE = 'tradeslip-' + VERSION;

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('tradeslip-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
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
