const V = 'gescom-__VERSION__', FICHIERS = __FICHIERS__; // { chemin: empreinte }
const empreinte = async r => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 16);
// Un fichier qui n'a pas changé est repris de l'ancienne version : on télécharge seulement les autres.
async function installer() {
  const neuf = await caches.open(V), anciens = await Promise.all((await caches.keys()).filter(k => k.startsWith('gescom-')).map(k => caches.open(k)));
  await Promise.all(Object.entries(FICHIERS).map(async ([f, h]) => {
    for (const c of anciens) { const r = await c.match(f); if (r && await empreinte(r) === h) return neuf.put(f, r); }
    const r = await fetch(f, { cache: 'reload' });
    if (!r.ok || await empreinte(r) !== h) throw new Error('Fichier pas encore à jour : ' + f); // le navigateur réessaiera
    return neuf.put(f, r);
  }));
}
addEventListener('install', e => e.waitUntil(installer()));
addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k.startsWith('gescom-') && k !== V).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('message', e => { if (e.data === 'maj') skipWaiting(); });
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(caches.open(V).then(c => c.match(e.request.mode === 'navigate' ? '/' : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
