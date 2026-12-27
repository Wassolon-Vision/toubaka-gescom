const V = 'gescom-__VERSION__', FICHIERS = __FICHIERS__;
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' }))))));
addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k.startsWith('gescom-') && k !== V).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('message', e => { if (e.data === 'maj') skipWaiting(); });
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(caches.open(V).then(c => c.match(e.request.mode === 'navigate' ? '/' : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
