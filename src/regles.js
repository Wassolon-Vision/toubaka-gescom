// Nettoyage et droits : décide ce qu'un compte peut écrire, et ce qu'un vendeur peut lire.
const txt = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');
const nb = v => { const n = Number(v); return Number.isFinite(n) && Math.abs(n) < 1e13 ? n : NaN; };
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const pourcent = v => { const n = nb(v); exige(n >= 0 && n <= 1000, 'Pourcentage incorrect'); return n; };
const idOk = v => typeof v === 'string' && ID.test(v);
const exige = (ok, raison) => { if (!ok) throw new Refus(raison); };
export class Refus extends Error {}

// Droits de base d'un vendeur, puis accès en plus : entrées de stock, produits, annuler ses ventes du jour, inventaire et pertes, voir toute la gestion (lecture seule)
const DROITS = ['cre', 'prix', 'enc', 'av', 'dep'], PLUS = ['ent', 'prod', 'ann', 'inv', 'voir'];
export const droits = l => (Array.isArray(l) ? [...DROITS, ...PLUS].filter(x => l.includes(x)) : null);
const jour = t => new Date(t).toISOString().slice(0, 10);
const FONCTIONS = ['mm', 'av', 'aff', 'emp'], MOIS = /^\d{4}-(0[1-9]|1[0-2])$/;
const DOCS = {
  // Ligne ajoutée par le LEADER-TBK Group à la liste des dépenses pendant une saisie. Les vendeurs la voient.
  cat: d => { const o = { nom: txt(d.nom, 40).trim() }; exige(o.nom, 'Ligne de dépense incomplète'); return o; },
  produits: d => {
    const o = { nom: txt(d.nom, 80).trim(), pa: nb(d.pa ?? 0), pv: nb(d.pv), un: txt(d.un, 20) || 'pièce', al: nb(d.al ?? 0), cat: txt(d.cat, 60) };
    const cb = txt(d.cb, 60).trim(); if (cb) o.cb = cb; // code-barres
    exige(o.nom && o.pa >= 0 && o.pv > 0 && o.al >= 0, 'Produit incomplet');
    if (d.pg) { // prix en gros, et quantité à partir de laquelle il s'applique (0 = au choix du vendeur)
      o.pg = nb(d.pg); o.qg = nb(d.qg ?? 0);
      exige(o.pg > 0 && o.pg <= o.pv && o.qg >= 0, 'Prix en gros incorrect');
    }
    if (d.nc) { // vendu aussi au carton : nc pièces par carton, pc prix du carton (vide = nc fois le prix de vente)
      o.nc = nb(d.nc); exige(Number.isInteger(o.nc) && o.nc >= 2, 'Carton incorrect');
      if (d.pc) { o.pc = nb(d.pc); exige(o.pc > 0, 'Prix du carton incorrect'); }
    }
    return o;
  },
  clients: d => {
    const o = { nom: txt(d.nom, 60).trim(), tel: txt(d.tel, 30), adr: txt(d.adr, 120), pl: nb(d.pl ?? 0) };
    if (d.par) { exige(idOk(d.par), 'Parrain incorrect'); o.par = d.par; }
    exige(o.nom && o.pl >= 0, 'Client incomplet');
    return o;
  },
  fourn: d => {
    const o = { nom: txt(d.nom, 60).trim(), tel: txt(d.tel, 30), adr: txt(d.adr, 120) };
    exige(o.nom, 'Fournisseur incomplet');
    return o;
  },
  // Employé. hs = salaire mensuel à partir de chaque mois ; fin = dernier mois travaillé.
  emp: d => {
    const o = { nom: txt(d.nom, 60).trim(), tel: txt(d.tel, 30), poste: txt(d.poste, 60), hs: {} }, l = Object.entries(d.hs || {});
    exige(o.nom && l.length && l.length <= 200 && l.every(([m, v]) => MOIS.test(m) && nb(v) >= 0), 'Employé incomplet');
    for (const [m, v] of l) o.hs[m] = nb(v);
    if (d.fin) { exige(MOIS.test(d.fin), 'Mois incorrect'); o.fin = d.fin; }
    return o;
  },
  // Finances du LEADER-TBK Group. mt = montant du prêt ou cotisation.
  fin: d => {
    const o = { ty: d.ty, nom: txt(d.nom, 60).trim(), mt: nb(d.mt ?? 0) };
    exige(['pret', 'tontine'].includes(o.ty) && o.nom && o.mt > 0, 'Finances : fiche incomplète');
    if (o.ty === 'pret') { // tx = pourcentage d'intérêt, compté une fois sur le montant ; un ancien prêt n'a que son total
      if (d.tx !== undefined) { o.tx = pourcent(d.tx); o.tot = o.mt + Math.round(o.mt * o.tx / 100); } else o.tot = nb(d.tot);
      exige(o.tot >= o.mt, 'Total à rembourser incorrect'); if (DATE.test(d.ech)) o.ech = d.ech;
    }
    if (o.ty === 'tontine') { o.fr = d.fr; o.nb = nb(d.nb); o.deb = d.deb; exige(['j', 's', 'm'].includes(o.fr) && Number.isInteger(o.nb) && o.nb > 0 && o.nb <= 1000 && DATE.test(o.deb), 'Tontine incorrecte'); }
    return o;
  },
  // Gestion leader : argent personnel, sans lien avec le commerce. Privé comme le bloc-notes.
  perso: d => {
    const o = { ty: d.ty, mt: nb(d.mt), d: d.d, mf: txt(d.mf, 80).trim(), t: nb(d.t) };
    exige(['paie', 'autre', 'fin'].includes(o.ty) && o.t > 0 && minuit(o.d) > 0, 'Gestion leader : ligne incorrecte');
    if (d.arch === true) return { ...o, mt: 0, mf: '' }; // supprimée : le montant et le motif sont effacés
    exige(o.mt > 0 && (o.ty === 'paie' || o.mf), 'Gestion leader : montant ou motif manquant');
    if (o.ty === 'paie') { exige(MOIS.test(d.mo), 'Mois incorrect'); o.mo = d.mo; }
    return o;
  },
  /* Budget et épargne du leader : argent personnel, privé comme la gestion leader.
     mois = budget d'un mois : mt total, ep épargne prévue, l lignes { i numéro, n nom, m prévu }.
     dep = dépense notée sur la ligne i ('' = autre), rec = argent reçu sur une ligne du budget de l'année, ep = argent mis de côté (hb : épargné avant, hors budget), ret = retrait de l'épargne. */
  bud: d => {
    if (d.ty === 'an') { // budget d'une année : argent prévu sur chaque ligne, ep = objectif d'épargne
      const o = { ty: 'an', an: d.an, ep: nb(d.ep ?? 0), l: [] };
      exige(/^20\d\d$/.test(o.an) && o.ep >= 0 && Array.isArray(d.l) && d.l.length > 0 && d.l.length <= 60, 'Budget incorrect');
      for (const x of d.l) { const y = { i: x?.i, n: txt(x?.n, 60).trim(), m: nb(x?.m) }; exige(idOk(y.i) && y.n && y.m > 0, 'Ligne du budget incorrecte'); o.l.push(y); }
      exige(new Set(o.l.map(x => x.i)).size === o.l.length && o.ep <= o.l.reduce((s, x) => s + x.m, 0), 'Budget incorrect');
      return o;
    }
    if (d.ty === 'mois') {
      const o = { ty: 'mois', mo: d.mo, mt: nb(d.mt), ep: nb(d.ep ?? 0), l: [] };
      exige(MOIS.test(o.mo) && o.mt > 0 && o.ep >= 0 && Array.isArray(d.l) && d.l.length <= 60, 'Budget incorrect');
      for (const x of d.l) { const y = { i: x?.i, n: txt(x?.n, 60).trim(), m: nb(x?.m) }; exige(idOk(y.i) && y.n && y.m >= 0, 'Ligne du budget incorrecte'); o.l.push(y); }
      exige(new Set(o.l.map(x => x.i)).size === o.l.length && o.l.reduce((s, x) => s + x.m, o.ep) <= o.mt, 'Les lignes dépassent le total du budget');
      return o;
    }
    const o = { ty: d.ty, mt: nb(d.mt), d: d.d, mf: txt(d.mf, 80).trim(), t: nb(d.t) };
    exige(['dep', 'rec', 'ep', 'ret'].includes(o.ty) && o.t > 0 && minuit(o.d) > 0, 'Budget : ligne incorrecte');
    if (d.arch === true) return { ...o, mt: 0, mf: '' };
    exige(o.mt > 0 && (!d.i || idOk(d.i)), 'Budget : montant incorrect');
    if ((o.ty === 'dep' || o.ty === 'rec') && d.i) o.i = d.i;
    if (o.ty === 'ep' && d.an === true) o.an = true; // notée depuis le budget de l'année
    if (o.ty === 'ep' && d.hb === true) o.hb = true;
    return o;
  },
  // Bloc-notes : privé, seul son auteur le reçoit (voir la lecture dans index.js).
  notes: d => {
    const o = { ti: txt(d.ti, 80).trim(), tx: txt(d.tx, 5000), t: nb(d.t) };
    exige(o.t > 0 && (o.ti || o.tx.trim() || d.arch === true), 'Note vide');
    return o;
  },
  reglages: d => {
    const o = { nom: txt(d.nom, 80), tel: txt(d.tel, 60), adr: txt(d.adr, 120), taux: nb(d.taux ?? 0) };
    exige(o.taux >= 0 && o.taux <= 100, 'Pourcentage incorrect');
    o.msg = txt(d.msg, 100); o.sup = txt(d.sup, 30);
    for (const k of ['al', 'pl', 'dj']) if (d[k] !== undefined) { o[k] = nb(d[k]); exige(o[k] >= 0, 'Réglage incorrect'); }
    for (const k of ['cats', 'uns']) if (Array.isArray(d[k])) o[k] = [...new Set(d[k].map(x => txt(x, 40).trim()).filter(Boolean))].slice(0, 40);
    o.non = DROITS.filter(x => d.non?.includes?.(x)); // droits retirés aux vendeurs
    o.cache = FONCTIONS.filter(x => d.cache?.includes?.(x)); // fonctions masquées
    // Code de sécurité demandé avant une vente (v) ou une modification : s sel, h empreinte, d minutes avant de le redemander.
    if (d.sc) { exige(/^[a-z0-9]{8,40}$/.test(d.sc.s) && /^[0-9a-f]{64}$/.test(d.sc.h), 'Code de sécurité incorrect'); o.sc = { s: d.sc.s, h: d.sc.h, v: d.sc.v !== false, d: d.sc.d === 5 ? 5 : 0 }; }
    return o;
  },
};
const DATE = /^\d{4}-\d\d-\d\d$/, JOUR = 864e5;
// Exercices : { d début, f fin, cl: [clôturés : d, f, t date de clôture, b situation ce jour-là] }. Heure de Guinée = UTC.
const minuit = j => { const t = DATE.test(j) ? Date.parse(j + 'T00:00:00Z') : NaN; return t > 0 && new Date(t).toISOString().slice(0, 10) === j ? t : NaN; };
export const cloture = r => { const l = r?.ex?.cl?.at(-1); return l ? minuit(l.f) + JOUR : 0; }; // tout ce qui est avant est en lecture seule
const SITUATION = ['net', 'esp', 'mm', 'ven', 'st', 'k', 'f', 'gk', 'gf'];
function exercice(d, avant, maintenant) {
  const A = avant?.cl || [], N = Array.isArray(d?.cl) ? d.cl : [];
  exige(minuit(d?.d) <= minuit(d?.f), 'Dates de l’exercice incorrectes');
  const memes = Math.min(A.length, N.length);
  exige(Math.abs(N.length - A.length) <= 1 && A.slice(0, memes).every((x, i) => x.d === N[i]?.d && x.f === N[i]?.f), 'Les exercices ont changé sur un autre appareil. Recommencez.');
  const cl = A.slice(0, memes); // les archives gardées sont celles du serveur
  if (N.length > A.length) {
    const x = N.at(-1), b = {};
    exige(avant && x.d === avant.d && x.f === avant.f, 'Les exercices ont changé sur un autre appareil. Recommencez.');
    exige(minuit(x.f) + JOUR <= maintenant, 'Cet exercice n’est pas encore terminé');
    for (const k of SITUATION) { b[k] = nb(x.b?.[k] ?? 0); exige(!Number.isNaN(b[k]), 'Clôture incorrecte'); }
    cl.push({ d: x.d, f: x.f, t: maintenant, b });
  }
  exige(!cl.length || minuit(d.d) === minuit(cl.at(-1).f) + JOUR, 'Le nouvel exercice doit commencer le lendemain de la clôture');
  return { d: d.d, f: d.f, cl };
}
const compte = v => (v === 'mm' ? 'mm' : 'esp');
const OPS = {
  v: d => {
    exige(Array.isArray(d.l) && d.l.length && d.l.length <= 200, 'Vente sans article');
    const l = d.l.map(x => {
      const y = { p: x.p, nm: txt(x.nm, 80), q: nb(x.q), pv: nb(x.pv), pa: nb(x.pa ?? 0) };
      exige(idOk(y.p) && y.q > 0 && y.pv >= 0 && y.pa >= 0, 'Ligne de vente incorrecte');
      if (x.gr) y.gr = true; // vendu au prix en gros
      if (x.ct) { // ct cartons de nc pièces : q et pv restent en pièces
        y.ct = nb(x.ct); y.nc = nb(x.nc);
        exige(Number.isInteger(y.ct) && Number.isInteger(y.nc) && y.ct > 0 && y.nc >= 2 && y.q === y.ct * y.nc, 'Ligne de vente incorrecte');
      }
      return y;
    });
    const o = { n: txt(d.n, 40), m: ['esp', 'mm', 'cre'].includes(d.m) ? d.m : 'autre', c: txt(d.c, 60), tel: txt(d.tel, 30), l };
    if (d.i) { exige(idOk(d.i), 'Client incorrect'); o.i = d.i; }
    if (o.i && d.af) { // affiliation : parrain et pourcentage au moment de la vente
      o.af = d.af; o.tx = nb(d.tx ?? 0);
      exige(idOk(o.af) && o.af !== o.i && o.tx >= 0 && o.tx <= 100, 'Affiliation incorrecte');
    }
    if (o.m === 'cre') {
      o.av = nb(d.av ?? 0); o.am = compte(d.am);
      const total = Math.round(l.reduce((a, x) => a + x.q * x.pv, 0));
      exige(o.i && o.av >= 0 && o.av <= total, 'Vente à crédit incorrecte');
      if (/^\d{4}-\d\d-\d\d$/.test(d.ech)) o.ech = d.ech;
    }
    return o;
  },
  m: d => {
    const o = { p: d.p, ty: d.ty, q: nb(d.q), note: txt(d.note) };
    exige(idOk(d.p) && ['init', 'appro', 'perte', 'inv'].includes(d.ty) && !Number.isNaN(o.q), 'Mouvement incorrect');
    if (d.pa !== undefined) { o.pa = nb(d.pa); exige(o.pa >= 0, 'Prix incorrect'); }
    if (d.ty === 'appro') {
      o.pay = ['esp', 'mm', 'cre', 'hors'].includes(d.pay) ? d.pay : 'hors'; o.av = nb(d.av ?? 0);
      exige(o.q > 0 && o.av >= 0, 'Approvisionnement incorrect');
      if (d.i) { exige(idOk(d.i), 'Fournisseur incorrect'); o.i = d.i; }
    }
    if (d.ty === 'inv' && d.iv) { // inventaire complet : iv son numéro, c compté, th stock au moment du comptage
      o.iv = d.iv; o.c = nb(d.c); o.th = nb(d.th);
      exige(idOk(o.iv) && o.c >= 0 && Math.abs(o.c - o.th - o.q) < 0.01, 'Inventaire incorrect');
    }
    return o;
  },
  r: d => tiers(d, { mt: nb(d.mt), cp: compte(d.cp) }),
  o: d => tiers(d, { mt: nb(d.mt), note: txt(d.note) }),
  // Avance (av) ou reliquat (rq) : mt > 0 mis de côté, mt < 0 rendu, ou déduit de la dette si us.
  e: d => {
    const o = tiers(d, { ty: d.ty, mt: nb(d.mt), cp: d.cp === 'hors' ? 'hors' : compte(d.cp), note: txt(d.note) });
    exige(['av', 'rq'].includes(d.ty), 'Avance ou reliquat incorrect');
    if (d.us) { exige(o.mt < 0, 'Avance ou reliquat incorrect'); o.us = true; }
    return o;
  },
  d: d => {
    const o = { cat: txt(d.cat, 40) || 'Autre', mt: nb(d.mt), note: txt(d.note), cp: compte(d.cp) };
    exige(o.mt > 0, 'Montant incorrect');
    if (d.i) { exige(idOk(d.i), 'Client incorrect'); o.i = d.i; } // commission payée à un parrain
    if (d.em) { salaire(d, o); o.sp = d.sp === 'av' ? 'av' : 'sal'; } // salaire ou avance sur salaire
    return o;
  },
  // Prime (mt > 0) ou retenue (mt < 0) sur un salaire : change ce qui est dû, pas la caisse.
  s: d => {
    const o = { mt: nb(d.mt), note: txt(d.note) };
    exige(!Number.isNaN(o.mt) && o.mt !== 0, 'Montant incorrect');
    return salaire(d, o);
  },
  c: d => {
    const o = { ty: d.ty, mt: nb(d.mt), note: txt(d.note), cp: compte(d.cp) };
    exige(['apport', 'retrait', 'ecart', 'transf', 'vers'].includes(d.ty) && !Number.isNaN(o.mt) && (d.ty !== 'vers' || o.mt > 0), 'Mouvement de caisse incorrect');
    return o;
  },
  // Mouvement de Finances : mt > 0 l'argent arrive, mt < 0 il part. cp = hors : la caisse ne change pas.
  f: d => {
    const o = { i: d.i, mt: nb(d.mt), cp: d.cp === 'hors' ? 'hors' : compte(d.cp), note: txt(d.note) };
    exige(idOk(d.i) && !Number.isNaN(o.mt) && o.mt !== 0, 'Mouvement incorrect');
    if (d.aj) { exige(o.mt > 0, 'Mouvement incorrect'); o.aj = 1; o.tx = pourcent(d.tx); } // prêt augmenté, avec son propre pourcentage
    return o;
  },
  a: d => { exige(idOk(d.ref), 'Annulation incorrecte'); return { ref: d.ref }; },
  // Un vendeur demande de modifier son opération « ref » : o est la nouvelle version. Rien ne change avant l'accord du LEADER-TBK Group.
  z: d => {
    exige(idOk(d.ref) && ['v', 'm', 'r', 'd', 'e', 'c'].includes(d.o?.k), 'Modification impossible : demande incorrecte');
    const o = { k: d.o.k, ...OPS[d.o.k](d.o) }, t = nb(d.o.t);
    delete o.pa; if (o.l) for (const l of o.l) delete l.pa; // le prix d'achat reste celui du serveur
    if (t > 0) o.t = t;
    return { ref: d.ref, o };
  },
  // Décision du LEADER-TBK Group sur une dépense, un versement ou une modification demandés par un vendeur
  j: d => { exige(idOk(d.ref), 'Décision incorrecte'); return { ref: d.ref, ok: d.ok === true }; },
};
function salaire(d, o) {
  exige(idOk(d.em) && MOIS.test(d.mo), 'Salaire incorrect');
  o.em = d.em; o.mo = d.mo;
  return o;
}
function tiers(d, o) {
  exige((d.w === 'k' || d.w === 'f') && idOk(d.i) && !Number.isNaN(o.mt) && o.mt !== 0, 'Opération incorrecte');
  return { w: d.w, i: d.i, ...o };
}

