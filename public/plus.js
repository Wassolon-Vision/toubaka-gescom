// Lecture des codes-barres et impression des tickets. Chargé avant app.js, qui lui donne dire et memo.

/* ---- Code-barres ---- */
// Un code UPC (12 chiffres) est parfois lu avec un 0 devant : on garde toujours la même forme.
const codeB = s => String(s ?? '').replace(/\s/g, '').slice(0, 60).replace(/^0(\d{12})$/, '$1');
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];
let lecteurB = null, camera = null;
async function lecteur() {
  if ('BarcodeDetector' in window) try {
    const f = (await BarcodeDetector.getSupportedFormats()).filter(x => FORMATS.includes(x));
    if (f.includes('ean_13')) { const d = new BarcodeDetector({ formats: f }); return async v => (await d.detect(v))[0]?.rawValue; }
  } catch { /* lecture intégrée absente : on utilise la bibliothèque */ }
  if (!window.ZXing) await new Promise((o, n) => { const s = document.createElement('script'); s.src = '/zxing.js'; s.onload = o; s.onerror = n; document.head.append(s); });
  const Z = ZXing, F = Z.BarcodeFormat, r = new Z.MultiFormatReader(), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  r.setHints(new Map([[Z.DecodeHintType.TRY_HARDER, true], [Z.DecodeHintType.POSSIBLE_FORMATS, FORMATS.map(f => F[f.toUpperCase()])]]));
  return async v => {
    const k = Math.min(1, 960 / v.videoWidth); c.width = v.videoWidth * k; c.height = v.videoHeight * k; x.drawImage(v, 0, 0, c.width, c.height);
    try { return r.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c)))).getText(); } catch { return null; }
  };
}
function stopScan() { const c = camera; camera = null; if (c) { c.fini = true; c.flux?.getTracks().forEach(t => t.stop()); c.el.innerHTML = ''; } }
function bip() {
  navigator.vibrate?.(70);
  try { const a = bip.a ??= new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 1150; g.gain.value = .12; o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + .09); } catch { /* pas de son */ }
}
// Affiche la caméra dans "el" et appelle "sur(code)" une fois par passage de l'article.
async function scanner(el, sur) {
  stopScan(); const c = camera = { el };
  el.innerHTML = '<div class="cam"><video playsinline muted></video></div><p class="mut">Placez le code-barres au milieu, bien éclairé.</p>';
  const v = el.querySelector('video');
  try {
    if (!navigator.mediaDevices) throw new Error();
    const flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
    if (c.fini) return flux.getTracks().forEach(t => t.stop());
    c.flux = flux; v.srcObject = flux; await v.play(); lecteurB ??= await lecteur();
  } catch (e) {
    if (c.fini) return; stopScan();
    el.innerHTML = `<p class="to">${e.name === 'NotAllowedError' ? 'La caméra est bloquée. Autorisez-la pour ce site dans les paramètres du navigateur.' : 'Aucune caméra utilisable sur cet appareil.'} Vous pouvez aussi écrire les chiffres du code.</p>`; return;
  }
  let vu = '', quand = 0;
  while (!c.fini) {
    let r = null; try { r = codeB(await lecteurB(v)); } catch { /* image pas encore prête */ }
    if (c.fini) return;
    // L'article doit sortir de l'image avant de compter une deuxième fois
    if (r) { if (r !== vu || Date.now() - quand > 1200) { vu = r; quand = Date.now(); bip(); sur(r); } quand = Date.now(); }
    await new Promise(o => setTimeout(o, 110));
  }
}

/* ---- Impression ----
   Le ticket est une image noir et blanc : les accents et le logo sortent bien sur toutes les imprimantes. */
