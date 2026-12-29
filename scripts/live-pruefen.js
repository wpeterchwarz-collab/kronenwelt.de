// Täglicher Test der echten Seite (kronenwelt.de) samt Schnittstelle und Lager. Liest nur, bestellt und ändert nichts.
//   node scripts/live-pruefen.js              → Ergebnis ausgeben, Rückgabewert 1 bei Fehlern
//   node scripts/live-pruefen.js bericht.md   → zusätzlich als Bericht speichern (für die GitHub-Meldung)
// Läuft täglich über .github/workflows/live.yml. Die Meldungen liest Sara: einfach formulieren und sagen, was zu tun ist.
const fs = require('fs');

const SEITE = 'https://kronenwelt.de';
const DATEIEN = ['/', '/admin.html', '/agb.html', '/datenschutz.html', '/impressum.html', '/widerruf.html',
  '/zahlenkrone-hund.html', '/js/shop.js', '/galerie.json', '/medien.json', '/merchant-feed.xml', '/sitemap.xml'];

// Alle Lagernummern, die der Katalog kennt (wie artikelnummer(…, true) im Shop): Nummer → Name
function lagerNummern(katalog) {
  const liste = {};
  for (const p of katalog.produkte) {
    const gruppe = katalog.gruppen.find(g => g.id === p.gruppe);
    for (const f of p.merkmale.farbe) for (const g of p.merkmale.groesse) {
      const kz = (f.lager && f.lager.kuerzel) || f.kuerzel;
      const gk = katalog.merkmale.groesse.werte.find(x => x.wert === g.wert).kuerzel;
      liste[[gruppe.kuerzel, p.kuerzel, kz, gk].join('-')] = [p.name, (f.lager && f.lager.name) || f.wert, g.wert].join(', ');
    }
  }
  return liste;
}

// Antwort der Schnittstelle (Aktion „verfuegbar“) mit dem Katalog vergleichen
function lagerPruefen(katalog, antwort) {
  const fehler = [];
  if (!antwort || !antwort.ok || !antwort.lager) {
    return { fehler: ['Der Shop bekommt keine Lagerbestände. Bitte prüfen, ob Code.gs richtig bereitgestellt ist (Bereitstellungen verwalten → Neue Version).'], ausverkauft: [] };
  }
  if (!antwort.gezaehlt) fehler.push('Das Lager ist komplett leer. Wurde das Blatt „Lagerbewegungen“ gelöscht oder umbenannt?');
  const bekannt = lagerNummern(katalog);
  for (const [nr, n] of Object.entries(antwort.lager)) {
    if (!bekannt[nr]) fehler.push(`Unter der Artikelnummer ${nr} sind ${n >= 5 ? 'mindestens 5' : n} Stück gebucht, aber diese Nummer gibt es nicht (mehr). Admin und Shop zeigen diese Kronen nicht an.`);
  }
  return { fehler, ausverkauft: antwort.gezaehlt ? Object.keys(bekannt).filter(nr => !antwort.lager[nr]) : [] };
}

const warte = ms => new Promise(ok => setTimeout(ok, ms));
// Kurze Aussetzer sind kein Alarm: dreimal versuchen
async function dreimal(f, pause = 10000) {
  for (let i = 1; ; i++) {
    try { return await f(); } catch (e) { if (i === 3) throw e; await warte(pause); }
  }
}
const kurz = e => String((e && e.message) || e).split('\n')[0].slice(0, 200);
async function holen(url, optionen) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(40000), ...optionen });
  if (!r.ok) throw new Error('Antwort ' + r.status);
  return r;
}

