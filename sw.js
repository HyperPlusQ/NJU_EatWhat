/* 极简离线缓存：缓存 App Shell，不缓存图瓦第三方瓦片 */
const C = 'eatwhat-v3';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(C).then((c) => c.addAll(['./', './index.html', './styles.css', './app.js', './sync.js', './data/foods.json', './data/sync-config.json', './manifest.webmanifest'])).then(() => self.skipWaiting()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  e.respondWith(caches.match(e.request).then((h) => h || fetch(e.request).then((r) => {
    const cp = r.clone(); caches.open(C).then((c) => c.put(e.request, cp)); return r;
  }).catch(() => caches.match('./index.html'))));
});
