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
  const r = await req('installer', { code: 'code-test', login: 'patron', nom: 'LEADER-TBK Group', cle: cle('a') });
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
    'ops/v1': { k: 'v', t, n: 'R1', m: 'cre', i: 'k1', c: 'Client', av: 100000, am: 'mm', l: [{ p: 'p1', nm: 'Ventilateur', q: 2, pv: 350000, pa: 1 }], u: 1, un: 'LEADER-TBK Group' },
    'produits/p1': { nom: 'Pirate', pv: 1 }, 'ops/d2': { k: 'd', t, cat: 'x', mt: 5, em: 'e1', mo: '2026-12' }, 'ops/a1': { k: 'a', t, ref: 'v1' }, 'ops/r1': { k: 'r', t, w: 'k', i: 'k1', mt: 50000 }, 'ops/r2': { k: 'r', t, w: 'k', i: 'k1', mt: -5 } } }, V);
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
test('avances, reliquats et affiliation : droits et contrôles', async () => {
  const a = { k: 'e', t, w: 'k', i: 'k1', ty: 'av', mt: 50000, cp: 'esp' };
  assert.deepEqual((await req('sync', { depuis: 1e9, envoi: { 'reglages/boutique': { nom: 'B', taux: 5 }, 'clients/k2': { nom: 'Parrain' }, 'clients/k1': { nom: 'Client', par: 'k2' }, 'ops/e0': { ...a, w: 'f', i: 'f1' }, 'ops/dc': { k: 'd', t, cat: 'Commission', mt: 10, i: 'k2' } } }, P)).j.refus, {});
  const r = await req('sync', { depuis: 0, envoi: { 'ops/e1': a, 'ops/e2': { ...a, mt: -20000, us: true }, 'ops/e3': { ...a, mt: -5 }, 'ops/e4': { ...a, w: 'f' }, 'ops/e5': { ...a, cp: 'hors' }, 'ops/e6': { ...a, ty: 'zz' }, 'ops/e7': { ...a, us: true },
    'clients/k1': { nom: 'Client', par: 'k9' }, 'ops/v7': { k: 'v', t, n: 'R7', m: 'esp', i: 'k1', c: 'Client', af: 'k2', tx: 5, l: [{ p: 'p1', nm: 'V', q: 1, pv: 100 }] }, 'ops/v8': { k: 'v', t, m: 'esp', i: 'k1', af: 'k1', tx: 5, l: [{ p: 'p1', q: 1, pv: 100 }] } } }, V);
  assert.deepEqual(Object.keys(r.j.refus).sort(), ['ops/e3', 'ops/e4', 'ops/e5', 'ops/e6', 'ops/e7', 'ops/v8']);
  assert.ok(!r.j.objets['ops/e0'] && !r.j.objets['ops/dc']);
  let o = {}, n = 0, x; do { x = (await req('sync', { depuis: n }, P)).j; n = x.n; Object.assign(o, x.objets); } while (x.encore);
  assert.equal(o['clients/k1'].par, 'k2'); assert.equal(o['ops/v7'].af, 'k2'); assert.equal(o['ops/e2'].us, true); assert.equal(o['ops/dc'].i, 'k2');
  assert.ok((await req('sync', { depuis: 1e9, envoi: { 'reglages/boutique': { nom: 'B', taux: 150 } } }, P)).j.refus['reglages/boutique']);
});
test('droits des vendeurs appliqués par le serveur', async () => {
  const rg = { nom: 'B', taux: 5, pl: 700, cats: ['Loyer', 'Loyer', ' '], non: ['cre', 'prix', 'enc', 'av', 'zz'], cache: ['mm', 'zz'] };
  await req('sync', { depuis: 1e9, envoi: { 'reglages/boutique': rg } }, P);
  const L = pv => [{ p: 'p1', nm: 'V', q: 1, pv }];
  const r = await req('sync', { depuis: 0, envoi: { 'ops/w1': { k: 'v', t, m: 'esp', l: L(350000) }, 'ops/w2': { k: 'v', t, m: 'esp', l: L(1000) }, 'ops/w3': { k: 'v', t, m: 'cre', i: 'k1', l: L(350000) },
    'ops/w4': { k: 'r', t, w: 'k', i: 'k1', mt: 5 }, 'ops/w5': { k: 'e', t, w: 'k', i: 'k1', ty: 'av', mt: 5 }, 'ops/w6': { k: 'e', t, w: 'k', i: 'k1', ty: 'av', mt: -5, us: true }, 'clients/k5': { nom: 'Neuf' } } }, V);
  assert.deepEqual(Object.keys(r.j.refus).sort(), ['ops/w4', 'ops/w5']);
  let o = {}, n = 0, x; do { x = (await req('sync', { depuis: n }, P)).j; n = x.n; Object.assign(o, x.objets); } while (x.encore);
  assert.deepEqual([o['ops/w1'].hd, o['ops/w2'].hd, o['ops/w3'].hd], [undefined, ['prix'], ['cre']]); assert.equal(o['clients/k5'].pl, 700);
  assert.deepEqual([o['reglages/boutique'].cats, o['reglages/boutique'].non, o['reglages/boutique'].cache], [['Loyer'], ['cre', 'prix', 'enc', 'av'], ['mm']]);
});
test('équipe : nom et rôle ; appareils ; remise à zéro', async () => {
  assert.equal((await req('equipe', { action: 'modifier', id: vid, nom: 'Mariam D.', role: 'vendeur' }, P)).j.equipe.find(u => u.id === vid).nom, 'Mariam D.');
  assert.equal((await req('equipe', { action: 'modifier', id: 1, nom: 'x', role: 'vendeur' }, P)).s, 400);
  const P2 = (await req('connexion', { login: 'patron', cle: cle('a') })).ck;
  assert.equal((await req('appareils', undefined, P)).j.autres, 1); assert.equal((await req('appareils', {}, P)).j.autres, 0);
  assert.equal((await req('sync', { depuis: 0 }, P2)).s, 401);
  assert.equal((await req('raz', { quoi: 'tout', cle: cle('c') }, V)).s, 403);
  assert.equal((await req('raz', { quoi: 'tout', cle: cle('f') }, P)).s, 403);
  const { raz } = (await req('raz', { quoi: 'ops', cle: cle('a') }, P)).j; assert.ok(raz > 0);
  assert.equal((await req('sync', { depuis: 0 }, V)).s, 409);
  const s = await req('sync', { depuis: 5, raz: 0, envoi: { 'ops/fantome': { k: 'd', t, cat: 'x', mt: 1 } } }, P); assert.equal(s.j.vider, raz);
  let o = (await req('sync', { depuis: 0, raz }, P)).j.objets;
  assert.ok(o['produits/p1'] && o['reglages/boutique'] && !Object.keys(o).some(k => k.startsWith('ops/') || k.startsWith('systeme')));
  const r2 = (await req('raz', { quoi: 'tout', cle: cle('a') }, P)).j.raz;
  assert.deepEqual(Object.keys((await req('sync', { depuis: 0, raz: r2 }, P)).j.objets), ['reglages/boutique']);
  assert.equal((await req('equipe', undefined, P)).j.equipe.length, 2);
});
test('compte bloqué, puis essais limités', async () => {
  await req('equipe', { action: 'actif', id: vid, actif: false }, P);
  assert.equal((await req('sync', { depuis: 0 }, V)).s, 401);
  assert.equal((await req('connexion', { login: 'mariam', cle: cle('c') })).s, 403);
  for (let i = 0; i < 8; i++) await req('connexion', { login: 'patron', cle: cle('f') });
  assert.equal((await req('connexion', { login: 'patron', cle: cle('a') })).s, 429);
});
test('code de secours : une fois, réservé au LEADER-TBK Group, déconnecte tout', async () => {
  const A = P; assert.equal((await req('sync', { depuis: 0, raz: 0 }, A)).j.moi.sec, false);
  const s0 = await req('equipe', { action: 'ajouter', nom: 'Awa', login: 'awa', cle: cle('1') }, A); assert.equal(s0.s, 200);
  const W = (await req('connexion', { login: 'awa', cle: cle('1') })); assert.equal(W.j.moi.sec, undefined);
  assert.equal((await req('secours', { cle: cle('a') })).s, 401);
  assert.equal((await req('secours', { cle: cle('1') }, W.ck)).s, 403);
  assert.equal((await req('secours', { cle: cle('f') }, A)).s, 403);
  const vieux = (await req('secours', { cle: cle('a') }, A)).j.code, { code } = (await req('secours', { cle: cle('a') }, A)).j;
  assert.match(code, /^([A-HJKMNP-Z2-9]{4}-){3}[A-HJKMNP-Z2-9]{4}$/);
  const rec = (login, c, k = '2') => req('recuperer', { login, code: c, cle: cle(k) });
  for (const [l, c] of [['patron', vieux], ['patron', ''], ['awa', code], ['inconnu', code]]) assert.equal((await rec(l, c)).s, 403);
  assert.equal((await req('recuperer', { login: 'patron', code, cle: 'court' })).s, 400); // le code reste valable
  const deux = await Promise.all([rec('LEADER-TBK Group', ' ' + code.toLowerCase().replaceAll('-', ' ')), rec('patron', code)]);
  assert.deepEqual(deux.map(x => x.s).sort(), [200, 403]);
  const ok = deux.find(x => x.s === 200); assert.equal(ok.j.moi.sec, true); assert.notEqual(ok.j.code, code);
  assert.equal((await req('equipe', null, A)).s, 401); assert.equal((await req('equipe', null, ok.ck)).s, 200);
  assert.equal((await req('connexion', { login: 'patron', cle: cle('a') })).s, 403);
  assert.equal((await req('connexion', { login: 'patron', cle: cle('2') })).s, 200);
  // un autre patron reprend le compte en main : le code disparaît
  const id = s0.j.equipe.find(x => x.login === 'awa').id;
  await req('equipe', { action: 'modifier', id, nom: 'Awa', role: 'patron' }, ok.ck);
  const w = (await req('secours', { cle: cle('1') }, W.ck)).j.code; assert.ok(w);
  await req('equipe', { action: 'motdepasse', id, cle: cle('3') }, ok.ck);
  assert.equal((await rec('awa', w)).s, 403);
  for (let i = 0; i < 8; i++) await rec('zed', 'x'); assert.equal((await rec('zed', 'x')).s, 429);
});
test('employés, salaires et codes-barres : réservés au LEADER-TBK Group, sauf le code', async () => {
  const c = await req('connexion', { login: 'patron', cle: cle('2') }), raz = 0;
  const vid2 = (await req('sync', { v: 2, depuis: 0, raz }, c.ck)).j, z = vid2.vider ?? raz;
  const envoi = { 'emp/e1': { nom: 'Mamadou', hs: { '2026-12': 900000 } }, 'emp/e2': { nom: 'X', hs: {} }, 'emp/e3': { nom: 'X', hs: { '2026-13': 5 } }, 'produits/cb1': { nom: 'Radio', pa: 777, pv: 900, cb: ' 6001234567892 ' },
    'ops/s1': { k: 's', t, em: 'e1', mo: '2026-12', mt: -5000, note: 'Absence' }, 'ops/s2': { k: 'd', t, cat: 'Salaire', mt: 100000, em: 'e1', mo: '2026-12', sp: 'av' }, 'ops/s3': { k: 's', t, em: 'e1', mo: 'zz', mt: 5 }, 'ops/s4': { k: 's', t, em: 'e1', mo: '2026-12', mt: 0 } };
  const r = await req('sync', { v: 2, depuis: 0, raz: z, envoi }, c.ck);
  assert.deepEqual(Object.keys(r.j.refus).sort(), ['emp/e2', 'emp/e3', 'ops/s3', 'ops/s4']);
  assert.deepEqual(r.j.objets['emp/e1'], { nom: 'Mamadou', tel: '', poste: '', hs: { '2026-12': 900000 } });
  assert.equal(r.j.objets['ops/s2'].em, 'e1'); assert.equal(r.j.objets['produits/cb1'].cb, '6001234567892');
  assert.ok(!(await req('sync', { depuis: 0, raz: z }, c.ck)).j.objets['emp/e1'], 'ancienne version : pas d’employés');
  await req('equipe', { action: 'ajouter', nom: 'Sira', login: 'sira', cle: cle('5') }, c.ck);
  const S = (await req('connexion', { login: 'sira', cle: cle('5') })).ck, v = await req('sync', { v: 2, depuis: 0, raz: z, envoi: { 'emp/e9': { nom: 'Y', hs: { '2026-12': 1 } }, 'ops/s9': { k: 's', t, em: 'e1', mo: '2026-12', mt: 5 } } }, S);
  assert.equal(Object.keys(v.j.refus).length, 2); assert.equal(v.j.objets['produits/cb1'].cb, '6001234567892');
  assert.ok(!/Mamadou|900000|100000|777|Absence/.test(JSON.stringify(v.j.objets)));
});
test('appareils : liste, déconnexion d’un seul', async () => {
  const con = ua => req('connexion', { login: 'sira', cle: cle('5') }, null, { 'user-agent': ua });
  const A = await con('Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile Safari/537.36'), B2 = await con('Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36 Edg/140');
  const l = (await req('appareils', null, B2.ck)).j, tel = l.liste.find(x => x.app === 'Chrome sur Android');
  assert.equal(l.liste[0].ici, true); assert.equal(l.liste[0].app, 'Edge sur Windows'); assert.ok(tel && tel.vu && !tel.ici && !('jeton' in tel));
  const autre = (await req('connexion', { login: 'patron', cle: cle('2') })).ck;
  await req('appareils', { id: tel.id }, autre); assert.equal((await req('appareils', null, A.ck)).s, 200, 'un autre compte ne peut rien fermer');
  await req('appareils', { id: tel.id }, B2.ck); assert.equal((await req('appareils', null, A.ck)).s, 401);
  await req('appareils', { id: l.liste[0].id }, B2.ck); assert.equal((await req('appareils', null, B2.ck)).s, 200);
  assert.equal((await req('appareils', {}, B2.ck)).j.autres, 0);
});
test('attaque depuis plusieurs connexions : compte fermé, sauf aux appareils connus', async () => {
  const c = async (login, k, ip, ck) => { const r = await fetch(B + '/api/connexion', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify({ login, cle: cle(k) }) }); return { s: r.status, c: r.headers.getSetCookie().find(x => x.startsWith('gescom_c='))?.split(';')[0] }; };
  const connu = (await c('sira', '5', '203.0.113.200')).c; assert.ok(connu);
  for (let i = 0; i < 40; i++) assert.equal((await c('sira', 'f', '198.51.100.' + i)).s, 403);
  assert.equal((await c('sira', '5', '203.0.113.9')).s, 429, 'appareil inconnu bloqué');
  assert.equal((await c('sira', '5', '203.0.113.9', connu)).s, 200, 'appareil connu accepté');
  for (let i = 0; i < 8; i++) await c('ipv6', 'f', '2001:db8:1:2::' + i); assert.equal((await c('ipv6', 'f', '2001:db8:1:2:9::1')).s, 429, 'même réseau IPv6');
});
test('développeur : accès complet, sans pouvoir sur le LEADER-TBK Group livré', async () => {
  const con = (login, k) => req('connexion', { login, cle: cle(k) }), A = (await con('patron', '2')).ck;
  await req('equipe', { action: 'ajouter', nom: 'Dev', login: 'devel', role: 'dev', cle: cle('7') }, A);
  const l = (await req('equipe', { action: 'ajouter', nom: 'Client', login: 'client', role: 'patron', cle: cle('8') }, A)).j.equipe, id = x => l.find(u => u.login === x).id;
  assert.equal(l.find(u => u.login === 'devel').dev, 1); assert.equal(l.find(u => u.login === 'client').venu, 0); assert.ok(!JSON.stringify(l).includes('hash'));
  const d = await con('devel', '7'), D = d.ck; assert.equal(d.j.moi.dev, true); assert.equal(d.j.moi.role, 'patron');
  assert.equal((await req('equipe', { action: 'modifier', id: id('client'), nom: 'Client 2', role: 'patron' }, D)).s, 403, 'un LEADER-TBK Group utilise déjà l’application');
  assert.equal((await req('equipe', { action: 'ajouter', nom: 'Z', login: 'zorro', role: 'patron', cle: cle('7') }, D)).s, 403);
  const c = await con('client', '8'), C = c.ck; assert.ok(!('dev' in c.j.moi));
  for (const b of [{ action: 'actif', actif: false }, { action: 'modifier', nom: 'X', role: 'vendeur' }, { action: 'motdepasse', cle: cle('7') }]) assert.equal((await req('equipe', { ...b, id: id('client') }, D)).s, 403);
  assert.equal((await req('raz', { quoi: 'tout', cle: cle('7') }, D)).s, 403); assert.equal((await req('equipe', null, C)).s, 200);
  assert.equal((await req('equipe', { action: 'actif', id: id('devel'), actif: false }, C)).s, 200); assert.equal((await req('equipe', null, D)).s, 401, 'le LEADER-TBK Group retire l’accès');
});
test('prix en gros : vu par le vendeur, prix d’achat caché, seuil contrôlé', async () => {
  const A = (await req('connexion', { login: 'client', cle: cle('8') })).ck;
  await req('equipe', { action: 'ajouter', nom: 'Kadi', login: 'kadi', role: 'vendeur', cle: cle('9') }, A);
  const cv = await req('connexion', { login: 'kadi', cle: cle('9') }); assert.equal(cv.s, 200, JSON.stringify([cv.j, (await req('equipe', null, A)).j]));
  const V = cv.ck, raz = (await req('sync', { v: 2, depuis: 0, raz: 0 }, A)).j.vider ?? 0;
  const pr = { nom: 'Riz', pa: 400, pv: 600, un: 'sac', al: 1, pg: 500, qg: 10 };
  const r = await req('sync', { v: 2, depuis: 0, raz, envoi: { 'produits/g1': pr, 'produits/g2': { ...pr, nom: 'X', pg: 700 }, 'produits/g3': { ...pr, nom: 'Y', pg: 0 }, 'reglages/boutique': { nom: 'B', non: ['prix'] } } }, A);
  assert.deepEqual(Object.keys(r.j.refus), ['produits/g2']);
  const v = (q, pv, gr) => ({ k: 'v', t, n: 'g', m: 'esp', l: [{ p: 'g1', nm: 'Riz', q, pv, gr }] });
  const rv = await req('sync', { v: 2, depuis: 0, raz, envoi: { 'ops/g10': v(10, 500, true), 'ops/g9': v(9, 500, true), 'ops/gd': v(9, 600) } }, V); assert.equal(rv.s, 200, JSON.stringify(rv.j)); const s = rv.j.objets;
  assert.deepEqual([s['produits/g1'].pg, s['produits/g1'].qg, s['produits/g3'].pg], [500, 10, undefined]); assert.ok(!('pa' in s['produits/g1']) && !JSON.stringify(s).includes('"pa"'));
  const o = (await req('sync', { v: 2, depuis: 0, raz }, A)).j.objets; assert.deepEqual([o['ops/g10'].hd, o['ops/g9'].hd, o['ops/gd'].hd], [undefined, ['prix'], undefined]); assert.equal(o['ops/g10'].l[0].gr, true); assert.equal(o['ops/g10'].l[0].pa, 400);
});
test('développeur : aucun prix d’achat reçu, ni effacé', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8');
  await req('equipe', { action: 'ajouter', nom: 'Dev2', login: 'devel2', role: 'dev', cle: cle('7') }, A);
  const D = await con('devel2', '7'), raz = (await req('sync', { v: 2, depuis: 0, raz: 0 }, A)).j.vider ?? 0, S = (ck, envoi) => req('sync', { v: 2, depuis: 0, raz, envoi }, ck).then(r => r.j);
  await S(A, { 'fourn/fz': { nom: 'Grossiste' }, 'produits/z1': { nom: 'Lampe', pa: 7311, pv: 9000 }, 'ops/za': { k: 'm', t, p: 'z1', ty: 'appro', q: 5, pa: 7311, pay: 'cre', av: 0, i: 'fz' }, 'ops/zd': { k: 'd', t, cat: 'Loyer', mt: 4242 } });
  let r = await S(D); assert.equal(r.moi.lim, true); assert.ok(!/7311|4242|"pa"|Grossiste/.test(JSON.stringify(r.objets))); assert.equal(r.objets['produits/z1'].pv, 9000);
  r = await S(D, { 'produits/z1': { nom: 'Lampe LED', pa: 1, pv: 9500 }, 'produits/z2': { nom: 'Neuf', pa: 5, pv: 10 }, 'ops/zi': { k: 'm', t, p: 'z2', ty: 'init', q: 3 }, 'ops/zp': { k: 'm', t, p: 'z1', ty: 'perte', q: -1, pa: 1 },
    'ops/zv': { k: 'v', t, n: 'x', m: 'esp', l: [{ p: 'z1', nm: 'L', q: 1, pv: 9500, pa: 0 }] }, 'ops/zx': { k: 'a', t, ref: 'zv' }, 'ops/zb': { k: 'a', t, ref: 'za' }, 'ops/zc': { k: 'a', t, ref: 'zd' }, 'ops/zq': { k: 'm', t, p: 'z1', ty: 'appro', q: 1, pa: 1, pay: 'hors' }, 'ops/ze': { k: 'd', t, cat: 'x', mt: 1 }, 'emp/zz': { nom: 'E', hs: { '2026-12': 1 } }, 'fourn/zz': { nom: 'F' } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['emp/zz', 'fourn/zz', 'ops/zb', 'ops/zc', 'ops/zq']);
  const o = (await S(A)).objets; assert.deepEqual([o['produits/z1'].pa, o['produits/z1'].nom, o['produits/z2'].pa, o['ops/zp'].pa, o['ops/zv'].l[0].pa], [7311, 'Lampe LED', 0, 7311, 7311]); assert.ok(o['ops/zx']);
  assert.equal((await S(D, { 'ops/zy': { k: 'a', t, ref: 'zv' } })).refus['ops/zy'], undefined, 'vente déjà en ligne');
});
test('deux boutiques : données séparées et accès du vendeur', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8');
  const S = (ck, b, envoi, raz) => req('sync', { v: 2, depuis: 0, raz, b, envoi }, ck).then(r => r.j);
  const rt = (await S(A, 'tbk', {}, 0)).vider ?? 0, avant = Object.keys((await S(A, 'tbk', {}, rt)).objets).length;
  let r = await S(A, 'creme', { 'produits/lait': { nom: 'Lait', pa: 6111, pv: 8000 }, 'ops/li': { k: 'm', t, p: 'lait', ty: 'init', q: 9, pa: 6111 } }, 0);
  assert.deepEqual(r.moi.acc, ['tbk', 'creme']); assert.ok(r.objets['produits/lait']);
  r = await S(A, 'tbk', {}, rt); assert.equal(Object.keys(r.objets).length, avant); assert.ok(!r.objets['produits/lait']);
  assert.equal(Object.keys((await S(A, undefined, {}, rt)).objets).length, avant, 'ancienne version = TOUBAKA');
  const aj = (login, acces) => req('equipe', { action: 'ajouter', nom: login, login, role: 'vendeur', cle: cle('7'), acces }, A);
  assert.equal((await aj('fatou', ['creme'])).s, 200); assert.equal((await aj('nene', ['x'])).s, 400); assert.equal((await aj('nene')).s, 200);
  const F = await con('fatou', '7'), N = await con('nene', '7');
  r = await S(F, 'creme', { 'ops/lv': { k: 'v', t, n: 'x', m: 'esp', l: [{ p: 'lait', nm: 'Lait', q: 1, pv: 8000, pa: 0 }] } }, 0);
  assert.deepEqual([r.moi.acc, r.refus], [['creme'], {}]); assert.ok(!/6111/.test(JSON.stringify(r.objets)));
  assert.equal((await S(A, 'creme', {}, 0)).objets['ops/lv'].l[0].pa, 6111);
  for (const [ck, b, ou] of [[F, 'tbk', 'creme'], [F, undefined, 'creme'], [N, 'creme', 'tbk']]) { r = await S(ck, b, { 'clients/pirate': { nom: 'Pirate' } }, b === 'creme' ? 0 : rt); assert.equal(r.autre, ou); assert.equal(r.objets, undefined); }
  assert.ok(!(await S(A, 'tbk', {}, rt)).objets['clients/pirate'] && !(await S(A, 'creme', {}, 0)).objets['clients/pirate']);
  assert.equal((await req('sync', { v: 2, depuis: 0, raz: 0, b: 'users' }, A)).s, 400);
  assert.equal((await req('raz', { quoi: 'tout', cle: cle('8'), b: 'creme' }, A)).s, 200);
  assert.ok((await S(A, 'creme', {}, 0)).vider > 0); assert.equal(Object.keys((await S(A, 'tbk', {}, rt)).objets).length, avant, 'TOUBAKA intacte');
});
test('développeur : tout voir à la Crémerie, pas à TOUBAKA', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('fatou', '7');
  const S = async (ck, b, envoi) => { let r = (await req('sync', { v: 2, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 2, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  await S(A, 'creme', { 'ops/ca': { k: 'd', t, cat: 'Matières premières', mt: 53123, note: 'Lait' } });
  let r = await S(D, 'creme', { 'ops/cd': { k: 'd', t, cat: 'Matières premières', mt: 200 }, 'ops/cx': { k: 'a', t, ref: 'ca' } });
  assert.deepEqual(r.refus, {}); assert.equal(r.objets['ops/ca'].mt, 53123); assert.ok(r.objets['ops/cd'] && r.objets['ops/cx']);
  r = await S(F, 'creme', { 'ops/cf': { k: 'd', t, cat: 'x', mt: 5 } }); assert.ok(r.refus['ops/cf']); assert.ok(!/53123/.test(JSON.stringify(r.objets)));
  r = await S(D, 'tbk', { 'ops/tz': { k: 'd', t, cat: 'x', mt: 5 } }); assert.ok(!r.refus['ops/tz']); assert.ok(!/7311|4242|"pa"/.test(JSON.stringify(r.objets)));
});
test('finances : patron seulement', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const S = async (ck, envoi, v = 3) => { let r = (await req('sync', { v, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  let r = await S(A, { 'fin/p1': { ty: 'pret', nom: 'Banque', mt: 1000, tot: 961234 }, 'fin/x': { ty: 'pret', nom: 'B', mt: 5, tot: 1 }, 'ops/fx1': { k: 'f', t, i: 'p1', mt: -961111, cp: 'hors' } });
  assert.deepEqual(Object.keys(r.refus), ['fin/x']); assert.equal(r.objets['fin/p1'].tot, 961234); assert.equal(r.objets['ops/fx1'].cp, 'hors');
  assert.ok(!(await S(A, {}, 2)).objets['fin/p1'], 'ancienne version');
  for (const ck of [D, F]) { r = await S(ck, { 'fin/z': { ty: 'epargne', nom: 'E' }, 'ops/fz': { k: 'f', t, i: 'p1', mt: 5 } }); assert.equal(Object.keys(r.refus).length, 2); assert.ok(!/9612|9611/.test(JSON.stringify(r.objets))); }
  // bloc-notes : privé, même pour le LEADER-TBK Group
  await S(F, { 'notes/n1': { ti: 'Secret', tx: 'note de Fatou', t } });
  assert.equal((await S(F, {})).objets['notes/n1'].ti, 'Secret');
  for (const ck of [A, D]) { r = await S(ck, { 'notes/n1': { ti: 'Vol', tx: 'x', t } }); assert.ok(r.refus['notes/n1']); assert.ok(!r.objets['notes/n1']); }
  assert.equal((await S(F, {})).objets['notes/n1'].tx, 'note de Fatou');
  assert.equal((await S(F, { 'notes/n1': { ti: '', tx: '', t, arch: true } })).objets['notes/n1'].arch, true);
});
test('budget personnel : seulement son auteur, montants contrôlés', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const S = async (ck, envoi, v = 6, b = 'tbk') => { let r = (await req('sync', { v, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  const M = { ty: 'mois', mo: '2027-01', mt: 5088123, ep: 1000000, l: [{ i: 'a', n: 'Nourriture', m: 1500000 }, { i: 'b', n: 'École', m: 500000 }] }, E = { ty: 'ep', mt: 688321, d: '2027-01-05', mf: '', t };
  let r = await S(A, { 'bud/m1': M, 'bud/e1': E, 'bud/d1': { ty: 'dep', mt: 5, d: '2027-01-05', i: 'a', t }, 'bud/h1': { ...E, hb: true }, 'bud/x1': { ...M, ep: 4000000 }, 'bud/x2': { ...M, mo: '2027-13' }, 'bud/x3': { ...M, l: [M.l[0], M.l[0]] }, 'bud/x4': { ...E, mt: -1 }, 'bud/x5': { ...E, d: '2027-02-31' }, 'bud/x6': { ...M, l: [{ i: 'a', n: '', m: 1 }] }, 'fin/vb': { ty: 'budget', nom: 'Loyer', mt: 5 } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['bud/x1', 'bud/x2', 'bud/x3', 'bud/x4', 'bud/x5', 'bud/x6', 'fin/vb']);
  assert.deepEqual(r.objets['bud/m1'], M); assert.equal(r.objets['bud/h1'].hb, true); assert.equal(r.objets['bud/d1'].i, 'a');
  assert.ok(!(await S(A, {}, 5)).objets['bud/m1'], 'ancienne version');
  for (const ck of [D, F]) { r = await S(ck, { 'bud/m1': { ...M, mt: 9088123 }, 'bud/z': E }); assert.equal(Object.keys(r.refus).length, 2); assert.ok(!/088123|688321/.test(JSON.stringify(r.objets))); }
  assert.ok((await S(D, { 'bud/c': E }, 6, 'creme')).refus['bud/c'], 'pas à la Crémerie');
  r = await S(A, { 'bud/e1': { ...E, arch: true } }); assert.equal(r.objets['bud/e1'].mt, 0); assert.equal(r.objets['bud/m1'].mt, 5088123);
});
test('gestion leader : seulement son auteur', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const S = async (ck, envoi, v = 4, b = 'tbk') => { let r = (await req('sync', { v, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  const L = { ty: 'paie', mt: 5077123, d: '2026-12-31', mo: '2026-12', t };
  let r = await S(A, { 'perso/a1': L, 'perso/a2': { ty: 'fin', mt: 2077123, d: '2026-12-31', mf: 'Construction', t }, 'perso/x1': { ty: 'fin', mt: 5, d: '2026-12-31', t }, 'perso/x2': { ...L, mt: -5 }, 'perso/x3': { ...L, d: '2026-02-31' }, 'perso/x4': { ...L, mo: '13' } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['perso/x1', 'perso/x2', 'perso/x3', 'perso/x4']);
  assert.equal(r.objets['perso/a1'].mt, 5077123); assert.equal(r.objets['perso/a2'].mf, 'Construction');
  assert.ok(!(await S(A, {}, 3)).objets['perso/a1'], 'ancienne version');
  for (const ck of [D, F]) { r = await S(ck, { 'perso/a1': { ...L, mt: 1 }, 'perso/z': L }); assert.equal(Object.keys(r.refus).length, 2); assert.ok(!/077123|Construction/.test(JSON.stringify(r.objets))); }
  assert.ok((await S(D, { 'perso/c': L }, 4, 'creme')).refus['perso/c'], 'pas à la Crémerie');
  assert.equal((await S(A, {})).objets['perso/a1'].mt, 5077123);
  r = await S(A, { 'perso/a2': { ty: 'fin', mt: 9, d: '2026-12-31', mf: 'Construction', t, arch: true } });
  assert.equal(r.objets['perso/a2'].arch, true); assert.equal(r.objets['perso/a2'].mf, ''); assert.equal(r.objets['perso/a2'].mt, 0);
});
test('droits par vendeur', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8');
  assert.equal((await req('equipe', { action: 'ajouter', login: 'droit', nom: 'Droit', role: 'vendeur', acces: ['tbk'], cle: cle('7') }, A)).s, 200); const F = await con('droit', '7');
  const S = async (ck, envoi, b = 'tbk') => { let r = (await req('sync', { v: 4, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 4, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  const x = (await req('equipe', undefined, A)).j.equipe.find(u => u.login === 'droit'), regle = async l => assert.equal((await req('equipe', { action: 'modifier', id: x.id, nom: x.nom, role: 'vendeur', droits: l }, A)).s, 200);
  const pr = { nom: 'Droit', pa: 7654, pv: 9000 }, hier = t - 864e5, veut = async (e, n, m) => { const r = await S(F, e); assert.equal(Object.keys(r.refus).length, n, m + JSON.stringify(r.refus)); return r; };
  await S(A, { 'produits/dr': pr, 'reglages/boutique': { nom: 'B', non: ['cre'] }, 'ops/dra': { k: 'v', t, l: [{ p: 'dr', nm: 'D', q: 1, pv: 9000 }], m: 'esp' } });
  const E = i => ({ ['ops/e' + i]: { k: 'm', t, p: 'dr', ty: 'appro', q: 5, pa: 1, pay: 'esp', av: 5 }, ['ops/i' + i]: { k: 'm', t, p: 'dr', ty: 'inv', q: 1 }, ['ops/p' + i]: { k: 'm', t, p: 'dr', ty: 'perte', q: -1 }, ['produits/dr' + i]: { nom: 'N' + i, pa: 3, pv: 10 }, ['ops/v' + i]: { k: 'v', t, l: [{ p: 'dr', nm: 'D', q: 1, pv: 9000 }], m: 'esp' }, ['ops/a' + i]: { k: 'a', t, ref: 'v' + i } });
  assert.equal((await S(F, {})).moi.dr, undefined); await veut(E(1), 5, 'droits de base');
  await regle(['prix', 'cre', 'pirate']); let r = await S(F, {}); assert.deepEqual(r.moi.dr, ['cre', 'prix']); await veut(E(2), 5, 'sans accès en plus');
  assert.ok((await S(F, { 'ops/dd': { k: 'd', t, cat: 'x', mt: 5 } })).refus['ops/dd'], 'dépense retirée à cette personne');
  await regle(['ent']); r = await veut(E(3), 4, 'entrées'); assert.ok(!r.refus['ops/e3']); assert.ok(!/7654|"pa"/.test(JSON.stringify(r.objets)));
  const e = (await S(A, {})).objets['ops/e3']; assert.equal(e.pa, 7654); assert.equal(e.pay, 'hors'); assert.equal(e.av, 0); assert.equal(e.vp, 1);
  await regle(['prod']); r = await S(F, { 'produits/dr': { nom: 'Droit', pa: 1, pv: 9500, arch: true }, 'ops/in': { k: 'm', t, p: 'dr', ty: 'init', q: 5 } }); assert.ok(!r.refus['produits/dr'] && r.refus['ops/in']);
  const d = (await S(A, {})).objets['produits/dr']; assert.equal(d.pa, 7654); assert.equal(d.pv, 9500); assert.ok(!d.arch);
  await regle(['inv']); r = await S(F, { 'ops/i4': { k: 'm', t, p: 'dr', ty: 'inv', q: 1 }, 'ops/p4': { k: 'm', t, p: 'dr', ty: 'perte', q: -1 }, 'ops/p5': { k: 'm', t, p: 'dr', ty: 'perte', q: 9 } }); assert.deepEqual(Object.keys(r.refus), ['ops/p5']);
  const v = (i, q) => ({ ['ops/' + i]: { k: 'v', t: q, l: [{ p: 'dr', nm: 'D', q: 1, pv: 9500 }], m: 'esp' } });
  await regle(['ann']); r = await S(F, { ...v('vj', t), ...v('vh', hier), 'ops/aj': { k: 'a', t, ref: 'vj' }, 'ops/ah': { k: 'a', t, ref: 'vh' }, 'ops/aa': { k: 'a', t, ref: 'dra' }, 'ops/dra': { k: 'v', t, l: [{ p: 'dr', nm: 'D', q: 1, pv: 1 }], m: 'esp' }, 'ops/ae': { k: 'a', t, ref: 'e3' } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['ops/aa', 'ops/ae', 'ops/ah']);
  r = await S(F, { ...v('vm', t), 'ops/vm2': { ...v('q', t)['ops/q'], rp: 'vm', rt: t }, ...v('vn', hier), 'ops/vn2': { ...v('q', hier)['ops/q'], rp: 'vn', rt: t }, 'ops/vo2': { ...v('q', t)['ops/q'], rp: 'mw4', rt: t } }); assert.deepEqual(Object.keys(r.refus).sort(), ['ops/vm2', 'ops/vn2', 'ops/vo2']);
  await regle(['ent', 'prod', 'ann', 'inv']); assert.equal(Object.keys((await S(F, { 'reglages/boutique': { nom: 'Z' }, 'fourn/zz': { nom: 'Z' }, 'ops/r': { k: 'c', t, ty: 'retrait', mt: 5 } })).refus).length, 3);
  assert.equal((await req('equipe', undefined, F)).s, 403);
  await S(A, { 'reglages/boutique': { nom: 'B' }, 'produits/dr': { ...pr, arch: true } }); await req('equipe', { action: 'actif', id: x.id, actif: false }, A);
});
test('voir toute la gestion : lecture seule, donné par le LEADER-TBK Group seul', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8');
  for (const [login, role, k] of [['voit', 'vendeur', '7'], ['techno', 'dev', '6']]) assert.equal((await req('equipe', { action: 'ajouter', login, nom: login, role, acces: ['tbk'], cle: cle(k), droits: ['cre', 'voir'] }, A)).s, 200);
  const F = await con('voit', '7'), D = await con('techno', '6'), id = (await req('equipe', undefined, A)).j.equipe.find(u => u.login === 'voit').id;
  const S = async (ck, envoi, v = 5) => { let r = (await req('sync', { v, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  await S(A, { 'produits/vo': { nom: 'Vo', pa: 8123, pv: 9000 }, 'ops/vo1': { k: 'd', t, cat: 'Loyer', mt: 8124 }, 'emp/vo': { nom: 'Emp', hs: { '2026-12': 8125 } }, 'notes/vo': { ti: 'secret8126', tx: 'x', t }, 'bud/vo': { ty: 'ep', mt: 8129, d: '2026-12-01', t }, 'perso/vo': { ty: 'autre', d: '2026-12-01', mt: 8127, mf: 'x' }, 'ops/vo2': { k: 'c', t, ty: 'apport', mt: 8128 } });
  let r = await S(F, {}), x = JSON.stringify(r.objets); assert.ok(r.moi.dr.includes('voir')); for (const n of ['8123', '8124', '8125', '8128']) assert.ok(x.includes(n), n); assert.ok(!/8126|8127|8129/.test(x), 'notes et argent personnel cachés');
  r = await S(F, {}, 4); assert.ok(!r.moi.dr.includes('voir')); assert.ok(!/812[3-8]/.test(JSON.stringify(r.objets)), 'ancienne version');
  r = await S(F, { 'produits/vo': { nom: 'Z', pa: 1, pv: 1 }, 'ops/vo3': { k: 'a', t, ref: 'vo1' }, 'ops/vo4': { k: 'c', t, ty: 'retrait', mt: 5 }, 'emp/vo': { nom: 'Z', hs: { '2026-12': 1 } }, 'reglages/boutique': { nom: 'Z' } }); assert.equal(Object.keys(r.refus).length, 5);
  assert.ok(!/8123|8124/.test(JSON.stringify((await S(D, {})).objets)), 'le développeur ne voit pas plus');
  const m = (ck, droits) => req('equipe', { action: 'modifier', id, nom: 'voit', role: 'vendeur', droits }, ck), a = async () => (await S(F, {})).moi.dr.includes('voir');
  await m(D, ['cre']); assert.ok(await a(), 'le développeur ne le retire pas'); assert.equal((await req('equipe', { action: 'motdepasse', id, cle: cle('5') }, D)).s, 403);
  await m(A, ['cre']); assert.ok(!await a()); assert.ok(!/812[3-8]/.test(JSON.stringify((await S(F, {})).objets)));
  await m(D, ['cre', 'voir']); assert.ok(!await a(), 'le développeur ne le donne pas');
  await req('equipe', { action: 'ajouter', login: 'voit2', nom: 'v', role: 'vendeur', cle: cle('4'), droits: ['voir'] }, D); assert.deepEqual((await S(await con('voit2', '4'), {})).moi.dr, []);
  await S(A, { 'ops/vo5': { k: 'a', t, ref: 'vo1' }, 'ops/vo6': { k: 'a', t, ref: 'vo2' }, 'produits/vo': { nom: 'Vo', pa: 1, pv: 1, arch: true }, 'emp/vo': { nom: 'Emp', hs: { '2026-12': 1 }, arch: true } });
  for (const u of (await req('equipe', undefined, A)).j.equipe) if (['voit', 'voit2', 'techno'].includes(u.login)) await req('equipe', { action: 'actif', id: u.id, actif: false }, A);
});
test('assistant : chacun sa conversation avec le LEADER-TBK Group', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7'), M = (ck, b) => req('messages', b, ck);
  assert.equal((await req('messages', {})).s, 401);
  assert.equal((await M(F, { tx: ' ', cid: 'aaaaaa' })).s, 400);
  for (let i = 0; i < 2; i++) assert.equal((await M(F, { tx: 'Prix du four ?', cid: 'aaaaaa' })).s, 200);
  await M(D, { tx: 'Mise à jour prête', cid: 'aaaaaa' });
  const sy = async ck => { let r = (await req('sync', { v: 3, depuis: 0, raz: 0 }, ck)).j; if (r.vider) r = (await req('sync', { v: 3, depuis: 0, raz: r.vider }, ck)).j; return r.msg; };
  assert.equal(await sy(A), 2);
  const c = (await M(A, {})).j.contacts, f = c.find(x => x.tx === 'Prix du four ?'); assert.equal(f.nl, 1);
  let r = (await M(A, { avec: f.id })).j; assert.equal(r.messages.length, 1, 'pas de doublon'); assert.equal(r.msg, 1);
  await M(A, { avec: f.id, tx: '800 000', cid: 'bbbbbb' }); assert.equal(await sy(F), 1);
  r = (await M(F, { avec: 1 })).j; assert.deepEqual(r.messages.map(m => m.tx), ['Prix du four ?', '800 000']); assert.equal(await sy(F), 0);
  assert.ok(!/four/.test(JSON.stringify((await M(D, { avec: f.id })).j)), 'le développeur ne lit pas les vendeurs');
  assert.equal((await M(A, { tous: 1, tx: 'Réunion à 8 h', cid: 'cccccc' })).s, 200); assert.equal(await sy(F), 1); assert.equal(await sy(D), 0);
  await M(F, { tous: 1, tx: 'coucou', cid: 'dddddd' }); assert.ok(!/coucou/.test(JSON.stringify((await M(D, {})).j)));
});
test('dépenses : un vendeur enregistre et voit seulement les siennes', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const S = async (ck, envoi) => { let r = (await req('sync', { v: 3, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 3, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  let r = await S(F, { 'ops/n1': { k: 'd', t, cat: 'Transport', mt: 7001 }, 'ops/n2': { k: 'd', t, cat: 'Salaire', mt: 7002, em: 'e1', mo: '2026-12' }, 'ops/n3': { k: 'd', t, cat: 'Commission', mt: 7003, i: 'k1' } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['ops/n2', 'ops/n3']); assert.equal(r.objets['ops/n1'].mt, 7001);
  await S(D, { 'ops/n4': { k: 'd', t, cat: 'Autre', mt: 7004, note: 'x' } }); await S(A, { 'ops/n5': { k: 'd', t, cat: 'Loyer', mt: 7005 } });
  const dep = o => Object.values(o).filter(x => x.k === 'd').map(x => x.mt);
  assert.deepEqual(dep((await S(F, {})).objets), [7001]); assert.ok(!dep((await S(D, {})).objets).some(x => [7001, 7005].includes(x)));
  r = await S(A, {}); assert.ok([7001, 7004, 7005].every(x => dep(r.objets).includes(x))); assert.equal(r.objets['ops/n1'].un, 'nene');
  assert.ok((await S(F, { 'ops/nx': { k: 'a', t, ref: 'n1' } })).refus['ops/nx']); await S(A, { 'ops/ny': { k: 'a', t, ref: 'n1' } }); assert.equal((await S(F, {})).objets['ops/ny'].ref, 'n1');
  await S(A, { 'reglages/boutique': { nom: 'B', non: ['dep'] } }); assert.ok((await S(F, { 'ops/n6': { k: 'd', t, cat: 'x', mt: 5 } })).refus['ops/n6']);
  await S(A, { 'reglages/boutique': { nom: 'B' } });
});
test('caisse du vendeur : demandes, décisions et ventes des autres', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const S = async (ck, envoi) => { let r = (await req('sync', { v: 3, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 3, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  const l = [{ p: 'z1', nm: 'Lampe', q: 2, pv: 8181, pa: 1 }];
  let r = await S(F, { 'ops/q1': { k: 'd', t, cat: 'Transport', mt: 6001, cp: 'mm' }, 'ops/q2': { k: 'c', t, ty: 'vers', mt: 6002, cp: 'mm' }, 'ops/q3': { k: 'j', t, ref: 'q1', ok: true }, 'ops/q4': { k: 'c', t, ty: 'vers', mt: -5 }, 'ops/q5': { k: 'c', t, ty: 'apport', mt: 5 }, 'ops/q6': { k: 'v', t, n: 'F1', m: 'esp', l } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['ops/q3', 'ops/q4', 'ops/q5']);
  assert.equal(r.objets['ops/q1'].cv, 1); assert.equal(r.objets['ops/q1'].cp, 'esp'); assert.equal(r.objets['ops/q2'].cp, 'esp'); assert.equal(r.objets['ops/q6'].l[0].pv, 8181);
  r = await S(D, { 'ops/q7': { k: 'j', t, ref: 'q1', ok: true } }); assert.ok(r.refus['ops/q7']); assert.ok(!r.objets['ops/q2'] && !r.objets['ops/q1']);
  r = await S(A, { 'ops/q8': { k: 'j', t, ref: 'q1', ok: true }, 'ops/q9': { k: 'v', t, n: 'A1', m: 'esp', c: 'Secret', l }, 'ops/qa': { k: 'd', t, cat: 'Loyer', mt: 5, cp: 'mm' } }); assert.deepEqual(r.refus, {});
  assert.equal(r.objets['ops/q2'].un, 'nene'); assert.equal(r.objets['ops/qa'].cv, undefined); assert.equal(r.objets['ops/qa'].cp, 'mm');
  r = await S(F, {}); assert.equal(r.objets['ops/q8'].ok, true); assert.deepEqual(r.objets['ops/q9'], { k: 'v', t, l: [{ p: 'z1', q: 2, pv: 0 }] });
});
test('vente au carton', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), F = await con('nene', '7');
  const S = async (ck, envoi) => { let r = (await req('sync', { v: 3, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 3, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  const g = { nom: 'Gaz', pa: 8000, pv: 10000, nc: 28, pc: 250000 };
  let r = await S(A, { 'produits/h1': g, 'produits/h2': { ...g, nom: 'H2', nc: 1 }, 'produits/h3': { ...g, nom: 'H3', nc: 2.5 }, 'reglages/boutique': { nom: 'B', non: ['prix'] } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['produits/h2', 'produits/h3']); assert.equal(r.objets['produits/h1'].nc, 28); assert.equal(r.objets['produits/h1'].pc, 250000);
  const L = (q, pv, ct) => ({ p: 'h1', nm: 'Gaz', q, pv, ct, nc: 28 }), v = (...l) => ({ k: 'v', t, n: 'c', m: 'esp', l });
  r = await S(F, { 'ops/h4': v(L(56, 250000 / 28, 2), { p: 'h1', nm: 'Gaz', q: 5, pv: 10000 }), 'ops/h5': v(L(30, 250000 / 28, 1)), 'ops/h6': v(L(28, 200000 / 28, 1)) });
  assert.deepEqual(Object.keys(r.refus), ['ops/h5']); assert.equal(r.objets['ops/h4'].hd, undefined); assert.equal(r.objets['ops/h4'].l[0].ct, 2); assert.deepEqual(r.objets['ops/h6'].hd, ['prix']);
  await S(A, { 'reglages/boutique': { nom: 'B' } });
});
test('code de sécurité : seul le LEADER-TBK Group le change', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  assert.equal((await req('verifier', { cle: cle('8') }, A)).s, 200); assert.equal((await req('verifier', { cle: cle('1') }, A)).s, 403); assert.equal((await req('verifier', { cle: cle('7') }, D)).s, 403); assert.equal((await req('verifier', { cle: cle('7') }, F)).s, 403);
  const S = async (ck, b, envoi) => { let r = (await req('sync', { v: 3, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 3, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  const sc = { s: 'abcdefgh1234', h: cle('a'), v: true, d: 5 }, R = 'reglages/boutique';
  for (const b of ['tbk', 'creme']) {
    assert.deepEqual((await S(A, b, { [R]: { nom: 'B', sc } })).objets[R].sc, sc);
    await S(D, b, { [R]: { nom: 'B2' } }); await S(D, b, { [R]: { nom: 'B2', sc: { ...sc, h: cle('b') } } });
    const o = (await S(A, b, {})).objets[R]; assert.equal(o.nom, 'B2'); assert.deepEqual(o.sc, sc);
  }
  assert.deepEqual((await S(F, 'tbk', {})).objets[R].sc, sc);
  assert.ok((await S(A, 'tbk', { [R]: { nom: 'B', sc: { s: 'x', h: 'y' } } })).refus[R]);
  assert.ok(!(await S(A, 'tbk', { [R]: { nom: 'B' } })).objets[R].sc);
});
test('exercices : clôture, archives en lecture seule, réouverture', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const R = 'reglages/boutique', j = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), ms = n => Date.parse(j(n) + 'T12:00:00Z');
  const S = async (ck, envoi, b = 'tbk') => { let r = (await req('sync', { v: 3, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 3, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  const E = (ex, b) => ({ [R]: { nom: 'B', exm: 1, ex } }), v = (n, t) => ({ k: 'v', t, n, m: 'esp', l: [{ p: 'h1', nm: 'Gaz', q: 1, pv: 10000 }] });
  const e1 = { d: j(-30), f: j(-3), cl: [] }, c1 = { d: j(-30), f: j(-3), t: 1, b: { net: 77123, esp: 5 } }, e2 = { d: j(-2), f: j(300), cl: [c1] };
  assert.ok((await S(A, E({ d: j(1), f: j(0) }))).refus[R]); assert.ok((await S(A, E({ d: '2026-02-31', f: j(0) }))).refus[R]);
  assert.ok((await S(A, E(e2))).refus[R]); // rien à clôturer
  assert.equal((await S(D, E(e1))).objets[R].ex, undefined); assert.ok((await S(F, E(e1))).refus[R]);
  assert.deepEqual((await S(A, E(e1))).objets[R].ex, e1);
  assert.deepEqual((await S(A, { [R]: { nom: 'B' } })).objets[R].ex, e1); // une copie ancienne des réglages n'efface rien
  let r = await S(A, { 'ops/x1': v('X1', ms(-10)), 'ops/x2': { k: 'd', t: ms(-10), cat: 'Loyer', mt: 5 } }); assert.deepEqual(r.refus, {});
  await S(F, { 'ops/x3': { k: 'd', t: ms(-9), cat: 'Transport', mt: 7 } });
  assert.ok((await S(A, E({ ...e2, d: j(-1) }))).refus[R]); // trou entre deux exercices
  assert.ok((await S(A, E({ d: j(2), f: j(9), cl: [{ ...c1, f: j(1) }] }))).refus[R]); // pas encore terminé
  r = await S(A, E(e2)); assert.deepEqual(r.refus, {}); assert.equal(r.objets[R].ex.cl[0].b.net, 77123); assert.ok(r.objets[R].ex.cl[0].t > 1);
  for (const ck of [D, F]) { const o = (await S(ck, {})).objets[R]; assert.equal(o.ex.cl.length, 1); assert.ok(!JSON.stringify(o).includes('77123')); }
  r = await S(A, { 'ops/xa': { k: 'a', t: Date.now(), ref: 'x1' }, 'ops/xb': { k: 'a', t: Date.now(), ref: 'x2' }, 'ops/xc': { k: 'j', t: Date.now(), ref: 'x3', ok: true }, 'ops/xd': { k: 'j', t: Date.now(), ref: 'x3', ok: false } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['ops/xa', 'ops/xb', 'ops/xc']);
  assert.ok((await S(D, { 'ops/xe': { k: 'a', t: Date.now(), ref: 'x1' } })).refus['ops/xe']);
  r = await S(F, { 'ops/x4': v('X4', ms(-10)) }); assert.equal(r.objets['ops/x4'].t, Date.parse(j(-2))); assert.equal(r.objets['ops/x4'].tr, ms(-10)); // vente gardée, dans le nouvel exercice
  r = await S(A, { 'ops/x1': v('X1', ms(-10)), 'ops/xf': { k: 'a', t: Date.now(), ref: 'x4' } }); assert.deepEqual(r.refus, {}); assert.equal(r.objets['ops/x1'].t, ms(-10));
  assert.ok((await S(A, E({ d: j(-60), f: j(300), cl: [] }))).objets[R].ex.cl.length === 0); // réouverture
  r = await S(A, { 'ops/xg': { k: 'a', t: Date.now(), ref: 'x1' } }); assert.deepEqual(r.refus, {});
  assert.equal((await S(A, {}, 'creme')).objets[R]?.ex, undefined); // chaque boutique a ses exercices
  assert.equal((await S(D, E(e1), 'creme')).objets[R].ex, undefined);
});
test('inventaire : écart vérifié, prix d’achat caché au développeur, refusé au vendeur', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7'), t = Date.now();
  const S = async (ck, envoi) => { let r = (await req('sync', { v: 3, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 3, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  const m = (q, c, th) => ({ k: 'm', t, p: 'iv1', ty: 'inv', q, iv: 'inv001', c, th, note: 'Décembre' });
  await S(A, { 'produits/iv1': { nom: 'Lampe', pa: 7411, pv: 9000 }, 'ops/iva': { k: 'm', t, p: 'iv1', ty: 'init', q: 10, pa: 7411 } });
  let r = await S(D, { 'ops/ivb': m(-2, 8, 10), 'ops/ivc': m(-2, 9, 10), 'ops/ivd': m(-11, -1, 10), 'ops/ive': m(0, 8, 8) });
  assert.deepEqual(Object.keys(r.refus).sort(), ['ops/ivc', 'ops/ivd']);
  assert.ok(!JSON.stringify(r.objets['ops/ivb']).includes('7411'));
  assert.deepEqual([r.objets['ops/ivb'].iv, r.objets['ops/ivb'].c, r.objets['ops/ivb'].th], ['inv001', 8, 10]);
  assert.equal((await S(A, {})).objets['ops/ivb'].pa, 7411);
  assert.ok((await S(F, { 'ops/ivf': m(-1, 7, 8) })).refus['ops/ivf']);
});
test('modifier une opération : une seule fois, auteur et date gardés', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const S = async (ck, envoi, b = 'tbk') => { let r = (await req('sync', { v: 6, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 6, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  const V = q => ({ k: 'v', t, m: 'esp', n: 'M1', l: [{ p: 'pmo', nm: 'M', q, pv: 100 }] });
  await S(A, { 'produits/pmo': { nom: 'Mod', pa: 60, pv: 100 } });
  const r0 = await S(F, { 'ops/mv1': V(5) }), un = r0.objets['ops/mv1'].u;
  let r = await S(F, { 'ops/mvx': { ...V(3), rp: 'mv1', rt: t + 5 } }); assert.match(r.refus['ops/mvx'], /doit la valider/);
  await S(A, { 'produits/pmo': { nom: 'Mod', pa: 75, pv: 100 } });
  r = await S(A, { 'ops/mv2': { ...V(3), t: t - 9, rp: 'mv1', rt: t + 5 } });
  assert.deepEqual(r.refus, {}); const n = r.objets['ops/mv2'];
  assert.equal(n.u, un); assert.equal(n.t, t); assert.equal(n.cv, 1); assert.equal(n.rp, 'mv1'); assert.notEqual(n.ru, un); assert.equal(r.objets['ops/mv1'].l[0].q, 5);
  assert.equal(r.objets['ops/mv2m'].ref, 'mv1'); assert.equal(r.objets['ops/mv2m'].rp, 'mv2');
  assert.deepEqual((await S(A, { 'ops/mv2': { ...V(3), rp: 'mv1', rt: t + 5 } })).refus, {}, 'renvoi sans erreur');
  r = await S(A, { 'ops/mv3': { ...V(1), rp: 'mv1', rt: t + 6 }, 'ops/mv4': { ...V(1), rp: 'rien', rt: t }, 'ops/mv5': { k: 'd', t, cat: 'X', mt: 5, rp: 'mv2', rt: t }, 'ops/mv6': { k: 'a', t, ref: 'mv2' }, 'ops/mv8': { k: 'a', t, ref: 'mv2', rp: 'zz' } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['ops/mv3', 'ops/mv4', 'ops/mv5', 'ops/mv8']);
  assert.match((await S(A, { 'ops/mv7': { ...V(1), rp: 'mv2', rt: t + 9 } })).refus['ops/mv7'], /déjà annulée/);
  // Le développeur modifie une vente sans changer son prix d'achat ; il ne touche pas à l'argent.
  await S(A, { 'ops/mw1': { ...V(2), l: [{ ...V(2).l[0], pa: 55 }] }, 'ops/md1': { k: 'd', t, cat: 'X', mt: 50 } });
  r = await S(D, { 'ops/mw2': { ...V(4), rp: 'mw1', rt: t }, 'ops/md2': { k: 'd', t, cat: 'X', mt: 9, rp: 'md1', rt: t } });
  assert.deepEqual(Object.keys(r.refus), ['ops/md2']); r = await S(A, {}); assert.equal(r.objets['ops/mw2'].l[0].pa, 55); assert.equal(r.objets['ops/mw2'].cv, undefined);
  // Deux modifications à la suite, envoyées ensemble ; la dépense d'un vendeur modifiée par le leader lui reste visible.
  r = await S(A, { 'ops/mw3': { ...V(6), rp: 'mw2', rt: t + 1 }, 'ops/mw4': { ...V(7), rp: 'mw3', rt: t + 2 }, 'ops/mw5': { ...V(8), rp: 'mw3', rt: t + 3 } }); assert.deepEqual(Object.keys(r.refus), ['ops/mw5']);
  await S(F, { 'ops/mf1': { k: 'd', t, cat: 'X', mt: 70 } }); r = await S(A, { 'ops/mf2': { k: 'd', t, cat: 'X', mt: 71, cp: 'mm', rp: 'mf1', rt: t } });
  const f = (await S(F, {})).objets['ops/mf2']; assert.equal(f.mt, 71); assert.equal(f.cp, 'esp'); assert.ok(!(await S(D, {})).objets['ops/mf2']);
});
test('lignes de dépenses : ajoutées par le LEADER-TBK Group seul, vues par tous', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), F = await con('nene', '7');
  const S = async (ck, envoi, v = 7) => { let r = (await req('sync', { v, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  let r = await S(F, { 'cat/cs1': { nom: 'Salarié' } }); assert.match(r.refus['cat/cs1'], /Réservé/); assert.equal(r.objets['cat/cs1'], undefined);
  r = await S(A, { 'cat/cs1': { nom: ' Salarié ' }, 'cat/cs2': { nom: ' ' } }); assert.deepEqual(Object.keys(r.refus), ['cat/cs2']);
  assert.deepEqual((await S(F, {})).objets['cat/cs1'], { nom: 'Salarié' });
  assert.equal((await S(F, {}, 6)).objets['cat/cs1'], undefined, 'pas pour une ancienne version');
  assert.ok((await S(F, { 'cat/cs1': { nom: 'X', arch: true } })).refus['cat/cs1']);
  r = await S(A, { 'cat/cs1': { nom: 'Salarié', arch: true } }); assert.equal(r.objets['cat/cs1'].arch, true);
});
test('budget de l’année : lignes, argent reçu, épargne', async () => {
  const ck = (await req('connexion', { login: 'client', cle: cle('8') })).ck;
  const S = async envoi => { let r = (await req('sync', { v: 7, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 7, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  const A = { ty: 'an', an: '2027', ep: 30, l: [{ i: 'om', n: 'Commission OM', m: 60 }, { i: 'gm', n: 'Machines', m: 36 }] }, R = { ty: 'rec', mt: 5, d: '2027-01-02', i: 'om', mf: '', t };
  const r = await S({ 'bud/a2027': A, 'bud/ar1': R, 'bud/ae1': { ty: 'ep', mt: 3, d: '2027-01-02', mf: '', t, an: true }, 'bud/ax1': { ...A, an: '27' }, 'bud/ax2': { ...A, ep: 97 }, 'bud/ax3': { ...A, l: [] }, 'bud/ax4': { ...A, l: [{ i: 'om', n: 'X', m: 0 }] }, 'bud/ax5': { ...R, mt: 0 }, 'bud/ax6': { ...A, l: [A.l[0], A.l[0]] } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['bud/ax1', 'bud/ax2', 'bud/ax3', 'bud/ax4', 'bud/ax5', 'bud/ax6']);
  assert.deepEqual(r.objets['bud/a2027'], A); assert.deepEqual(r.objets['bud/ar1'], R); assert.equal(r.objets['bud/ae1'].an, true);
});
test('prêt : pourcentage calculé, prêt augmenté', async () => {
  const ck = (await req('connexion', { login: 'client', cle: cle('8') })).ck;
  const S = async envoi => { let r = (await req('sync', { v: 6, depuis: 0, raz: 0, b: 'tbk', envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 6, depuis: 0, raz: r.vider, b: 'tbk', envoi }, ck)).j; return r; };
  const g = x => ({ ty: 'pret', nom: 'MTD', mt: 1000, ...x }), f = x => ({ k: 'f', t, i: 'pr1', mt: 200, cp: 'hors', aj: 1, tx: 5, ...x });
  const r = await S({ 'fin/pr1': g({ tx: 12.5, tot: 9 }), 'fin/pr2': g({ tot: 1100 }), 'fin/pr3': g({ tx: -1 }), 'fin/pr4': g({ tx: 'x' }), 'ops/pf1': f(), 'ops/pf2': f({ mt: -5 }), 'ops/pf3': f({ tx: undefined }), 'ops/pf4': f({ aj: undefined, tx: undefined }) });
  assert.deepEqual(Object.keys(r.refus).sort(), ['fin/pr3', 'fin/pr4', 'ops/pf2', 'ops/pf3']);
  assert.equal(r.objets['fin/pr1'].tot, 1125); assert.equal(r.objets['fin/pr2'].tot, 1100); assert.equal('tx' in r.objets['fin/pr2'], false);
  assert.equal(r.objets['ops/pf1'].tx, 5); assert.equal(r.objets['ops/pf4'].aj, undefined);
});
test('modification demandée par un vendeur : le LEADER-TBK Group décide', async () => {
  const con = async (l, k) => (await req('connexion', { login: l, cle: cle(k) })).ck, A = await con('client', '8'), D = await con('devel2', '7'), F = await con('nene', '7');
  const S = async (ck, envoi, b = 'tbk') => { let r = (await req('sync', { v: 6, depuis: 0, raz: 0, b, envoi }, ck)).j; if (r.vider) r = (await req('sync', { v: 6, depuis: 0, raz: r.vider, b, envoi }, ck)).j; return r; };
  const V = q => ({ k: 'v', t, m: 'esp', n: 'Z1', l: [{ p: 'pmo', nm: 'M', q, pv: 100, pa: 1 }] }), z = (ref, o) => ({ k: 'z', t, ref, o });
  await S(A, { 'ops/qza': V(9), 'ops/qzd': { k: 'd', t, cat: 'X', mt: 5 } });
  let r = await S(F, { 'ops/qzv': V(5), 'ops/qz1': z('qzv', V(3)), 'ops/qz2': z('qza', V(1)), 'ops/qz3': z('qzd', { k: 'd', cat: 'X', mt: 1 }), 'ops/qz4': z('qzv', { k: 'd', cat: 'X', mt: 1 }), 'ops/qz5': z('qzv', { ...V(1), l: [] }), 'ops/qz6': z('qzv'), 'ops/qz7': { k: 'j', t, ref: 'qz1', ok: true }, 'ops/qz8': { ...V(3), rp: 'qzv', rt: t, dm: 'qz1' } });
  assert.deepEqual(Object.keys(r.refus).sort(), ['ops/qz2', 'ops/qz3', 'ops/qz4', 'ops/qz5', 'ops/qz6', 'ops/qz7', 'ops/qz8']);
  assert.equal(r.objets['ops/qz1'].o.l[0].q, 3); assert.ok(!('pa' in r.objets['ops/qz1'].o.l[0]));
  assert.ok(!(await S(D, {})).objets['ops/qz1'], 'pas pour le développeur'); assert.ok((await S(D, { 'ops/qz9': z('qzv', V(2)) })).refus['ops/qz9']);
  r = await S(A, { 'ops/qzw': { ...V(3), rp: 'qzv', rt: t, dm: 'qz1' } }); assert.deepEqual(r.refus, {}); assert.ok(r.objets['ops/qz1']);
  r = await S(F, {}); assert.equal(r.objets['ops/qzw'].dm, 'qz1'); assert.equal(r.objets['ops/qzw'].u, r.objets['ops/qzv'].u); assert.equal(r.objets['ops/qzvm'], undefined);
});