// Im Browser wie ein Kunde: Krone mit Bestand in den Warenkorb, Kasse öffnen (nicht bezahlen); ausverkaufte Krone ansehen
async function shopPruefen(chromium, katalog, lager) {
  const fehler = [], browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const skriptfehler = [];
    page.on('pageerror', e => { if (/kronenwelt\.de/.test(e.stack || '')) skriptfehler.push(kurz(e)); });
    await page.goto(SEITE + '/', { waitUntil: 'domcontentloaded', timeout: 40000 });
    await page.click('#ckViewMain .ck-btn-primary');
    const waehlen = nr => page.evaluate(n => {
      for (const p of KATALOG.produkte) for (const f of p.merkmale.farbe) for (const g of p.merkmale.groesse) {
        if (artikelnummer(p.name, f.wert, g.wert, true) !== n) continue;
        document.querySelector(`.chip[data-v="${p.name}"]`).click();
        document.querySelector(`#colorChips [data-c="${f.wert}"]`).click();
        document.querySelector(`.szcard[data-s="${g.wert}"]`).click();
        return true;
      }
      return false;
    }, nr);
    const namen = lagerNummern(katalog), ohnePads = nr => !/^KR-Z/.test(nr);
    const da = Object.keys(namen).find(nr => ohnePads(nr) && lager[nr] > 0), weg = Object.keys(namen).find(nr => !lager[nr]);
    await page.waitForSelector('#colorChips [data-c]');
    await page.evaluate(() => ladeLager());
    if (weg) {
      await waehlen(weg);
      if (!await page.isVisible('#ausverkauft')) fehler.push(`„${namen[weg]}“ ist nicht auf Lager, lässt sich im Shop aber trotzdem kaufen.`);
    }
    if (da) {
      await waehlen(da);
      if (!await page.isVisible('.btn-add-cart')) fehler.push(`„${namen[da]}“ ist auf Lager, lässt sich im Shop aber nicht kaufen.`);
      else {
        await page.evaluate(() => { const n = document.getElementById('nIn'); n.value = 'TEST'; n.dispatchEvent(new Event('input')); });
        await page.click('.btn-add-cart');
        await page.waitForSelector('#cartPanel.open', { timeout: 10000 });
        await page.click('#cartCheckoutBtn');
        // Nur bis zum PayPal-Knopf, nicht darauf tippen: keine Zahlung, keine Bestellung
        try { await page.waitForSelector('#paypal-button-container iframe', { timeout: 40000 }); }
        catch (e) { fehler.push('An der Kasse erscheint kein PayPal-Knopf. Kunden können gerade nicht bezahlen.'); }
      }
    }
    for (const s of new Set(skriptfehler)) fehler.push('Fehler im Shop-Programm: ' + s);
  } finally { await browser.close(); }
  return fehler;
}

function bericht(fehler, ausverkauft, namen) {
  return [
    fehler.length ? 'Beim täglichen Test von kronenwelt.de ist etwas aufgefallen:' : 'Der tägliche Test von kronenwelt.de ist ohne Fehler durchgelaufen.', '',
    ...fehler.map(f => '- ' + f), ...(fehler.length ? [''] : []),
    ...(ausverkauft.length ? ['Zur Info, gerade ausverkauft:', '', ...ausverkauft.map(nr => '- ' + namen[nr])] : [])
  ].join('\n').trim() + '\n';
}

async function pruefen() {
  const fehler = [];
  await Promise.all(DATEIEN.map(d => dreimal(() => holen(SEITE + d))
    .catch(e => fehler.push(`${SEITE}${d} ist nicht erreichbar (${kurz(e)}).`))));
  let katalog;
  try { katalog = await dreimal(async () => (await holen(SEITE + '/katalog.json')).json()); }
  catch (e) { fehler.push(`Der Produktkatalog (katalog.json) lässt sich nicht laden (${kurz(e)}).`); return { fehler, ausverkauft: [], namen: {} }; }

  let antwort = null;
  try {
    const config = await dreimal(async () => (await holen(SEITE + '/config.js')).text());
    const adresse = config.match(/https:\/\/script\.google\.com\/[^'"]+/)[0];
    antwort = await dreimal(async () => {
      const a = await (await holen(adresse, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ aktion: 'verfuegbar' }) })).json();
      if (!a.ok) throw new Error('Schnittstelle meldet keinen Bestand');
      return a;
    });
  } catch (e) { console.log('Schnittstelle:', kurz(e)); }
  const l = lagerPruefen(katalog, antwort);
  fehler.push(...l.fehler);

  // Shop nur prüfen, wenn er antwortet; bei einem Aussetzer einmal wiederholen
  const { chromium } = require('playwright');
  const shop = () => shopPruefen(chromium, katalog, (antwort && antwort.gezaehlt && antwort.lager) || {})
    .catch(e => ['Der Shop lässt sich nicht wie gewohnt bedienen (' + kurz(e) + ').']);
  if (antwort && antwort.gezaehlt) { let s = await shop(); if (s.length) { await warte(20000); s = await shop(); } fehler.push(...s); }
  return { fehler, ausverkauft: l.ausverkauft, namen: lagerNummern(katalog) };
}

if (require.main === module) {
  pruefen().then(({ fehler, ausverkauft, namen }) => {
    const text = bericht(fehler, ausverkauft, namen);
    console.log(text);
    if (process.argv[2]) fs.writeFileSync(process.argv[2], text);
    process.exitCode = fehler.length ? 1 : 0;
  }).catch(e => { console.error(e); process.exitCode = 2; });
}
module.exports = { lagerNummern, lagerPruefen, bericht };