const largeur = () => (memo('papier') === '80' ? 80 : 58);
// Lignes : {s, r (à droite), c (centré), g (gras), z (taille)} ou '-' pour un trait
async function ticket(lignes) {
  const W = largeur() === 80 ? 576 : 384, police = l => `${l.g ? 700 : 500} ${l.z || 24}px "Work Sans",sans-serif`;
  await Promise.all(['500 24px "Work Sans"', '600 24px "Work Sans"'].map(f => document.fonts.load(f).catch(() => 0)));
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }), R = []; let y = 96;
  for (const l of lignes) {
    if (l === '-') { R.push({ y: y + 10 }); y += 22; continue; }
    x.font = police(l); const h = Math.round((l.z || 24) * 1.28), d = l.r ? x.measureText(l.r).width + 14 : 0, T = ['']; let max = W - d;
    for (let m of String(l.s).split(' ')) {
      const essai = T.at(-1) ? T.at(-1) + ' ' + m : m;
      if (x.measureText(essai).width <= max) { T[T.length - 1] = essai; continue; }
      if (T.at(-1)) T.push('');
      while (x.measureText(m).width > max && m.length > 1) { let n = m.length; while (n > 1 && x.measureText(m.slice(0, n)).width > max) n--; T[T.length - 1] = m.slice(0, n); m = m.slice(n); T.push(''); }
      T[T.length - 1] = m;
    }
    T.forEach((s, i) => { R.push({ y: y + h * .8, l, s, r: i ? '' : l.r }); y += h; });
  }
  c.width = W; c.height = y + 8; x.fillStyle = '#fff'; x.fillRect(0, 0, W, c.height); x.fillStyle = '#000';
  try { const i = new Image(); i.src = '/logo.png'; await i.decode(); x.drawImage(i, W / 2 - 44, 0, 88, 88); } catch { /* ticket sans logo */ }
  for (const o of R) {
    if (!o.l) { x.fillRect(0, o.y, W, 2); continue; }
    x.font = police(o.l); x.textAlign = o.l.c ? 'center' : 'left'; x.fillText(o.s, o.l.c ? W / 2 : 0, o.y);
    if (o.r) { x.textAlign = 'right'; x.fillText(o.r, W, o.y); }
  }
  return c;
}
// Image vers les commandes ESC/POS des imprimantes de tickets (GS v 0, par bandes de 48 lignes)
function escpos(c) {
  const W = c.width / 8, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, out = [0x1b, 0x40];
  for (let y0 = 0; y0 < c.height; y0 += 48) {
    const H = Math.min(48, c.height - y0); out.push(0x1d, 0x76, 0x30, 0, W & 255, W >> 8, H, 0);
    for (let y = y0; y < y0 + H; y++) for (let b = 0; b < W; b++) {
      let o = 0; for (let k = 0; k < 8; k++) { const i = (y * c.width + b * 8 + k) * 4; if (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11 < 150) o |= 128 >> k; }
      out.push(o);
    }
  }
  out.push(0x1b, 0x64, 4, 0x1d, 0x56, 0x42, 0); // avance le papier, puis coupe si l'imprimante sait le faire
  return new Uint8Array(out);
}
let portS = null, carB = null;
const choisirS = async () => (portS = await navigator.serial.requestPort());
async function parSerie(o) { // imprimante jumelée (Bluetooth classique) ou branchée en USB-série
  portS ??= (await navigator.serial.getPorts())[0] || await choisirS();
  try { await portS.open({ baudRate: 9600 }); } catch (e) { if (e.name !== 'InvalidStateError') { portS = null; throw e; } }
  const w = portS.writable.getWriter();
  try { for (let i = 0; i < o.length; i += 512) await w.write(o.slice(i, i + 512)); } finally { w.releaseLock(); }
  await new Promise(r => setTimeout(r, 600)); await portS.close().catch(() => 0);
}
const BLE = [0x18f0, 0xff00, 0xffe0, 0xfff0, 0xfee7, '49535343-fe7d-4ae5-8fa9-9fafd205e455', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '6e400001-b5a3-f393-e0a9-e50e24dcca9e'];
async function choisirB() {
  const a = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE });
  const s = await a.gatt.connect(); carB = null;
  for (const v of await s.getPrimaryServices()) for (const k of await v.getCharacteristics()) if (!carB && (k.properties.writeWithoutResponse || k.properties.write)) carB = k;
  if (!carB) throw new Error('incompatible');
}
async function parBle(o) {
  if (!carB) await choisirB(); else if (!carB.service.device.gatt.connected) { const u = carB.uuid, s = carB.service.uuid; carB = await (await (await carB.service.device.gatt.connect()).getPrimaryService(s)).getCharacteristic(u); }
  const sans = carB.properties.writeWithoutResponse; let pas = 180;
  for (let i = 0; i < o.length;) {
    const m = o.slice(i, i + pas);
    try { await (sans ? carB.writeValueWithoutResponse(m) : carB.writeValueWithResponse(m)); i += pas; } catch (e) { if (pas === 20) throw e; pas = 20; }
    if (sans) await new Promise(r => setTimeout(r, pas === 20 ? 6 : 22));
  }
}
async function parSysteme(c) {
  document.getElementById('papier')?.remove();
  const mm = largeur(), p = document.createElement('div'), i = new Image(), s = document.createElement('style'); p.id = 'papier';
  s.textContent = `@page{size:${mm}mm ${Math.ceil(c.height / c.width * mm) + 4}mm;margin:0}`; i.src = c.toDataURL(); i.style.width = mm - 2 + 'mm'; p.append(s, i);
  await i.decode(); document.body.append(p); addEventListener('afterprint', () => p.remove(), { once: true }); window.print();
}
const MOYENS = () => ({ ...(navigator.serial ? { bt: 'Bluetooth' } : {}), ...(navigator.bluetooth ? { ble: 'Bluetooth (méthode 2)' } : {}), sys: 'Impression de l’appareil' });
const moyen = () => (MOYENS()[memo('moyen')] ? memo('moyen') : 'sys');
let imprime = false;
async function imprimer(lignes) {
  if (imprime) return dire('Une impression est déjà en cours.'); imprime = true;
  try {
    const m = moyen(), c = await ticket(lignes);
    if (m === 'sys') return await parSysteme(c);
    dire('Impression en cours…'); await (m === 'bt' ? parSerie : parBle)(escpos(c)); dire('Ticket envoyé à l’imprimante.');
  } catch (e) {
    dire(e.name === 'NotFoundError' ? 'Aucune imprimante choisie.' : e.message === 'incompatible' ? 'Cet appareil n’est pas une imprimante compatible.' : 'Impression impossible. Vérifiez que l’imprimante est allumée, proche et jumelée.');
  } finally { imprime = false; }
}
