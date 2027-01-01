import { droits, preparer, Refus } from './regles.js';

const JOUR = 864e5, DUREE = 30 * JOUR, PAGE = 500, LOT = 150;
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const alea = n => hex(crypto.getRandomValues(new Uint8Array(n)));
async function egal(a, b) { // comparaison à temps constant
  const [x, y] = await Promise.all([a, b].map(s => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  return crypto.subtle.timingSafeEqual(x, y);
}
const json = (o, status = 200, h = {}) => new Response(typeof o === 'string' ? o : JSON.stringify(o),
  { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...h } });
class Erreur extends Error { constructor(status, m) { super(m); this.status = status; } }
const LOGIN = /^[a-z0-9._-]{3,30}$/, CLE = /^[0-9a-f]{64}$/;
const cookie = (v, age) => `gescom=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const lire = (req, nom) => new RegExp('(?:^|;\\s*)' + nom + '=([0-9a-f]{64})').exec(req.headers.get('cookie') || '')?.[1];
// Nom simple de l'appareil, par exemple « Chrome sur Android »
function appareil(req) {
  const a = req.headers.get('user-agent') || '', t = l => l.find(([x]) => x.test(a))?.[1];
  return (t([[/Edg/, 'Edge'], [/OPR|Opera/, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) || 'Navigateur')
    + ' sur ' + (t([[/Android/, 'Android'], [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Windows/, 'Windows'], [/Macintosh/, 'Mac'], [/Linux|CrOS/, 'ordinateur']]) || 'appareil inconnu');
}
// Une connexion IPv6 dispose de milliards d'adresses : on compte par réseau (/64).
function reseau(ip) {
  if (!ip.includes(':')) return ip;
  const [g, d] = ip.split('::'), a = g ? g.split(':') : [], b = d ? d.split(':') : [];
  return (d === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]).slice(0, 4).join(':');
}
// Une table par boutique
const TABLES = { tbk: 'objets', creme: 'objets_creme' }, TOUTES = Object.keys(TABLES);
const acces = u => (u.role === 'patron' ? TOUTES : TOUTES.filter(b => String(u.acces || 'tbk').split(',').includes(b)));
const choix = a => { const l = TOUTES.filter(b => Array.isArray(a) && a.includes(b)); if (!l.length) throw new Erreur(400, 'Choisissez une boutique.'); return l.join(','); };
const sesDroits = u => { try { return u.role === 'patron' || !u.droits ? null : droits(JSON.parse(u.droits)); } catch { return null; } };
const moi = u => ({ id: u.id, nom: u.nom, login: u.login, role: u.role, acc: acces(u), ...(sesDroits(u) ? { dr: sesDroits(u) } : {}), ...(u.role === 'patron' ? { sec: !!u.sec } : {}), ...(u.dev ? { dev: true, lim: true, cr: true } : {}) });
// Le client utilise déjà l'application : un LEADER-TBK Group (pas le développeur) s'est connecté.
const VENU = '(EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=users.id) OR EXISTS(SELECT 1 FROM connus c WHERE c.user_id=users.id))';
const SEC = 'EXISTS(SELECT 1 FROM secours WHERE user_id=users.id) sec';

async function session(req, env) {
  const j = lire(req, 'gescom');
  if (!j) throw new Erreur(401, 'Connectez-vous.');
  const jeton = await sha(j);
  const u = await env.DB.prepare(`SELECT users.id,nom,login,role,dev,acces,droits,s.fin,s.vu,${SEC} FROM sessions s JOIN users ON users.id=s.user_id WHERE s.jeton=? AND s.fin>? AND actif=1`).bind(jeton, Date.now()).first();
  if (!u) throw new Erreur(401, 'Connectez-vous.');
  if ((u.vu || 0) < Date.now() - 36e5) await env.DB.prepare('UPDATE sessions SET vu=?,app=? WHERE jeton=?').bind(Date.now(), appareil(req), jeton).run();
  if (u.fin < Date.now() + DUREE - 7 * JOUR) { // prolonge la session d'un appareil utilisé
    await env.DB.prepare('UPDATE sessions SET fin=? WHERE jeton=?').bind(Date.now() + DUREE, jeton).run();
    u.cookie = cookie(j, DUREE / 1000);
  }
  return { ...u, jeton };
}
async function ouvrir(req, env, u, plus) {
  const j = alea(32), c = alea(32), t = Date.now(), ancien = lire(req, 'gescom_c'), avant = lire(req, 'gescom');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE fin<? OR jeton=?').bind(t, avant ? await sha(avant) : ''), // ce navigateur remplace sa connexion d'avant
    env.DB.prepare('DELETE FROM connus WHERE fin<? OR jeton=?').bind(t, ancien ? await sha(ancien) : ''),
    env.DB.prepare('INSERT INTO connus(jeton,user_id,fin) VALUES(?,?,?)').bind(await sha(c), u.id, t + 365 * JOUR),
    env.DB.prepare('INSERT INTO sessions(jeton,user_id,fin,app,cree,vu) VALUES(?,?,?,?,?,?)').bind(await sha(j), u.id, t + DUREE, appareil(req), t, t)]);
  const rep = json({ moi: moi(u), ...plus }, 200, { 'set-cookie': cookie(j, DUREE / 1000) });
  rep.headers.append('set-cookie', `gescom_c=${c}; Path=/api/connexion; HttpOnly; Secure; SameSite=Strict; Max-Age=${365 * 86400}`);
  return rep;
}
// 8 essais ratés bloquent 15 minutes
async function frein(env, cle, max = 8) {
  const e = await env.DB.prepare('SELECT n FROM essais WHERE cle=? AND fin>?').bind(cle, Date.now()).first();
  if (e?.n >= max) throw new Erreur(429, 'Trop d’essais. Réessayez dans 15 minutes.');
}
const rate = (env, cle) => env.DB.batch([
  env.DB.prepare('DELETE FROM essais WHERE fin<=?').bind(Date.now()),
  env.DB.prepare('INSERT INTO essais(cle,n,fin) VALUES(?,1,?) ON CONFLICT(cle) DO UPDATE SET n=n+1, fin=excluded.fin').bind(cle, Date.now() + 9e5)]);
async function secret(cle) {
  if (!CLE.test(cle || '')) throw new Erreur(400, 'Mot de passe incorrect.');
  const sel = alea(16);
  return { sel, hash: await sha(sel + cle) };
}
// Code de secours : 16 signes sans 0/O ni 1/I/L (79 bits). La base n'en garde que l'empreinte.
const SIGNES = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function nouveauCode() {
  let c = '';
  while (c.length < 16) for (const x of crypto.getRandomValues(new Uint8Array(24))) if (x < 248 && c.length < 16) c += SIGNES[x % 31];
  return c.match(/.{4}/g).join('-');
}
const empreinte = (id, code) => sha('secours:' + id + ':' + String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
function identite(b) {
  const login = String(b.login || '').trim().toLowerCase(), nom = String(b.nom || '').trim().slice(0, 60);
  if (!LOGIN.test(login)) throw new Erreur(400, 'Identifiant : 3 à 30 lettres sans accent ou chiffres, sans espace.');
  if (!nom) throw new Erreur(400, 'Entrez le nom.');
  return { login, nom };
}

const R = {
  async 'GET /api/etat'(req, env) {
    return json({ installe: !!(await env.DB.prepare('SELECT 1 x FROM users LIMIT 1').first()) });
  },
  async 'POST /api/installer'(req, env, b, ip) {
    const cle = 'installer|' + ip;
    await frein(env, cle);
    if (!env.CODE_INSTALLATION || !(await egal(b.code || '', env.CODE_INSTALLATION))) { await rate(env, cle); throw new Erreur(403, 'Code d’installation incorrect.'); }
    const { login, nom } = identite(b), s = await secret(b.cle);
    const u = await env.DB.prepare("INSERT INTO users(login,nom,role,sel,hash,cree) SELECT ?,?,'patron',?,?,? WHERE NOT EXISTS(SELECT 1 FROM users) RETURNING *").bind(login, nom, s.sel, s.hash, Date.now()).first();
    if (!u) throw new Erreur(409, 'L’application est déjà installée. Connectez-vous.');
    return ouvrir(req, env, u);
  },
  async 'POST /api/connexion'(req, env, b, ip) {
    const login = String(b.login || '').trim().toLowerCase().slice(0, 30), cle = login + '|' + ip, tous = 'compte|' + login;
    await frein(env, cle);
    const u = await env.DB.prepare(`SELECT *,${SEC} FROM users WHERE login=?`).bind(login).first();
    // Attaque depuis plusieurs connexions : 40 erreurs en tout ferment le compte aux appareils inconnus.
    const c = lire(req, 'gescom_c'), connu = c && u && await env.DB.prepare('SELECT 1 x FROM connus WHERE jeton=? AND user_id=? AND fin>?').bind(await sha(c), u.id, Date.now()).first();
    if (!connu) await frein(env, tous, 40);
    const ok = await egal(await sha((u?.sel || '') + b.cle), u?.hash || 'x');
    if (!u || !ok || !u.actif) { await rate(env, cle); if (!connu) await rate(env, tous); throw new Erreur(403, 'Identifiant ou mot de passe incorrect.'); }
    await env.DB.prepare('DELETE FROM essais WHERE cle=?').bind(cle).run();
    return ouvrir(req, env, u);
  },
  async 'POST /api/deconnexion'(req, env) {
    const u = await session(req, env);
    await env.DB.prepare('DELETE FROM sessions WHERE jeton=?').bind(u.jeton).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  },
  async 'POST /api/motdepasse'(req, env, b) {
    const u = await session(req, env), f = 'mdp|' + u.id;
    await frein(env, f);
    const x = await env.DB.prepare('SELECT sel,hash FROM users WHERE id=?').bind(u.id).first();
    if (!(await egal(await sha(x.sel + b.ancien), x.hash))) { await rate(env, f); throw new Erreur(403, 'Ancien mot de passe incorrect.'); }
    const s = await secret(b.cle);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET sel=?,hash=? WHERE id=?').bind(s.sel, s.hash, u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND jeton<>?').bind(u.id, u.jeton)]);
    return json({ ok: true });
  },
  // Crée ou remplace le code de secours. Il n'est renvoyé qu'une fois.
  // Confirme le mot de passe avant de créer, changer ou retirer le code de sécurité.
  async 'POST /api/verifier'(req, env, b) {
    const u = await patron(req, env), f = 'mdp|' + u.id;
    if (u.dev) throw new Erreur(403, 'Réservé au LEADER-TBK Group.');
    await frein(env, f);
    const x = await env.DB.prepare('SELECT sel,hash FROM users WHERE id=?').bind(u.id).first();
    if (!(await egal(await sha(x.sel + b.cle), x.hash))) { await rate(env, f); throw new Erreur(403, 'Mot de passe incorrect.'); }
    return json({ ok: true });
  },
  async 'POST /api/secours'(req, env, b) {
    const u = await patron(req, env), f = 'mdp|' + u.id;
    await frein(env, f);
    const x = await env.DB.prepare('SELECT sel,hash FROM users WHERE id=?').bind(u.id).first();
    if (!(await egal(await sha(x.sel + b.cle), x.hash))) { await rate(env, f); throw new Erreur(403, 'Mot de passe incorrect.'); }
    const code = nouveauCode();
    await env.DB.prepare('INSERT OR REPLACE INTO secours(user_id,hash,cree) VALUES(?,?,?)').bind(u.id, await empreinte(u.id, code), Date.now()).run();
    return json({ code });
  },
  // Mot de passe oublié : le code sert une fois, un nouveau le remplace, et tous les appareils sont déconnectés.
  async 'POST /api/recuperer'(req, env, b, ip) {
    const login = String(b.login || '').trim().toLowerCase().slice(0, 30), f = 'secours|' + login + '|' + ip;
    await frein(env, f);
    const u = await env.DB.prepare("SELECT users.*,s.hash code FROM users JOIN secours s ON s.user_id=users.id WHERE login=? AND actif=1 AND role='patron'").bind(login).first();
    const donne = await empreinte(u?.id || 0, b.code);
    if (!(await egal(donne, u?.code || 'x'))) { await rate(env, f); throw new Erreur(403, 'Identifiant ou code de secours incorrect.'); }
    const s = await secret(b.cle), code = nouveauCode();
    // Tout ou rien, et seulement si le code n'a pas été utilisé entre-temps
    const [m] = await env.DB.batch([
      env.DB.prepare('UPDATE users SET sel=?,hash=? WHERE id=? AND EXISTS(SELECT 1 FROM secours WHERE user_id=users.id AND hash=?)').bind(s.sel, s.hash, u.id, donne),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM secours WHERE user_id=? AND hash=?)').bind(u.id, u.id, donne),
      env.DB.prepare('UPDATE secours SET hash=?,cree=? WHERE user_id=? AND hash=?').bind(await empreinte(u.id, code), Date.now(), u.id, donne)]);
    if (!m.meta.changes) throw new Erreur(403, 'Identifiant ou code de secours incorrect.');
    await env.DB.prepare("DELETE FROM essais WHERE cle IN (?,?,?)").bind(f, login + '|' + ip, 'mdp|' + u.id).run();
    return ouvrir(req, env, { ...u, sec: 1 }, { code });
  },
  async 'GET /api/equipe'(req, env) {
    await patron(req, env);
    return json({ equipe: (await env.DB.prepare(`SELECT id,nom,login,role,dev,acces,droits,actif,${VENU} venu FROM users ORDER BY id`).all()).results });
  },
  async 'POST /api/equipe'(req, env, b) {
    const p = await patron(req, env);
    // Après la livraison, le développeur ne peut pas se donner un accès de patron.
    if (p.dev && b.role === 'patron' && await env.DB.prepare(`SELECT 1 x FROM users WHERE role='patron' AND dev=0 AND actif=1 AND ${VENU}`).first()) throw new Erreur(403, 'Le LEADER-TBK Group utilise déjà l’application. Lui seul peut créer un autre patron.');
    let choisis = Array.isArray(b.droits) ? droits(b.droits) : null;
    // « Voir toute la gestion » : seul le LEADER-TBK Group le donne ou le retire. Le développeur ne peut pas non plus entrer dans un tel compte.
    if (p.dev) {
      const x = b.action !== 'ajouter' && await env.DB.prepare('SELECT role,droits FROM users WHERE id=?').bind(Number(b.id)).first(), a = !!(x && sesDroits(x)?.includes('voir'));
      if (a && b.action === 'motdepasse') throw new Erreur(403, 'Cette personne voit toute la gestion. Seul le LEADER-TBK Group peut changer son mot de passe.');
      if (choisis) choisis = [...choisis.filter(d => d !== 'voir'), ...(a ? ['voir'] : [])];
    }
    const liste = choisis && JSON.stringify(choisis);
    if (b.action === 'ajouter') {
      const { login, nom } = identite(b), s = await secret(b.cle), [role, dev] = rang(b.role);
      const r = await env.DB.prepare('INSERT INTO users(login,nom,role,dev,acces,droits,sel,hash,cree) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(login) DO NOTHING').bind(login, nom, role, dev, b.acces ? choix(b.acces) : 'tbk', liste, s.sel, s.hash, Date.now()).run();
      if (!r.meta.changes) throw new Erreur(409, 'Cet identifiant existe déjà.');
    } else {
      const id = Number(b.id);
      if (id === p.id) throw new Erreur(400, 'Modifiez votre propre compte dans « Mon compte ».');
      if (p.dev && await env.DB.prepare(`SELECT 1 x FROM users WHERE id=? AND role='patron' AND dev=0 AND ${VENU}`).bind(id).first()) throw new Erreur(403, 'Le développeur ne peut pas modifier ni bloquer le LEADER-TBK Group.');
      const ferme = env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id), oubli = env.DB.prepare('DELETE FROM secours WHERE user_id=?').bind(id);
      if (b.action === 'motdepasse') { const s = await secret(b.cle); await env.DB.batch([env.DB.prepare('UPDATE users SET sel=?,hash=? WHERE id=?').bind(s.sel, s.hash, id), ferme, oubli]); }
      else if (b.action === 'actif') await env.DB.batch([env.DB.prepare('UPDATE users SET actif=? WHERE id=?').bind(b.actif ? 1 : 0, id), ferme, oubli]);
      else if (b.action === 'modifier') {
        const nom = String(b.nom || '').trim().slice(0, 60);
        if (!nom) throw new Erreur(400, 'Entrez le nom.');
        const maj = env.DB.prepare('UPDATE users SET nom=?,role=?,dev=?,acces=COALESCE(?,acces),droits=COALESCE(?,droits) WHERE id=?').bind(nom, ...rang(b.role), b.acces ? choix(b.acces) : null, liste, id);
        await env.DB.batch(rang(b.role)[0] === 'patron' ? [maj] : [maj, oubli]);
      } else throw new Erreur(400, 'Action inconnue.');
    }
    return R['GET /api/equipe'](req, env);
  },
  async 'GET /api/appareils'(req, env) {
    const u = await session(req, env);
    const { results: l } = await env.DB.prepare('SELECT rowid id,app,cree,vu,jeton=? ici FROM sessions WHERE user_id=? AND fin>? ORDER BY ici DESC,vu DESC LIMIT 50').bind(u.jeton, u.id, Date.now()).all();
    return json({ autres: l.filter(x => !x.ici).length, liste: l.map(x => ({ ...x, ici: !!x.ici })) });
  },
  async 'POST /api/appareils'(req, env, b) { // ferme un appareil de ce compte (id), ou tous les autres
    const u = await session(req, env);
    if (b.id) await env.DB.prepare('DELETE FROM sessions WHERE rowid=? AND user_id=? AND jeton<>?').bind(Number(b.id) || 0, u.id, u.jeton).run();
    else await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND jeton<>?').bind(u.id, u.jeton), env.DB.prepare('DELETE FROM connus WHERE user_id=?').bind(u.id)]);
    return R['GET /api/appareils'](req, env);
  },
  // Remise à zéro. Les comptes et les réglages restent. "systeme/raz" prévient les autres appareils.
  async 'POST /api/raz'(req, env, b) {
    const u = await patron(req, env), f = 'mdp|' + u.id;
    if (u.dev && await env.DB.prepare(`SELECT 1 x FROM users WHERE role='patron' AND dev=0 AND actif=1 AND ${VENU}`).first()) throw new Erreur(403, 'Le LEADER-TBK Group utilise déjà l’application. Lui seul peut effacer les données.');
    if (!['ops', 'tout'].includes(b.quoi)) throw new Erreur(400, 'Choisissez ce qu’il faut effacer.');
    await frein(env, f);
    const x = await env.DB.prepare('SELECT sel,hash FROM users WHERE id=?').bind(u.id).first();
    if (!(await egal(await sha(x.sel + b.cle), x.hash))) { await rate(env, f); throw new Erreur(403, 'Mot de passe incorrect.'); }
    const raz = Date.now(), T = TABLES[TOUTES.includes(b.b) ? b.b : 'tbk'];
    await env.DB.batch([
      env.DB.prepare(b.quoi === 'ops' ? `DELETE FROM ${T} WHERE path LIKE 'ops/%'` : `DELETE FROM ${T} WHERE path<>'reglages/boutique' AND path NOT LIKE 'notes/%' AND path NOT LIKE 'perso/%' AND path NOT LIKE 'bud/%'`),
      env.DB.prepare(`UPDATE ${T} SET data=json_remove(data,'$.ex.cl'),pub=json_remove(pub,'$.ex.cl') WHERE path='reglages/boutique'`),
      env.DB.prepare(`INSERT OR REPLACE INTO ${T}(path,data,pub,par,recu) VALUES('systeme/raz',?,NULL,?,?)`).bind(String(raz), u.id, raz)]);
    return json({ raz });
  },
  /* Assistant commercial. Un vendeur (ou le développeur) écrit au LEADER-TBK Group et ne voit que sa conversation.
     Le LEADER-TBK Group choisit la personne (avec), ou écrit à tous les vendeurs (tous). Sans avec : liste des conversations. */
  async 'POST /api/messages'(req, env, b) {
    const u = await session(req, env), pat = estPatron(u), t = Date.now();
    let avec = u.id;
    if (pat) {
      avec = Number(b.avec) || 0;
      if (avec && !(await env.DB.prepare(`SELECT 1 x FROM users WHERE id=? AND ${CONTACT}`).bind(avec).first())) throw new Erreur(404, 'Personne inconnue.');
    }
    if (b.tx !== undefined) {
      const tx = String(b.tx).trim(), cid = String(b.cid || '');
      if (!tx) throw new Erreur(400, 'Écrivez un message.');
      if (tx.length > 1500) throw new Erreur(400, 'Message trop long.');
      if (!/^[A-Za-z0-9_-]{6,40}$/.test(cid)) throw new Erreur(400, 'Message incorrect.');
      if ((await env.DB.prepare('SELECT COUNT(DISTINCT t) n FROM messages WHERE de=? AND t>?').bind(u.id, t - 6e4).first()).n >= 30) throw new Erreur(429, 'Trop de messages. Attendez une minute.');
      const ins = `INSERT INTO messages(cid,avec,de,nom,pat,tx,t) SELECT ?1||':'||id,id,?2,?3,?4,?5,?6 FROM users WHERE `;
      if (pat && b.tous) await env.DB.prepare(ins + "role='vendeur' AND actif=1 ON CONFLICT(cid) DO NOTHING").bind(cid, u.id, u.nom, 1, tx, t).run();
      else if (avec) await env.DB.prepare(ins + 'id=?7 ON CONFLICT(cid) DO NOTHING').bind(u.id + '-' + cid, u.id, u.nom, pat ? 1 : 0, tx, t, avec).run();
      else throw new Erreur(400, 'Choisissez une personne.');
    }
    if (!avec) {
      const { results } = await env.DB.prepare(`SELECT u.id,u.nom,u.role,u.dev,u.acces,u.actif,m.tx,m.t,m.pat,(SELECT COUNT(*) FROM messages x WHERE x.avec=u.id AND x.pat=0 AND x.lu=0) nl
        FROM (SELECT * FROM users WHERE ${CONTACT}) u LEFT JOIN messages m ON m.id=(SELECT MAX(id) FROM messages y WHERE y.avec=u.id) WHERE u.actif=1 OR m.id IS NOT NULL ORDER BY m.id IS NULL, m.id DESC, u.nom`).all();
      return json({ contacts: results });
    }
    const l = (await env.DB.prepare('SELECT id,de,nom,pat,tx,t,lu FROM messages WHERE avec=? ORDER BY id DESC LIMIT 200').bind(avec).all()).results.reverse();
    if (l.some(m => !m.lu && !!m.pat !== pat)) await env.DB.prepare('UPDATE messages SET lu=1 WHERE avec=? AND pat=? AND lu=0 AND id<=?').bind(avec, pat ? 0 : 1, l.at(-1).id).run();
    return json({ messages: l, msg: (await nonLus(env, u, pat).first()).n });
  },
  // Envoie les changements de l'appareil, puis renvoie ce qu'il ne connaît pas encore.
  async 'POST /api/sync'(req, env, b) {
    const u = await session(req, env), refus = {}, envoi = Object.entries(b.envoi || {});
    if (envoi.length > LOT) throw new Erreur(413, 'Trop de données en une fois.');
    // Une ancienne version de l'application n'envoie pas la boutique : c'est TOUBAKA.
    const bout = b.b === undefined ? 'tbk' : String(b.b), ou = acces(u);
    if (!TOUTES.includes(bout)) throw new Erreur(400, 'Boutique inconnue.');
    // Autorisé par le LEADER-TBK Group à tout voir, sans rien changer de plus. Une ancienne version de l'application (avant v5) ne sait pas le faire.
    const v = Number(b.v) || 0, voir = v >= 5 && !!sesDroits(u)?.includes('voir'), moi5 = u => { const m = moi(u); if (v < 5 && m.dr) m.dr = m.dr.filter(d => d !== 'voir'); return m; };
    if (!ou.includes(bout)) return json({ autre: ou[0], moi: moi5(u) });
    const T = TABLES[bout];
    // Le développeur voit tout à la Crémerie, mais pas les prix d'achat ni l'argent de TOUBAKA.
    const qui = bout === 'creme' ? { ...u, dev: 0, maint: !!u.dev } : u, chef = qui.role === 'patron' && !qui.dev;
    // Un appareil qui n'a pas vu la remise à zéro doit d'abord vider sa copie.
    const raz = Number((await env.DB.prepare(`SELECT data FROM ${T} WHERE path='systeme/raz'`).first())?.data || 0);
    if (raz && b.raz === undefined) throw new Erreur(409, 'Mettez l’application à jour.');
    if (Number(b.raz || 0) !== raz) return json({ vider: raz, moi: moi5(u) });
    if (envoi.length) {
      let anciens = {}, couts = {}, prix = {}, reglages = {}, base = [];
      { // le vendeur et le développeur n'envoient pas les prix d'achat : le serveur les ajoute
        const lire = new Set(['reglages/boutique']);
        for (const [p, d] of envoi) { if (d?.k === 'a' || d?.k === 'j' || d?.k === 'z') lire.add('ops/' + d.ref); if (d?.rp) lire.add('ops/' + d.rp); if (chef && !u.dev) continue; if (/^(clients|produits|cat)\//.test(p)) lire.add(p); else if (d?.k === 'm') lire.add('produits/' + d.p); else if (Array.isArray(d?.l)) for (const l of d.l) lire.add('produits/' + l?.p); }
        const { results } = await env.DB.prepare(`SELECT path,data FROM ${T} WHERE path IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...lire])).all();
        for (const [p, d] of envoi) if (p.startsWith('ops/')) anciens[p] = d;
        for (const r of results) { const d = JSON.parse(r.data); anciens[r.path] = d; base.push(r.path); if (r.path === 'reglages/boutique') reglages = d; else if (r.path.startsWith('produits/')) { couts[r.path.slice(9)] = d.pa; prix[r.path.slice(9)] = d; } }
      }
      // Modifications : ce qui est déjà annulé ou remplacé ne peut pas l'être une deuxième fois.
      const docs = [], ops = [], vises = {}, pris = {}, rps = envoi.map(x => x[1]?.rp).filter(x => typeof x === 'string');
      if (rps.length) {
        const { results } = await env.DB.prepare(`SELECT data->>'ref' ref,data->>'rp' rp FROM ${T} WHERE path LIKE 'ops/%' AND data->>'k'='a' AND data->>'ref' IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(rps)).all();
        for (const r of results) if (!pris[r.ref] || r.rp) pris[r.ref] = r.rp || 'annulée';
      }
      for (const r of base) vises[r] = anciens[r];
      for (const [path, d] of envoi) try {
        const { data, pub } = preparer(path, d, { ...qui, droits: sesDroits(u) }, { anciens, couts, prix, reglages, dep: bout === 'tbk', vises, pris });
        if (!path.startsWith('ops/')) { docs.push({ path, par: u.id, data: JSON.stringify(data), pub: pub && JSON.stringify(pub) }); continue; }
        ops.push({ path, par: data.u, data: JSON.stringify(data), pub: pub && JSON.stringify(pub) }); vises[path] ??= data;
        if (data.k === 'a') pris[data.ref] ??= 'annulée';
        if (data.rp) { // l'ancienne version est annulée en même temps : les anciennes applications comptent juste aussi
          const id = path.slice(4), a = JSON.stringify({ k: 'a', t: data.rt, ref: data.rp, rp: id, u: u.id, un: u.nom });
          pris[data.rp] = id; ops.push({ path: path + 'm', par: u.id, data: a, pub: a });
        }
      } catch (e) { if (!(e instanceof Refus)) throw e; refus[path] = e.message; }
      const notes = docs.filter(d => /^(notes|perso|bud)\//.test(d.path)).map(d => d.path);
      if (notes.length) { // personne n'écrit dans le bloc-notes ni dans l'argent personnel d'un autre
        const { results } = await env.DB.prepare(`SELECT path FROM ${T} WHERE par<>? AND path IN (SELECT value FROM json_each(?))`).bind(u.id, JSON.stringify(notes)).all();
        for (const { path } of results) { refus[path] = 'Cette ligne appartient à une autre personne.'; docs.splice(docs.findIndex(d => d.path === path), 1); }
      }
      // Une opération enregistrée n'est jamais modifiée (DO NOTHING) ; un document est remplacé et reçoit un nouveau n.
      const ins = (mot, fin, l) => env.DB.prepare(`INSERT ${mot} INTO ${T}(path,data,pub,par,recu) SELECT value->>'path',value->>'data',value->>'pub',value->>'par',? FROM json_each(?) WHERE true ${fin}`).bind(Date.now(), JSON.stringify(l));
      const lot = [];
      if (docs.length) lot.push(ins('OR REPLACE', '', docs));
      if (ops.length) lot.push(ins('', 'ON CONFLICT(path) DO NOTHING', ops));
      if (lot.length) await env.DB.batch(lot);
    }
    // Une ancienne version de l'application ne connaît pas les employés (v2), les finances ni les notes (v3), la gestion leader (v4), le budget personnel (v6), les lignes de dépenses ajoutées (v7).
    const depuis = Math.max(0, Number(b.depuis) || 0), col = chef || voir ? 'data' : 'pub';
    const pat = estPatron(u);
    // Lignes privées : les notes, la gestion leader, le budget personnel, et les dépenses pour qui n'est pas patron. Seul leur auteur les reçoit.
    const prive = "path LIKE 'notes/%' OR path LIKE 'perso/%' OR path LIKE 'bud/%'" + (chef || voir ? '' : " OR (path LIKE 'ops/%' AND data->>'k'='z')") + (chef || voir || bout !== 'tbk' ? '' : " OR (path LIKE 'ops/%' AND data->>'k'='d' AND data->>'em' IS NULL AND data->>'i' IS NULL) OR (path LIKE 'ops/%' AND data->>'k'='c' AND data->>'ty'='vers')");
    // Un vendeur ne reçoit des ventes des autres que les quantités, pour le stock. Les ventes à crédit restent entières : tous encaissent les dettes.
    const lu = u.role === 'patron' || voir || bout !== 'tbk' ? col : `CASE WHEN path LIKE 'ops/%' AND pub->>'k'='v' AND pub->>'m'<>'cre' AND par<>${Number(u.id)} THEN json_object('k','v','t',pub->>'t','l',(SELECT json_group_array(json_object('p',value->>'p','q',value->>'q','pv',0)) FROM json_each(pub,'$.l'))) ELSE pub END`;
    const [mx, rs, nl] = await env.DB.batch([
      env.DB.prepare(`SELECT COALESCE(MAX(n),0) m FROM ${T}`),
      env.DB.prepare(`SELECT n,path,CASE WHEN ${prive} THEN data ELSE ${lu} END d FROM ${T} WHERE n>? AND (CASE WHEN ${prive} THEN par=? ELSE ${col} IS NOT NULL END) AND path<>'systeme/raz'${v >= 2 ? '' : " AND path NOT LIKE 'emp/%'"}${v >= 3 ? '' : " AND path NOT LIKE 'fin/%' AND path NOT LIKE 'notes/%'"}${v >= 4 ? '' : " AND path NOT LIKE 'perso/%'"}${v >= 6 ? '' : " AND path NOT LIKE 'bud/%'"}${v >= 7 ? '' : " AND path NOT LIKE 'cat/%'"} ORDER BY n LIMIT ${PAGE}`).bind(depuis, u.id),
      nonLus(env, u, pat)]);
    const l = rs.results, encore = l.length === PAGE;
    // Texte assemblé sans relire le JSON : économise le temps de calcul.
    return json(`{"moi":${JSON.stringify(moi5(u))},"refus":${JSON.stringify(refus)},"encore":${encore},"msg":${nl.results[0].n},"n":${encore ? l[l.length - 1].n : Math.max(depuis, mx.results[0].m)},"objets":{${l.map(r => JSON.stringify(r.path) + ':' + r.d).join(',')}}}`,
      200, u.cookie ? { 'set-cookie': u.cookie } : {});
  },
};
const estPatron = u => u.role === 'patron' && !u.dev;
// Une personne qui a une conversation avec le LEADER-TBK Group : vendeur ou développeur
const CONTACT = "NOT (role='patron' AND dev=0)";
const nonLus = (env, u, pat) => pat
  ? env.DB.prepare(`SELECT COUNT(*) n FROM messages WHERE lu=0 AND pat=0 AND avec IN (SELECT id FROM users WHERE ${CONTACT})`)
  : env.DB.prepare('SELECT COUNT(*) n FROM messages WHERE lu=0 AND pat=1 AND avec=?').bind(u.id);
const rang = r => r === 'dev' ? ['patron', 1] : [r === 'patron' ? 'patron' : 'vendeur', 0];
async function patron(req, env) {
  const u = await session(req, env);
  if (u.role !== 'patron') throw new Erreur(403, 'Réservé au LEADER-TBK Group.');
  return u;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), f = Object.hasOwn(R, req.method + ' ' + url.pathname) && R[req.method + ' ' + url.pathname];
    if (!f) return json({ erreur: 'Adresse inconnue.' }, 404);
    try {
      let b = {};
      if (req.method === 'POST') {
        const o = req.headers.get('origin');
        if (o && o !== url.origin) throw new Erreur(403, 'Origine refusée.');
        if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new Erreur(415, 'Format incorrect.');
        if (Number(req.headers.get('content-length') || 0) > 1e6) throw new Erreur(413, 'Trop de données en une fois.');
        try { b = JSON.parse(await req.text()); } catch { throw new Erreur(400, 'Format incorrect.'); }
        if (!b || typeof b !== 'object') throw new Erreur(400, 'Format incorrect.');
      }
      return await f(req, env, b, reseau(req.headers.get('cf-connecting-ip') || 'local'));
    } catch (e) {
      if (e instanceof Erreur) return json({ erreur: e.message }, e.status);
      console.error(JSON.stringify({ route: url.pathname, erreur: String(e?.message || e) }));
      return json({ erreur: 'Erreur du serveur. Réessayez.' }, 500);
    }
  },
};
