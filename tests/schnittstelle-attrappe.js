// Nachbau der Kronenwelt-Schnittstelle für Tests: echter Code aus apps-script/Code.gs,
// aber mit nachgestellter Tabelle und nachgestellten Google-Diensten (Sheets, Mail, Sperre).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const KOPF = ['Datum', 'Uhrzeit', 'Bestellnr.', 'Variante', 'Farbe', 'Grösse', 'Personalisierung',
  'Preis (€)', 'Zahlung', 'Kundenname', 'E-Mail', 'Lieferadresse'];

// Ein nachgestelltes Tabellenblatt. geld = Zahlen werden wie Preise angezeigt ("17,00 €")
// kaputt = true oder eine Funktion (z. B. () => liste.includes('Serienliste')), damit ein Test das Blatt später „reparieren“ kann
// sperre = { pruefen, gehalten } → schreiben ohne gehaltene Sperre wirft (findet Aktionen, die ohne LockService schreiben)
function blattAttrappe(daten, geld, kaputt, sperre) {
  // zeile = erste geschriebene Zeile; die Kopfzeile (Zeile 1) darf auch beim Lesen entstehen
  const pruefe = zeile => {
    if (typeof kaputt === 'function' ? kaputt() : kaputt) throw new Error('Blatt gesperrt');
    if (sperre && sperre.pruefen && !sperre.gehalten && zeile !== 1) throw new Error('ohne Sperre geschrieben');
  };
  const anzeige = x => typeof x === 'number' ? (geld ? x.toFixed(2).replace('.', ',') + ' €' : String(x)) : String(x == null ? '' : x);
  const zelle = (r, c) => (daten[r - 1] || [])[c - 1];
  const setze = (r, c, v) => { while (daten.length < r) daten.push([]); const z = daten[r - 1]; while (z.length < c) z.push(''); z[c - 1] = v; };
  const block = (r, c, h, w, f) => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => f(zelle(r + i, c + j))));
  return {
    getLastRow: () => daten.length,
    getLastColumn: () => Math.max(0, ...daten.map(z => { let n = z.length; while (n && (z[n - 1] === '' || z[n - 1] == null)) n--; return n; })),
    appendRow: r => { pruefe(daten.length + 1); daten.push(r.slice()); },
    setFrozenRows() {},
    getRange: (r, c, h = 1, w = 1) => ({
      getDisplayValues: () => block(r, c, h, w, anzeige),
      getValues: () => block(r, c, h, w, x => x == null ? '' : x),
      getDisplayValue: () => anzeige(zelle(r, c)),
      setValue: v => { pruefe(r); setze(r, c, v); },
      setValues: vs => { pruefe(r); vs.forEach((z, i) => z.forEach((v, j) => setze(r + i, c + j, v))); },
      // wie in Sheets: Inhalt leeren; leere Zeilen am Ende zählen nicht für getLastRow
      clearContent: () => { pruefe(r); for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) if (daten[r - 1 + i]) setze(r + i, c + j, '');
        while (daten.length && daten[daten.length - 1].every(x => x === '' || x == null)) daten.pop(); },
      setBackground() {}, setNumberFormat() {}, setFontColor() {}, setFontWeight() {}
    })
  };
}