// Renvoie { data, pub }. "ancien" = document déjà en base, "couts" = prix d'achat connus du serveur.
export function preparer(path, d, user, { anciens = {}, couts = {}, prix = {}, reglages = {}, dep = false, vises = {}, pris = {}, maintenant = Date.now() } = {}) {
  const [c, id, reste] = String(path).split('/');
  exige(idOk(id) && reste === undefined && d && typeof d === 'object', 'Enregistrement incorrect');
  // Le développeur gère l'application, mais ne voit ni n'écrit les prix d'achat et l'argent du commerce.
  const patron = user.role === 'patron', dev = patron && !!user.dev, chef = patron && !dev, sien = user.droits || null;
  const interdit = x => !patron && (sien ? !sien.includes(x) : !!reglages.non?.includes(x)), plus = x => !patron && dep && !!sien?.includes(x);
  if (c === 'ops') {
    exige(Object.hasOwn(OPS, d.k), 'Opération inconnue');
    const vise = d.k === 'a' ? anciens['ops/' + d.ref] : d; // opération annulée
    const permisDev = dev && ((d.k === 'a' && vise?.k === 'v') || (vise?.k === 'm' && ['init', 'inv', 'perte'].includes(vise.ty)));
    const permisPlus = d.k === 'm' ? (d.ty === 'appro' && plus('ent')) || (d.ty === 'init' && d.q > 0 && plus('ent') && plus('prod')) || ((d.ty === 'inv' || (d.ty === 'perte' && d.q < 0)) && plus('inv'))
      : d.k === 'a' && plus('ann') && vise?.k === 'v' && (vise.u ?? user.id) === user.id && jour(vise.t) === jour(nb(d.t) || 0) && maintenant - d.t < 1728e5; // sa vente, le jour même (2 jours pour envoyer sans internet)
    // Modification : la nouvelle version (rp = numéro de l'ancienne, rt = heure) remplace l'ancienne, qui reste en base.
    const av = d.rp ? vises['ops/' + d.rp] : null, rt = nb(d.rt);
    if (d.rp) {
      exige(av && d.rp !== id && av.k === d.k && !av.us && d.k !== 'a' && d.k !== 'j' && ['ty', 'p', 'w', 'em'].every(x => av[x] === d[x]), 'Modification impossible : cette opération est introuvable');
      exige(!pris[d.rp] || pris[d.rp] === id, 'Modification impossible : cette opération est déjà annulée ou modifiée');
      exige(rt > 0 && rt < maintenant + 864e5, 'Date incorrecte : vérifiez l’heure du téléphone');
      exige(chef || (dev && (av.k === 'v' || (av.k === 'm' && av.ty !== 'appro')))
, 'Modification impossible : le LEADER-TBK Group doit la valider');
      exige(av.t >= cloture(reglages), 'Exercice clôturé : cette opération ne peut plus changer');
    } else if (d.k === 'z') {
      const de = vises['ops/' + d.ref];
      exige(!patron && de && de.u === user.id && !de.us && !de.em && ['k', 'ty', 'p', 'w'].every(x => de[x] === d.o?.[x]) && (de.k === 'v' || de.k === 'm' || de.i === d.o.i) && (de.k !== 'c' || de.ty === 'vers'), 'Modification impossible : ce n’est pas votre opération');
      exige(de.t >= cloture(reglages), 'Exercice clôturé : cette opération ne peut plus changer');
    } else if (!chef && !permisDev && !permisPlus) exige(d.k === 'v' || (d.k === 'r' && d.w === 'k' && d.mt > 0)
      || (dep && d.k === 'd' && !d.em && !d.i) // dépense du commerce : son auteur la voit, pas les autres vendeurs
      || (dep && d.k === 'c' && d.ty === 'vers') // argent remis au LEADER-TBK Group
      || (d.k === 'e' && d.w === 'k' && (d.us ? d.mt < 0 : d.mt > 0 && d.cp !== 'hors')), 'Réservé au LEADER-TBK Group');
    exige(!(d.k === 'r' && interdit('enc')) && !(d.k === 'e' && !d.us && interdit('av')) && !(d.k === 'd' && interdit('dep')), 'Le LEADER-TBK Group a retiré ce droit aux vendeurs');
    const t = nb(d.t);
    exige(t > 0 && t < maintenant + 864e5, 'Date incorrecte : vérifiez l’heure du téléphone');
    const clos = cloture(reglages);
    exige(!(clos && (d.k === 'a' || (d.k === 'j' && d.ok === true)) && anciens['ops/' + d.ref]?.t < clos), 'Exercice clôturé : cette opération ne peut plus changer');
    const o = { k: d.k, t, ...OPS[d.k](d), u: user.id, un: user.nom };
    if (av) { o.u = av.u; o.un = av.un; o.rp = d.rp; o.rt = rt; o.ru = user.id; o.rn = user.nom; if (idOk(d.dm)) o.dm = d.dm; if (chef && av.vp && d.vp) o.vp = 1; if (dep) o.t = av.t; } // elle garde son auteur et sa date
    if (o.t < clos) { o.t = clos; o.tr = t; } // arrivée après la clôture (appareil sans internet) : comptée au début du nouvel exercice
    // Hors LEADER-TBK Group, chacun a sa propre caisse (cv) : ses dépenses et ses versements en espèces attendent une décision.
    if (av ? av.cv : !chef && dep) { o.cv = 1; if (o.k === 'd' || o.k === 'c') o.cp = 'esp'; }
    if (!chef && o.k === 'v') for (const l of o.l) l.pa = Number(av?.l.find(x => x.p === l.p)?.pa ?? couts[l.p]) || 0;
    if (!chef && o.k === 'm') { delete o.pa; if (av) { if (av.pa !== undefined) o.pa = av.pa; } else if (o.ty !== 'init') o.pa = Number(couts[o.p]) || 0; }
    if (!chef && o.ty === 'appro') { o.pay = 'hors'; o.av = 0; delete o.i; o.vp = 1; } // le LEADER-TBK Group complète le prix d'achat
    // La marchandise est déjà partie : une vente hors droits est gardée, mais signalée au LEADER-TBK Group.
    if (o.k === 'v') {
      const hd = [];
      if (interdit('cre') && o.m === 'cre') hd.push('cre');
      const juste = (l, x) => !x || (l.ct ? l.nc === x.nc && Math.abs(l.pv * l.nc - (x.pc || x.nc * x.pv)) < 0.01 : l.pv === x.pv) || !l.ct && (x.pg > 0 && l.pv === x.pg && l.q >= (x.qg || 0));
      if (interdit('prix') && !o.l.every(l => juste(l, prix[l.p]) || av?.l.some(x => x.p === l.p && x.pv === l.pv))) hd.push('prix');
      if (hd.length) o.hd = hd;
    }
    return { data: o, pub: vueVendeur(o) };
  }
  exige(Object.hasOwn(DOCS, c) && (c !== 'reglages' || id === 'boutique'), 'Enregistrement inconnu');
  if (!chef) exige(c === 'clients' || c === 'notes' || (dev && (c === 'produits' || c === 'reglages')) || (c === 'produits' && plus('prod')) || (c === 'cat' && dev), 'Réservé au LEADER-TBK Group');
  exige((c !== 'perso' && c !== 'bud') || (chef && dep), 'Réservé au LEADER-TBK Group');
  const ancien = anciens[path];
  const o = DOCS[c](d);
  if (c === 'reglages' && (dev || user.maint)) { delete o.sc; if (ancien?.sc) o.sc = ancien.sc; } // seul le LEADER-TBK Group change le code de sécurité
  if (c === 'reglages') { // les exercices changent seulement sur demande (exm) du LEADER-TBK Group, jamais par une ancienne copie des réglages
    if (ancien?.ex) o.ex = ancien.ex;
    if (d.exm && chef && !user.maint) o.ex = exercice(d.ex, ancien?.ex, maintenant);
  }
  if (!chef && c === 'produits') o.pa = Number(ancien?.pa) || 0;
  if (d.arch === true) o.arch = true;
  if (!patron && c === 'produits') { delete o.arch; if (ancien?.arch) o.arch = true; } // un vendeur ne retire pas un produit
  if (!patron && c === 'clients') { // un vendeur ne touche ni au plafond de crédit, ni au parrain, ni à l'archivage
    o.pl = (ancien ? ancien.pl : reglages.pl) || 0; delete o.arch; delete o.par;
    if (ancien?.par) o.par = ancien.par;
    if (ancien?.arch) o.arch = true;
  }
  let pub = o;
  if (c === 'fourn' || c === 'emp' || c === 'fin' || c === 'notes' || c === 'perso' || c === 'bud') pub = null;
  if (o.ex) pub = { ...o, ex: { ...o.ex, cl: (o.ex.cl || []).map(({ b, ...x }) => x) } };
  if (c === 'produits') { pub = { ...o }; delete pub.pa; }
  return { data: o, pub };
}
function vueVendeur(o) {
  if (o.k === 'v') return { ...o, l: o.l.map(({ pa, ...l }) => l) };
  if (o.k === 'm') return { k: 'm', t: o.t, p: o.p, ty: o.ty, q: o.q, ...(o.iv ? { iv: o.iv, c: o.c, th: o.th, un: o.un } : {}), ...(o.cv ? { cv: 1, u: o.u, un: o.un, note: o.note } : {}), ...(o.rp ? { rp: o.rp, rt: o.rt, rn: o.rn, dm: o.dm } : {}) };
  if (o.k === 'a' || o.k === 'j') return o;
  if ((o.k === 'r' || o.k === 'o' || o.k === 'e') && o.w === 'k') return o;
  return null;
}
