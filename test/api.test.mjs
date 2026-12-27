// Lancer : npm test  (démarre un serveur local avec une base vide)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
const B = 'http://localhost:8799', dir = mkdtempSync(tmpdir() + '/gescom-');
let srv;
before(async () => {
  execSync(`npx wrangler d1 migrations apply DB --local --persist-to ${dir}`, { stdio: 'ignore', env: { ...process.env, CI: '1' } });
  srv = spawn('npx', ['wrangler', 'dev', '--port', '8799', '--persist-to', dir, '--var', 'CODE_INSTALLATION:code-test'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(B + '/api/etat')).ok) return; } catch {} await new Promise(r => setTimeout(r, 500)); }
  throw new Error('serveur non démarré');
});
after(() => { try { process.kill(-srv.pid); } catch {} });
const cle = c => c.repeat(64);
async function req(p, b, ck, h = {}) {
  const r = await fetch(B + '/api/' + p, { method: b ? 'POST' : 'GET', headers: { ...(b ? { 'content-type': 'application/json' } : {}), ...(ck ? { cookie: ck } : {}), ...h }, body: b && JSON.stringify(b) });
  return { s: r.status, j: await r.json(), ck: r.headers.get('set-cookie')?.split(';')[0] };
}
let P, V, vid;
const t = Date.now();
test('installation : code exigé, une seule fois', async () => {
  assert.equal((await req('etat')).j.installe, false);
  assert.equal((await req('installer', { code: 'faux', login: 'patron', nom: 'P', cle: cle('a') })).s, 403);
  const r = await req('installer', { code: 'code-test', login: 'patron', nom: 'Patron', cle: cle('a') });
  assert.equal(r.s, 200); P = r.ck;
  assert.equal((await req('installer', { code: 'code-test', login: 'autre', nom: 'X', cle: cle('b') })).s, 409);
});
test('sans session : rien', async () => {
  assert.equal((await req('sync', { depuis: 0 })).s, 401);
  assert.equal((await req('equipe')).s, 401);
  assert.equal((await req('sync', { depuis: 0 }, P, { origin: 'https://mechant.example' })).s, 403);
});
test('patron : produit, stock, dépense', async () => {
  const r = await req('sync', { depuis: 0, envoi: { 'produits/p1': { nom: 'Ventilateur', pa: 280000, pv: 350000, un: 'pièce', al: 3 }, 'fourn/f1': { nom: 'Grossiste' },
    'ops/m1': { k: 'm', t, p: 'p1', ty: 'appro', q: 10, pa: 280000, pay: 'cre', av: 0, i: 'f1' }, 'ops/d1': { k: 'd', t, cat: 'Loyer', mt: 5000 }, 'ops/x': { k: 'zz', t }, 'produits/p2': { nom: '', pv: 1 } } }, P);
  assert.equal(r.s, 200); assert.deepEqual(Object.keys(r.j.refus).sort(), ['ops/x', 'produits/p2']); assert.equal(Object.keys(r.j.objets).length, 4);
});
test('vendeur : ne reçoit aucun prix d’achat', async () => {
  assert.equal((await req('equipe', { action: 'ajouter', nom: 'Mariam', login: 'mariam', cle: cle('c') }, P)).s, 200);
  const c = await req('connexion', { login: 'Mariam', cle: cle('c') }); assert.equal(c.s, 200); V = c.ck; vid = c.j.moi.id;
  const r = await req('sync', { depuis: 0 }, V), txt = JSON.stringify(r.j);
  assert.deepEqual(Object.keys(r.j.objets).sort(), ['ops/m1', 'produits/p1']);
  assert.ok(!txt.includes('280000') && !txt.includes('"pa"') && !txt.includes('f1'));
});
test('vendeur : vend, mais ne peut rien faire d’autre', async () => {
  const r = await req('sync', { depuis: 0, envoi: { 'clients/k1': { nom: 'Client', pl: 9e9, arch: true },
    'ops/v1': { k: 'v', t, n: 'R1', m: 'cre', i: 'k1', c: 'Client', av: 100000, am: 'mm', l: [{ p: 'p1', nm: 'Ventilateur', q: 2, pv: 350000, pa: 1 }], u: 1, un: 'Patron' },
    'produits/p1': { nom: 'Pirate', pv: 1 }, 'ops/d2': { k: 'd', t, cat: 'x', mt: 5 }, 'ops/a1': { k: 'a', t, ref: 'v1' }, 'ops/r1': { k: 'r', t, w: 'k', i: 'k1', mt: 50000 }, 'ops/r2': { k: 'r', t, w: 'k', i: 'k1', mt: -5 } } }, V);
  assert.deepEqual(Object.keys(r.j.refus).sort(), ['ops/a1', 'ops/d2', 'ops/r2', 'produits/p1']);
  assert.equal((await req('equipe', undefined, V)).s, 403);
  const p = (await req('sync', { depuis: 0 }, P)).j.objets;
  assert.equal(p['ops/v1'].l[0].pa, 280000); assert.equal(p['ops/v1'].un, 'Mariam'); assert.equal(p['ops/v1'].u, vid);
  assert.equal(p['clients/k1'].pl, 0); assert.ok(!p['clients/k1'].arch); assert.equal(p['produits/p1'].nom, 'Ventilateur');
});
test('une opération enregistrée ne change plus ; renvoi sans doublon', async () => {
  await req('sync', { depuis: 0, envoi: { 'ops/d1': { k: 'd', t, cat: 'Loyer', mt: 1 } } }, P);
  assert.equal((await req('sync', { depuis: 0 }, P)).j.objets['ops/d1'].mt, 5000);
});
test('grande quantité : pages successives complètes', async () => {
  for (let k = 0; k < 8; k++) assert.equal((await req('sync', { depuis: 1e9, envoi: Object.fromEntries([...Array(150)].map((_, i) => [`ops/g${k}_${i}`, { k: 'd', t, cat: 'x', mt: 1 }])) }, P)).s, 200);
  let n = 0, tot = 0, r; do { r = (await req('sync', { depuis: n }, P)).j; n = r.n; tot += Object.keys(r.objets).length; } while (r.encore);
  assert.equal(tot, 1200 + 7);
  assert.deepEqual((await req('sync', { depuis: n }, P)).j.objets, {});
});
test('compte bloqué, puis essais limités', async () => {
  await req('equipe', { action: 'actif', id: vid, actif: false }, P);
  assert.equal((await req('sync', { depuis: 0 }, V)).s, 401);
  assert.equal((await req('connexion', { login: 'mariam', cle: cle('c') })).s, 403);
  for (let i = 0; i < 8; i++) await req('connexion', { login: 'patron', cle: cle('f') });
  assert.equal((await req('connexion', { login: 'patron', cle: cle('a') })).s, 429);
});