// zeilen = Werte wie in der Tabelle (Preis als Zahl); kopf = Kopfzeile (Standard: die 12 alten Spalten)
// blaetter = weitere Blätter { Name: [Zeilen inkl. Kopf] }, z. B. Lagerbewegungen; kaputt = Blätter, in die nicht geschrieben werden kann
function umgebung(zeilen, schluessel = 'GEHEIM123', { kopf = KOPF, blaetter = {}, kaputt = [], sperrePruefen = true, paypal = null, eigenschaften = {}, katalogText = null, serienliste = null, github = null, cloudinary = false, etsy = null, drive = null } = {}) {
  // drive = { dateien: ['Rechnung R-01271.pdf', …], unter: { '2025': ['…'] } } → PAPIERKRAM_ORDNER ist gesetzt
  // github = { dateien: { 'katalog.json': '…' } } → GITHUB_TOKEN ist gesetzt; cloudinary: true → CLOUDINARY_KEY/SECRET gesetzt
  // etsy = { receipts: [Etsy-Bestellungen], listings: [Etsy-Artikel], shop: 4711, falsch: true (Anmeldung scheitert), abgelaufen: true (Zugriffs-Token ungültig) }
  //        deutsch: { Etsy-Nr.: deutscher Titel } → Antwort auf /listings/<Nr.>?language=de, sonst 404
  //        → ETSY_KEYSTRING/ETSY_SECRET sind gesetzt; etsy.tokenAbrufe zählt die Token-Anfragen
  //        zweiter Shop: etsy.zwei = { receipts, listings, shop: 4712 } → ETSY2_KEYSTRING/ETSY2_SECRET sind gesetzt
  // paypal = { orders: { ID: PayPal-Antwort }, falsch: true (Anmeldung scheitert) } → PAYPAL_CLIENT_ID/SECRET sind gesetzt
  // serienliste = Zeilen von Saras GPSR-Liste (inkl. Kopf) → eigene Tabelle, SERIENLISTE_ID ist gesetzt
  const props = Object.assign({ ADMIN_SCHLUESSEL: schluessel }, paypal ? { PAYPAL_CLIENT_ID: 'CID', PAYPAL_SECRET: 'GEHEIM' } : {},
    serienliste ? { SERIENLISTE_ID: 'SERIEN-ID' } : {}, github ? { GITHUB_TOKEN: 'GH-TOKEN' } : {},
    cloudinary ? { CLOUDINARY_KEY: 'CL-KEY', CLOUDINARY_SECRET: 'CL-SECRET' } : {},
    etsy ? { ETSY_KEYSTRING: 'ETSY-KEY', ETSY_SECRET: 'ETSY-SECRET' } : {},
    etsy && etsy.zwei ? { ETSY2_KEYSTRING: 'ETSY2-KEY', ETSY2_SECRET: 'ETSY2-SECRET' } : {},
    drive && !drive.name ? { PAPIERKRAM_ORDNER: 'https://drive.google.com/drive/folders/PK-ORDNER-1234?usp=sharing' } : {}, eigenschaften);
  const iter = l => { let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; };
  const ordnerAttrappe = (name, dateien, unter = {}) => ({
    getName: () => name,
    searchFiles: q => { const t = /title contains "([^"]+)"/.exec(q)[1];
      return iter(dateien.filter(d => d.includes(t)).map(d => ({ getName: () => d, getUrl: () => 'https://drive.google.com/file/d/' + encodeURIComponent(d) }))); },
    getFilesByType: () => iter(dateien.filter(d => d.endsWith('.pdf'))),
    getFolders: () => iter(Object.keys(unter).map(n => ordnerAttrappe(n, unter[n])))
  });
  if (etsy) etsy.tokenAbrufe = [];
  const gh = github ? { dateien: Object.assign({}, github.dateien || {}), gespeichert: [], falsch: !!github.falsch } : null;
  const serienDaten = serienliste ? serienliste.map(z => z.slice()) : null;
  // LockService: zählt, wie oft gesperrt wurde; mit sperrePruefen wirft jedes Schreiben ohne gehaltene Sperre
  const sperre = { pruefen: sperrePruefen, gehalten: false, anzahl: 0 };
  const serienSheet = serienDaten ? blattAttrappe(serienDaten, false, () => kaputt.includes('Serienliste'), sperre) : null;
  const abrufe = [];
  const KATALOG_TEXT = katalogText || fs.readFileSync(path.join(__dirname, '..', 'katalog.json'), 'utf8');
  const cache = {};
  const antwortVon = (code, obj) => ({ getResponseCode: () => code, getContentText: () => typeof obj === 'string' ? obj : JSON.stringify(obj) });
  const fetchAttrappe = (url, opt = {}) => {
    abrufe.push({ url, opt });
    if (url === 'https://kronenwelt.de/katalog.json') return antwortVon(200, KATALOG_TEXT);
    const g = /^https:\/\/api\.github\.com\/repos\/wpeterchwarz-collab\/kronenwelt\.de\/(contents\/(.+)|commits\?.*)$/.exec(url);
    if (g) {
      if (!gh || gh.falsch || opt.headers.Authorization !== 'Bearer GH-TOKEN') return antwortVon(401, { message: 'Bad credentials' });
      if (!g[2]) return antwortVon(200, [{ commit: { message: 'Admin: Preise aktualisiert\n\nmehr', author: { date: '2026-11-13T10:00:00Z' } } }]);
      const datei = g[2];
      if ((opt.method || 'get') === 'put') {
        const body = JSON.parse(opt.payload);
        if (gh.dateien[datei] != null && body.sha !== 'sha-' + datei) return antwortVon(409, { message: 'sha does not match' });
        gh.dateien[datei] = Buffer.from(body.content, 'base64').toString('utf8');
        gh.gespeichert.push({ datei, nachricht: body.message, inhalt: gh.dateien[datei] });
        return antwortVon(200, { content: { sha: 'neu' } });
      }
      if (gh.dateien[datei] == null) return antwortVon(404, { message: 'Not Found' });
      const b64 = Buffer.from(gh.dateien[datei], 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');   // GitHub bricht Base64 um
      return antwortVon(200, { content: b64, sha: 'sha-' + datei });
    }
    if (url.startsWith('https://api.etsy.com/v3/')) {
      const zweit = !!(etsy && etsy.zwei) && opt.headers['x-api-key'] === 'ETSY2-KEY:ETSY2-SECRET';
      if (!etsy || (opt.headers['x-api-key'] !== 'ETSY-KEY:ETSY-SECRET' && !zweit)) return antwortVon(401, { error: 'invalid_api_key' });
      const quelle = zweit ? etsy.zwei : etsy;
      const shopNr = zweit ? (etsy.zwei.shop || 4712) : (etsy.shop === undefined ? 4711 : etsy.shop);
      const pfad = url.slice('https://api.etsy.com/v3'.length);
      if (pfad === '/public/oauth/token') {
        etsy.tokenAbrufe.push(opt.payload);
        if (etsy.falsch) return antwortVon(400, { error: 'invalid_grant', error_description: 'code has expired' });
        const n = etsy.tokenAbrufe.length;
        return antwortVon(200, { access_token: 'ETSY-AT-' + n, refresh_token: 'ETSY-RT-' + n, expires_in: 3600, token_type: 'Bearer' });
      }
      if (!/^Bearer ETSY-AT-\d+$/.test(opt.headers.Authorization || '') || etsy.abgelaufen) return antwortVon(401, { error: 'invalid_token' });
      if (pfad === '/application/users/me') return antwortVon(200, { user_id: zweit ? 2 : 1, shop_id: shopNr });
      if (pfad === '/application/shops/' + shopNr) return antwortVon(200, { shop_id: shopNr, shop_name: zweit ? 'Sternenstaubhandmade' : 'MilasKronenwelt' });
      const m = /^\/application\/shops\/(?:4711|4712)\/receipts\?was_paid=true&min_created=(\d+)&limit=100&offset=(\d+)$/.exec(pfad);
      if (m) {
        const alle = (quelle.receipts || []).filter(r => (r.created_timestamp || 0) >= Number(m[1]));
        return antwortVon(200, { count: alle.length, results: alle.slice(Number(m[2]), Number(m[2]) + (etsy.seite || 100)) });
      }
      const l = /^\/application\/shops\/(?:4711|4712)\/listings\/active\?limit=100&offset=(\d+)$/.exec(pfad);
      if (l) {
        const alle = quelle.listings || [];
        return antwortVon(200, { count: alle.length, results: alle.slice(Number(l[1]), Number(l[1]) + (etsy.seite || 100)) });
      }
      const t = /^\/application\/listings\/(\d+)\?language=de$/.exec(pfad);
      if (t && (quelle.deutsch || {})[t[1]]) return antwortVon(200, { listing_id: Number(t[1]), title: quelle.deutsch[t[1]] });
      return antwortVon(404, { error: 'not found' });
    }
    if (/\/v1\/oauth2\/token$/.test(url)) return paypal && !paypal.falsch ? antwortVon(200, { access_token: 'TOKEN', expires_in: 32400 }) : antwortVon(401, { error: 'invalid_client' });
    const m = /\/v2\/checkout\/orders\/([^/]+)$/.exec(url);
    if (m) {
      if (opt.headers.Authorization !== 'Bearer TOKEN') return antwortVon(401, {});
      const o = paypal && paypal.orders && paypal.orders[decodeURIComponent(m[1])];
      return o ? antwortVon(200, o) : antwortVon(404, { name: 'RESOURCE_NOT_FOUND' });
    }
    throw new Error('Unerwarteter Abruf: ' + url);
  };
  const daten = [kopf.slice(), ...zeilen.map(z => z.slice())];
  const mails = [];
  const tabellen = { Bestellungen: daten };
  Object.keys(blaetter).forEach(n => { tabellen[n] = blaetter[n].map(z => z.slice()); });
  const sheets = {};
  const holen = n => tabellen[n] ? (sheets[n] = sheets[n] || blattAttrappe(tabellen[n], n === 'Bestellungen', () => kaputt.includes(n), sperre)) : null;
  const ss = {
    getSheetByName: holen,
    insertSheet: n => { tabellen[n] = []; return holen(n); },
    getSheets: () => [holen('Bestellungen')],
    getName: () => 'Kronenwelt Bestellungen'
  };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss,
      openById: id => { if (id !== 'SERIEN-ID' || !serienSheet) throw new Error('Datei nicht gefunden'); return { getSheets: () => [serienSheet] }; } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] == null ? null : props[k], setProperty: (k, v) => { props[k] = v; } }) },
    UrlFetchApp: { fetch: fetchAttrappe },
    DriveApp: { getFoldersByName: n => iter(drive && drive.name === n ? [{ getId: () => 'PK-ORDNER-1234' }] : []),
      getFolderById: id => { if (!drive || id !== 'PK-ORDNER-1234') throw new Error('Kein Zugriff'); return ordnerAttrappe('Papierkram', drive.dateien || [], drive.unter || {}); } },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => ({ text: t }) }) },
    LockService: { getScriptLock: () => ({ waitLock() { sperre.gehalten = true; sperre.anzahl++; }, releaseLock() { sperre.gehalten = false; } }) },
    MailApp: { sendEmail: m => mails.push(m), getRemainingDailyQuota: () => 100 },
    Utilities: {
      sleep() {}, getUuid: () => require('crypto').randomUUID(),
      base64EncodeWebSafe: bytes => Buffer.from(bytes.map(b => (b + 256) % 256)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'), base64Encode: t => Buffer.from(t).toString('base64'),
      DigestAlgorithm: { SHA_1: 'sha1', SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => [...require('crypto').createHash(alg).update(String(text), 'utf8').digest()].map(b => b > 127 ? b - 256 : b),
      base64Decode: t => [...Buffer.from(t, 'base64')].map(b => b > 127 ? b - 256 : b),
      newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes.map(b => (b + 256) % 256)).toString('utf8') }),
      formatDate: (d, tz, f) => f === 'HH:mm' ? '10:15' : f === 'yyyyMMdd' ? '20261107' : f === 'yyyy' ? '2026' : '07.11.2026'
    },
    Logger: { log() {} }
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  // blatt('Lagerbewegungen') = Zeilen des Blatts (inkl. Kopf) oder undefined, wenn es (noch) nicht existiert
  return { post, daten, mails, blatt: n => tabellen[n], abrufe, serien: serienDaten, github: gh, props, ctx, sperre, kaputt };
}

// Antwort von PayPal auf GET /v2/checkout/orders/{id} für eine abgeschlossene Zahlung
function paypalZahlung(betrag, { status = 'COMPLETED', capture = 'COMPLETED', waehrung = 'EUR' } = {}) {
  const amount = { currency_code: waehrung, value: Number(betrag).toFixed(2) };
  return { status, purchase_units: [{ amount, payments: { captures: [{ status: capture, amount }] } }] };
}

module.exports = { umgebung, KOPF, paypalZahlung };
