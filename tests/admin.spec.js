// Admin-Seite: liest Kronen, Farben, Preise und Hauptfotos aus katalog.json (wie die Website)
// und speichert Preise zurück in katalog.json.
// admin.html liegt nur lokal (nicht auf GitHub) – ohne die Datei wird dieser Test übersprungen.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { katalog, fotos, openShop } = require('./helpers');
const { umgebung, paypalZahlung } = require('./schnittstelle-attrappe');

const ROOT  = path.join(__dirname, '..');
const ADMIN = path.join(ROOT, 'admin.html');
const KRONEN = katalog.produkte.map(p => p.name);

test.skip(!fs.existsSync(ADMIN), 'admin.html liegt nicht im Projektordner');

// Bestellungen in der nachgestellten Tabelle (Anzeige-Werte, Preis als Zahl)
const BESTELLUNGEN = [
  ['08.04.2026', '21:49', 'KW-20260408-000', 'Party', 'Rosa mit Punkten', 'Gross', 'TEST', 0.01, 'PayPal', 'Peter Schwarz', 'p@example.de', 'Weg 8, 75045 Walzbachtal, DE'],
  ['', '', '', '', '', '', '', 0.01, '', '', '', ''],
  ['01.10.2026', '12:12', 'KW-20261001-003', 'Einfarbig, Glitzer', 'Grün, Blau', 'Extra Mini, Gross', 'FRIDOLIN | ohne Namen', 29, 'PayPal', 'Kim Muster', 'k@example.de', 'Moorblick 4, 24329 Dannau, DE']
];

// api: true → Admin-Schlüssel ist eingetragen, die Schnittstelle (echter Apps-Script-Code) antwortet
// lager: Zeilen für das Blatt „Lagerbewegungen“ (ohne Kopf), z. B. [['01.11.2026', '', 'KR-…', '', 'Werkstatt', 2, 'Genäht', '', '']]
const verschluesselt = {};          // Admin-Schlüssel → verschlüsselt (je Test-Prozess)
async function openAdmin(page, gespeichert = [], { seite = '#produkte/preise', fehlendeFotos = [], api = false, apiSchluessel = 'GEHEIM123', lager = null, paypal = null, serienliste = null, github = false, cloudinary = false, etsy = null, drive = null } = {}) {
  // github/cloudinary: true → Zugänge liegen im Apps Script (ab 1.8); direkte GitHub-Aufrufe landen dann in t.direkt
  await page.addInitScript(() => { if (!location.protocol.startsWith('http')) return; localStorage.setItem('mkw_admin_pw', 'test'); localStorage.setItem('mkw_github_token', 'test'); });
  const blaetter = lager ? { Lagerbewegungen: [['Datum', 'Uhrzeit', 'Artikelnr.', 'Artikel', 'Kiste', 'Menge', 'Grund', 'Bestellnr.', 'Notiz'], ...lager] } : {};
  const ghDateien = github ? Object.fromEntries(['katalog.json', 'galerie.json', 'medien.json'].filter(d => fs.existsSync(path.join(ROOT, d)))
    .map(d => [d, fs.readFileSync(path.join(ROOT, d), 'utf8')])) : null;
  const tabelle = umgebung(BESTELLUNGEN, 'GEHEIM123', { blaetter, paypal, serienliste, github: github ? { dateien: ghDateien } : null, cloudinary, etsy, drive });
  tabelle.direkt = [];
  await page.route(/^https?:\/\/(?!localhost)/, route => {
    const u = route.request().url();
    if (u.includes('script.google.com')) {
      return route.fulfill({ json: tabelle.post(JSON.parse(route.request().postData())) });
    }
    // Cloudinary-Vorschaubilder: vorhanden, außer den absichtlich fehlenden
    if (u.includes('res.cloudinary.com')) {
      if (fehlendeFotos.some(id => u.includes('/' + id + '.'))) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') });
    }
    if (u.includes('/commits?')) return route.fulfill({ json: [
      { commit: { message: 'Admin: Preise aktualisiert', author: { date: new Date().toISOString() } } }] });
    return route.abort();
  });
  // GitHub-API: Dateien aus dem Projektordner ausliefern, Speichern nur abfangen
  await page.route(/api\.github\.com\/repos\/.*\/contents\//, route => {
    if (github) { tabelle.direkt.push(route.request().url()); return route.abort(); }
    const datei = decodeURIComponent(route.request().url().split('/contents/')[1]);
    const pfad = path.join(ROOT, datei);
    if (route.request().method() !== 'GET') {
      const body = JSON.parse(route.request().postData());
      gespeichert.push({ datei, inhalt: Buffer.from(body.content, 'base64').toString('utf8') });
      return route.fulfill({ json: {} });
    }
    if (!fs.existsSync(pfad)) return route.fulfill({ status: 404, json: {} });
    route.fulfill({ json: { sha: 'x', content: fs.readFileSync(pfad).toString('base64') } });
  });
  if (api) {
    // Schlüssel so speichern, wie die Admin-Seite es tut (verschlüsselt mit dem Admin-Passwort). Einmal verschlüsseln
    // reicht für alle Tests: Das spart je Test zwei Seitenaufrufe.
    if (!verschluesselt[apiSchluessel]) {
      await page.goto('/admin.html#einstellungen');
      await expect(page.locator('#adminScreen')).toBeVisible();
      verschluesselt[apiSchluessel] = await page.evaluate(k => encryptToken(k, 'test'), apiSchluessel);
    }
    // Ist die Seite schon offen, würde nur der #-Teil wechseln und nichts neu geladen
    if (page.url() !== 'about:blank') await page.goto('about:blank');
    await page.addInitScript(e => { if (location.protocol.startsWith('http')) localStorage.setItem('mkw_api_schluessel_enc', e); }, verschluesselt[apiSchluessel]);
  }
  await page.goto('/admin.html' + seite);
  await expect(page.locator('#adminScreen')).toBeVisible();
  await expect(page.locator('#statusText')).toHaveText(/Daten geladen/);
  return tabelle;
}

test('Admin: jedes Produkt aus dem Katalog hat eine Karte unter „Fotos & Video“ mit allen Farben', async ({ page }) => {
  await openAdmin(page, [], { seite: '#produkte/medien' });
  const karten = page.locator('#medienList .fv-krone');
  await expect(karten).toHaveCount(KRONEN.length);
  for (let i = 0; i < KRONEN.length; i++) {
    const v = KRONEN[i];
    await expect(karten.nth(i).locator('.fv-sum-name')).toHaveText(v);
    const optionen = await karten.nth(i).locator('select option').evaluateAll(o => o.map(x => x.value));
    expect(optionen.sort()).toEqual(Object.keys(fotos[v]).sort());   // _default = „Alle Farben“
  }
});

test('Admin: Hauptfoto zeigt den festen Namen aus dem Katalog', async ({ page }) => {
  await openAdmin(page);
  await page.click('.subnav-item[data-seite="medien"]');
  const karte = page.locator('#medienList .fv-krone').filter({ has: page.locator('.fv-sum-name', { hasText: /^Glitzer$/ }) });
  await karte.locator("summary").first().click();
  await expect(karte.locator('.medien-tile.haupt')).toHaveAttribute('data-id', fotos['Glitzer']._default);
  await karte.locator('select').selectOption('Türkis');
  await expect(karte.locator('.medien-tile.haupt')).toHaveAttribute('data-id', fotos['Glitzer']['Türkis']);
  await expect(karte.locator('.fv-teilt')).toHaveCount(0);
  await karte.locator('select').selectOption('Rosa');                 // Rosa und Pink teilen sich ein Foto
  await expect(karte.locator('.fv-teilt')).toContainText('Pink');
});

test('Admin: jedes Produkt hat Preisfelder mit den Größen aus dem Katalog', async ({ page }) => {
  await openAdmin(page);
  const bloecke = page.locator('#priceGrid .price-variant');
  for (const p of katalog.produkte) {
    const b = bloecke.filter({ has: page.locator('h3', { hasText: new RegExp('^' + p.name.replace(/[&]/g, '\\$&') + '$') }) });
    await expect(b, p.name).toHaveCount(1);
    await expect(b.locator('.price-row label, .zahl-tab label')).toHaveText(p.merkmale.groesse.map(g => g.wert));
  }
});

test('Admin: Zahlenkronen zeigen die Endpreise für 3, 6 und 9 Pets', async ({ page }) => {
  await openAdmin(page);
  const auf = Object.fromEntries(katalog.optionen.zahlenpets.werte.map(o => [o.wert, o.aufpreis]));
  for (const p of katalog.produkte.filter(p => (p.optionen || []).includes('zahlenpets'))) {
    const b = page.locator('#priceGrid .price-variant.zahl').filter({ has: page.locator('h3', { hasText: p.name }) });
    for (const g of p.merkmale.groesse) {
      for (const n of [6, 9]) {
        const erwartet = (g.preis + auf[n]).toFixed(2).replace('.', ',') + ' €';
        await expect(b.locator(`.endpreis[data-g="${g.wert}"][data-p="${n}"]`)).toHaveText(erwartet);
      }
    }
  }
  // Aufpreis ändern → Endpreise rechnen sofort mit
  await page.fill('#price_Zahlenpets_Aufpreis_6_Pets', '5');
  const klassik = katalog.produkte.find(p => p.name === 'Zahlenkrone Klassik');
  const gross = klassik.merkmale.groesse.find(g => g.wert === 'Gross').preis;
  await expect(page.locator('#priceGrid .price-variant.zahl').first().locator('.endpreis[data-g="Gross"][data-p="6"]'))
    .toHaveText((gross + 5).toFixed(2).replace('.', ',') + ' €');
});

// Einzelne Dateien bei GitHub ausfallen lassen und die Daten neu laden
async function neuLadenOhne(page, dateien) {
  await page.route(/api\.github\.com\/repos\/.*\/contents\//, (route, req) =>
    req.method() === 'GET' && dateien.some(d => req.url().endsWith('/' + d)) ? route.fulfill({ status: 500, json: {} }) : route.fallback());
  await page.reload();
  await expect(page.locator('#adminScreen')).toBeVisible();
}

test('Admin: nicht geladene Galerie und Fotos werden beim Speichern nicht überschrieben', async ({ page }) => {
  const gespeichert = [];
  await openAdmin(page, gespeichert);
  await neuLadenOhne(page, ['galerie.json', 'medien.json']);
  await expect(page.locator('#statusText')).toHaveText('Nicht geladen: Galerie, Fotos & Videos. Bitte die Seite neu laden.');
  await page.evaluate(() => saveGalerie());
  await expect(page.locator('#statusText')).toContainText('konnten vorher nicht geladen werden');
  await page.evaluate(() => medienSpeichern());
  await expect(page.locator('#statusText')).toContainText('Fehler beim Speichern');
  expect(gespeichert).toEqual([]);
});

test('Admin: Kronen sind schon vor dem Laden des Katalogs bekannt', async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await page.goto('/admin.html');                      // nicht angemeldet: nichts geladen
  expect(await page.evaluate(() => [KATALOG, kronenListe(), groessenFuer('Nikolausmütze'), currentPrices['Nikolausmütze'].Gross]))
    .toEqual([null, KRONEN, ['Gross', 'Klein', 'Mini'], katalog.produkte.find(p => p.name === 'Nikolausmütze').merkmale.groesse[0].preis]);
});

test('Admin: ohne Katalog von GitHub gilt der Katalog der Website', async ({ page }) => {
  await openAdmin(page);
  await neuLadenOhne(page, ['katalog.json']);
  await expect(page.locator('#statusText')).toHaveText(/Daten geladen/);
  await expect(page.locator('#price_Party_Gross')).toHaveValue(String(katalog.produkte.find(p => p.name === 'Party').merkmale.groesse.find(g => g.wert === 'Gross').preis));
  expect(await page.evaluate(() => kronenListe())).toEqual(KRONEN);
});

test('Admin: Preise speichern ändert in katalog.json nur die Preise', async ({ page }) => {
  const gespeichert = [];
  await openAdmin(page, gespeichert);
  await page.fill('#price_Party_Gross', '16.5');
  await page.fill('#price_Zahlenpets_Aufpreis_6_Pets', '4');
  await page.evaluate(() => savePreise());
  await expect.poll(() => gespeichert.length).toBe(1);
  expect(gespeichert[0].datei).toBe('katalog.json');
  const neu = JSON.parse(gespeichert[0].inhalt);
  const erwartet = JSON.parse(JSON.stringify(katalog));
  erwartet.produkte.find(p => p.name === 'Party').merkmale.groesse.find(g => g.wert === 'Gross').preis = 16.5;
  erwartet.optionen.zahlenpets.werte.find(o => o.wert === 6).aufpreis = 4;
  expect(neu).toEqual(erwartet);
});

test.describe('Admin: Navigation und Start', () => {
  test('Shop-Punkt: Etsy-Bestellung aus Sternenstaubhandmade lila, sonst Kronenwelt', async ({ page }) => {
    await openAdmin(page, [], { seite: '' });
    expect(await page.evaluate(() => [shopVon({ kanal: 'Etsy', shop: 'Sternenstaubhandmade' }).id, shopVon({ kanal: 'Etsy', shop: 'MilasKronenwelt' }).id,
      shopVon({ kanal: 'Webshop' }).id, shopVon({ kanal: 'Etsy', shop: 'sternenstaub handmade' }).id])).toEqual(['sternenstaub', 'kronenwelt', 'kronenwelt', 'sternenstaub']);
  });

  test('ohne Adresse öffnet die Startseite, die Navigation zeigt alle Bereiche', async ({ page }) => {
    await openAdmin(page, [], { seite: '' });
    await expect(page.locator('#tab-start')).toBeVisible();
    await expect(page.locator('.nav-item')).toHaveText(['Heute', 'Bestellungen', 'Rechnungen', 'Lager', 'Produkte', 'Einstellungen']);
    await expect(page.locator('.nav-item.active')).toHaveText('Heute');
    await expect(page.locator('.topbar .logo-name')).toHaveText('Shop-Manager');
  });

  test('Navigation liegt am Laptop links und am Handy unten', async ({ page }, info) => {
    await openAdmin(page, [], { seite: '' });
    if (info.project.name === 'handy') {                                 // Handy: 5 Bereiche unten, Einstellungen oben rechts
      await expect(page.locator('.nav-item:visible')).toHaveCount(5);
      await page.getByRole('button', { name: 'Einstellungen' }).click();
      await expect(page.locator('#tab-einstellungen')).toBeVisible();
      await page.click('.nav-item[data-nav="start"]');
    }
    const box = await page.locator('#hauptNav').boundingBox();
    const vp = page.viewportSize();
    if (info.project.name === 'handy') expect(box.y + box.height).toBeGreaterThanOrEqual(vp.height - 1);
    else { expect(box.x).toBe(0); expect(box.width).toBeLessThan(260); }
  });

  test('Produkte hat Unterreiter, Adresse und Zurück-Taste funktionieren', async ({ page }) => {
    await openAdmin(page, [], { seite: '' });
    await page.click('.nav-item[data-nav="produkte"]');
    await expect(page).toHaveURL(/#produkte\/preise$/);
    await expect(page.locator('#priceGrid')).toBeVisible();
    await page.click('.subnav-item[data-seite="medien"]');
    await expect(page).toHaveURL(/#produkte\/medien$/);
    await expect(page.locator('#medienList')).toBeVisible();
    await page.click('.subnav-item[data-seite="galerie"]');             // Galerie liegt unter Produkte
    await expect(page).toHaveURL(/#produkte\/galerie$/);
    await page.click('.nav-item[data-nav="bestellungen"]');
    await page.click('.nav-item[data-nav="produkte"]');               // merkt sich die letzte Unterseite
    await expect(page.locator('.subnav-item.active')).toHaveText('Galerie');
    await page.goBack();
    await expect(page.locator('.nav-item.active')).toHaveText('Bestellungen');
    await page.goto('/admin.html#galerie');                             // alte Adresse geht weiter
    await expect(page.locator('.subnav-item.active')).toHaveText('Galerie');
  });

  test('Galerie: Anführungszeichen und HTML in Namen werden angezeigt, nicht ausgeführt', async ({ page }) => {
    await openAdmin(page, [], { seite: '#produkte/galerie' });
    await expect(page.locator('.galerie-item').first()).toBeVisible();
    const boese = { datei: 'x"><img src=y onerror="window.__xss=1">', name: 'Bonnie "die Große" <b>fett</b>', rasse: "Jack O'Lantern", krone: 'Party · Rosa' };
    await page.evaluate(h => { currentGalerie.unshift(h); renderGalerie(); }, boese);
    const felder = page.locator('#galerieItem_0 .galerie-fields input');
    await expect(felder.nth(0)).toHaveValue(boese.datei);
    await expect(felder.nth(1)).toHaveValue(boese.name);
    await expect(felder.nth(2)).toHaveValue(boese.rasse);
    await expect(page.locator('#galerieList b')).toHaveCount(0);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => !!window.__xss)).toBe(false);
  });

  test('Start zeigt Zahlen aus Katalog und medien.json', async ({ page }) => {
    await openAdmin(page, [], { seite: '' });
    const medien = require('../medien.json');
    const fotos = Object.values(medien).reduce((n, k) => n + Object.values(k).reduce((m, e) => m + ((e && e.bilder) || []).length, 0), 0);
    const artikel = katalog.produkte.reduce((n, p) => n + p.merkmale.farbe.length * p.merkmale.groesse.length, 0);
    const zahl = t => page.locator('#startZahlen .zahl').filter({ hasText: t }).locator('b');
    await expect(zahl('Produkte')).toHaveText(String(katalog.produkte.length));
    await expect(zahl('Artikel')).toHaveText(String(artikel));
    await expect(zahl('weitere Fotos')).toHaveText(String(fotos));
    await expect(page.locator('#startVerlauf')).toContainText('Preise aktualisiert');
  });

  test('Start meldet ein fehlendes Hauptfoto und springt zur richtigen Farbe', async ({ page }) => {
    await openAdmin(page, [], { seite: '', fehlendeFotos: [fotos['Glitzer']['Türkis']] });
    const punkt = page.locator('.todo').filter({ hasText: 'Hauptfoto fehlt: Glitzer – Türkis' });
    await expect(punkt).toBeVisible();
    await punkt.click();
    await expect(page).toHaveURL(/#produkte\/medien$/);
    const karte = page.locator('#medienList .fv-krone[open]');
    await expect(karte.locator('.fv-sum-name')).toHaveText('Glitzer');
    await expect(karte.locator('select')).toHaveValue('Türkis');
  });
});

test.describe('Admin: Bestellungen', () => {
  test('ohne Admin-Schlüssel: Hinweis zum Einrichten statt Bestellungen', async ({ page }) => {
    await openAdmin(page, [], { seite: '' });
    await expect(page.locator('#startBestellungen')).toContainText('Noch nicht verbunden');
    await page.click('.nav-item[data-nav="bestellungen"]');
    await expect(page.locator('#bestInhalt')).toContainText('Bestellungen verbinden');
    await page.click('#bestInhalt button:has-text("Zu den Einstellungen")');
    await expect(page.locator('#karteSchnittstelle')).toBeVisible();
  });

  test('Liste: neueste zuerst, Summenzeile übersprungen, zwei Kronen als zwei Positionen', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const karten = page.locator('#bestListe .best');
    await expect(karten).toHaveCount(2);
    await expect(karten.nth(0).locator('.best-kunde')).toHaveText(/^Kim Muster/);
    await expect(karten.nth(0).locator('.best-betrag')).toContainText('29,00 €');
    await expect(karten.nth(0).locator('.best-betrag small')).toHaveText('2 Kronen');
    await karten.nth(0).locator('summary').first().click();
    await expect(karten.nth(0).locator('.best-artikel li')).toHaveText([
      'Einfarbig · Grün · Extra Mini · „FRIDOLIN“', 'Glitzer · Blau · Gross · ohne Namen']);
    await expect(karten.nth(0).locator('a[href^="mailto:k@example.de"]')).toBeVisible();
    await expect(page.locator('#bestSumme')).toContainText('2 Bestellungen');
  });

  test('Suche findet Name, Ort und Krone', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await expect(page.locator('#bestListe .best')).toHaveCount(2);
    await page.fill('#bestSuche', 'dannau');
    await expect(page.locator('#bestListe .best')).toHaveCount(1);
    await page.fill('#bestSuche', 'party');
    await expect(page.locator('#bestListe .best .best-kunde')).toHaveText(/^Peter Schwarz/);
    await page.fill('#bestSuche', 'gibtsnicht');
    await expect(page.locator('#bestListe')).toContainText('Keine Bestellung passt');
  });

  test('Startseite zeigt die neuesten Bestellungen, ein Tipp öffnet die Bestellung', async ({ page }) => {
    await openAdmin(page, [], { seite: '', api: true });
    const zeilen = page.locator('#startBestellungen .start-best');
    await expect(zeilen).toHaveCount(2);
    await expect(zeilen.first()).toContainText('Kim Muster');
    await zeilen.first().click();
    await expect(page.locator('.best[data-nr="KW-20261001-003"]')).toHaveAttribute('open', '');
  });

  test('falscher Schlüssel: verständliche Meldung, keine Daten', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true, apiSchluessel: 'FALSCH' });
    await expect(page.locator('#bestInhalt')).toContainText('Der Admin-Schlüssel stimmt nicht');
    await expect(page.locator('#bestListe .best')).toHaveCount(0);
  });

  test('Einstellungen: Schlüssel eintragen, Verbindung wird getestet und verschlüsselt gespeichert', async ({ page }) => {
    await openAdmin(page, [], { seite: '#einstellungen' });
    await page.fill('#settingsApiSchluessel', 'GEHEIM123');
    await page.click('#karteSchnittstelle button:has-text("Speichern")');
    await expect(page.locator('#schnittstelleStatus')).toContainText('Verbunden mit „Kronenwelt Bestellungen“');
    const gespeichert = await page.evaluate(() => localStorage.getItem('mkw_api_schluessel_enc'));
    expect(gespeichert).toBeTruthy();
    expect(gespeichert).not.toContain('GEHEIM123');
    await page.click('.nav-item[data-nav="bestellungen"]');
    await expect(page.locator('#bestListe .best')).toHaveCount(2);
  });
});

test.describe('Admin: Bestellungen bearbeiten', () => {
  const karte = (page, nr) => page.locator(`.best[data-nr="${nr}"]`);

  test('Filter: offen ist voreingestellt, Zähler stimmen', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await expect(page.locator('#bestFilterLeiste button.active')).toContainText('Offen');
    await expect(page.locator('#bestFilterLeiste [data-filter="offen"] span')).toHaveText('2');
    await expect(page.locator('#bestFilterLeiste [data-filter="erledigt"] span')).toHaveText('0');
  });

  test('In Arbeit nehmen ändert den Status in der Tabelle', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await karte(page, 'KW-20261001-003').locator('summary').first().click();
    await karte(page, 'KW-20261001-003').locator('button:has-text("In Arbeit nehmen")').click();
    await expect(karte(page, 'KW-20261001-003').locator('.status')).toHaveText('In Arbeit');
    const zeile = tabelle.daten.find(z => z[2] === 'KW-20261001-003');
    expect(zeile[tabelle.daten[0].indexOf('Status')]).toBe('In Arbeit');
  });

  test('Versenden mit DHL-Nummer schickt die Versandmail und verschiebt nach „Erledigt“', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = karte(page, 'KW-20261001-003');
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();          // neue Bestellung: direkt versenden
    await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    await k.locator('input[id^="sn-"]').fill('0034 0434 1234 5678 90');
    await expect(k.locator('input[id^="mail-"]')).toBeChecked();             // Webshop: Mail ist vorausgewählt
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toContainText('Versandmail an k@example.de');
    expect(tabelle.mails).toHaveLength(1);
    expect(tabelle.mails[0].htmlBody).toContain('piececode=003404341234567890');
    await expect(page.locator('#bestFilterLeiste [data-filter="erledigt"] span')).toHaveText('1');
    await expect(k).toHaveCount(0);                                            // nicht mehr unter „Offen“
    await page.click('#bestFilterLeiste [data-filter="erledigt"]');
    await expect(k.locator('.status')).toHaveText('Versendet');
    await expect(k.locator('a[href*="piececode=003404341234567890"]')).toBeVisible();
  });

  test('Neuer Ablauf: zuerst „Rechnung erstellen“, zuletzt DHL-Nummer und „Versenden“', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = karte(page, 'KW-20261001-003');
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();
    await expect(k.locator('input[id^="sn-"]')).toHaveCount(0);               // DHL-Nummer kommt zuletzt
    await expect(k.getByRole('button', { name: 'Rechnung erstellen' })).toHaveCount(1);   // nur der eine Knopf
    const fenster = [];
    page.on('popup', f => fenster.push(f));
    await k.getByRole('button', { name: 'Rechnung erstellen' }).click();
    await expect(page.locator('#statusText')).toContainText('Rechnung R-01272 ist festgeschrieben');
    const druck = page.frameLocator('#druckAnsicht iframe');              // Druck auf derselben Seite, kein neues Fenster
    expect(fenster).toHaveLength(0);
    await expect(druck.locator('body')).toContainText('R-01272');
    await expect(druck.locator('body')).toContainText('Kim Muster');
    const blatt = tabelle.blatt('Rechnungen');
    expect(blatt).toHaveLength(2);                                             // Kopf + eine Rechnung
    expect(blatt[1][0]).toBe('R-01272');
    expect(tabelle.mails).toHaveLength(0);                                     // noch nicht versendet
    await page.locator('#druckAnsicht').getByRole('button', { name: 'Schließen' }).click();
    await expect(k.locator('.status')).toHaveText('Neu');
    await expect(k).toContainText('Rechnung R-01272 ist erstellt');
    await expect(k.getByRole('button', { name: 'Rechnung erstellen' })).toHaveCount(0);
    await expect(k.getByRole('button', { name: 'Rechnung drucken / PDF' })).toBeVisible();
    // zuletzt: DHL-Nummer und „Versenden“
    await k.locator('input[id^="sn-"]').fill('0034 0434 1234 5678 90');
    await k.locator('input[id^="mail-"]').uncheck();
    await k.getByRole('button', { name: 'Versenden', exact: true }).click();
    await expect(page.locator('#statusText')).toHaveText(/Als versendet markiert ✓/);
    await page.click('#bestFilterLeiste [data-filter="erledigt"]');
    await expect(k.locator('.status')).toHaveText('Versendet');
    await expect(k).toContainText('Rechnung R-01272');
    expect(tabelle.blatt('Rechnungen')).toHaveLength(2);                       // keine zweite Rechnung
  });

  test('Doppelklick auf „Rechnung erstellen“: nur eine Anfrage, nur eine Rechnung', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const anfragen = [];
    page.on('request', r => { if (/script\.google\.com/.test(r.url()) && /"aktion":"rechnungVorVersand"/.test(r.postData() || '')) anfragen.push(r); });
    const k = karte(page, 'KW-20261001-003');
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();
    await k.getByRole('button', { name: 'Rechnung erstellen' }).dblclick();
    await expect(page.locator('#statusText')).toContainText('Rechnung R-01272 ist festgeschrieben');
    expect(anfragen).toHaveLength(1);
    expect(tabelle.blatt('Rechnungen')).toHaveLength(2);                       // Kopf + eine Rechnung
  });

  test('nach der Rechnung: falsche Sendungsnummer wird abgefangen, nichts versendet', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = karte(page, 'KW-20261001-003');
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();
    await k.getByRole('button', { name: 'Rechnung erstellen' }).click();
    await page.locator('#druckAnsicht').getByRole('button', { name: 'Schließen' }).click();
    await k.locator('input[id^="sn-"]').fill('xx');
    await k.getByRole('button', { name: 'Versenden', exact: true }).click();
    await expect(page.locator('#statusText')).toContainText('Sendungsnummer sieht nicht richtig aus');
    await expect(k.locator('.status')).toHaveText('Neu');
    expect(tabelle.blatt('Rechnungen')).toHaveLength(2);
  });

  test('Versenden ohne Mail: Haken abwählen, es geht keine Mail raus', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = karte(page, 'KW-20261001-003');
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();          // neue Bestellung: direkt versenden
    await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    await k.locator('input[id^="sn-"]').fill('123456789012');
    await k.locator('input[id^="mail-"]').uncheck();
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toHaveText(/Als versendet markiert/);
    expect(tabelle.mails).toHaveLength(0);
  });

  test('falsche Sendungsnummer wird vor dem Senden abgefangen', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = karte(page, 'KW-20261001-003');
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();          // neue Bestellung: direkt versenden
    await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    await k.locator('input[id^="sn-"]').fill('12-34');
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toContainText('Sendungsnummer');
    expect(tabelle.mails).toHaveLength(0);
    await expect(k.locator('.status')).toHaveText('Neu');
  });

  test('Markt-Verkauf von Hand anlegen: zwei Kronen, Preise aus der Preisliste, Status Übergeben', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    await page.selectOption('#bfKanal', 'Markt');
    await expect(page.locator('#bfStatus')).toHaveValue('Übergeben');
    await expect(page.locator('#bfZahlung')).toHaveValue('Bar');
    const pos = page.locator('.bf-pos');
    await pos.nth(0).locator('select').nth(0).selectOption('Glitzer');
    await pos.nth(0).locator('select').nth(1).selectOption('Gold');
    await pos.nth(0).locator('select').nth(2).selectOption('Klein');
    await pos.nth(0).locator('input[type=text]').fill('BELLA');
    await page.click('button:has-text("+ weitere Krone")');
    await pos.nth(1).locator('select').nth(0).selectOption('Zahlenkrone Leo');
    await pos.nth(1).locator('select').nth(2).selectOption('Mini');
    await pos.nth(1).locator('select').nth(3).selectOption('6');
    const p = (v, g) => katalog.produkte.find(x => x.name === v).merkmale.groesse.find(x => x.wert === g).preis;
    const auf6 = katalog.optionen.zahlenpets.werte.find(o => o.wert === 6).aufpreis;
    const summe = p('Glitzer', 'Klein') + p('Zahlenkrone Leo', 'Mini') + auf6;
    await expect(page.locator('#bfSumme')).toHaveText(summe.toFixed(2).replace('.', ',') + ' €');
    await page.fill('#bfNotiz', 'Weihnachtsmarkt');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Bestellung KW-\d{8}-\d{3} gespeichert/);
    const z = tabelle.daten.at(-1), sp = n => tabelle.daten[0].indexOf(n);
    expect(z[sp('Kanal')]).toBe('Markt');
    expect(z[sp('Status')]).toBe('Übergeben');
    expect(z[sp('Variante')]).toBe('Glitzer, Zahlenkrone Leo');
    expect(z[sp('Grösse')]).toBe('Klein, Mini + 6 Pets');
    expect(z[sp('Personalisierung')]).toBe('BELLA | ohne Namen');
    expect(z[sp('Preis (€)')]).toBe(summe);
    await expect(page.locator('#bestFormular')).toBeEmpty();
    await expect(page.locator('#bestListe .best').first().locator('.best-kanal')).toHaveText('Markt');
  });

  test('Etsy-Bestellung ohne Kundenname wird nicht gespeichert', async ({ page }) => {
    const tabelle = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const vorher = tabelle.daten.length;
    await page.click('#btnNeueBestellung');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toContainText('Kundennamen');
    expect(tabelle.daten.length).toBe(vorher);
  });

  test('Übersicht: gruppiert nach Neu / In Arbeit, Name zum Nähen und Alter schon in der Liste', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await expect(page.locator('.best-gruppe')).toHaveText([/Neu\s+2/]);
    const k = karte(page, 'KW-20261001-003');
    await expect(k.locator('.best-pos em')).toHaveText('„FRIDOLIN“');
    await expect(k.locator('.best-alter')).toHaveClass(/warn/);               // seit Oktober offen
    await expect(k.locator('.best-kanal')).toHaveText('Webshop');
    await k.locator('summary').first().click();
    await expect(k.locator('.schritte li')).toHaveText(['Bestellt', 'In Arbeit', 'Versendet']);
    await expect(k.locator('.schritte li.jetzt')).toHaveText('In Arbeit');
    await expect(k.locator('input[id^="sn-"]')).toHaveCount(0);               // Versand erst auf Wunsch
    await k.locator('button:has-text("In Arbeit nehmen")').click();
    await expect(page.locator('.best-gruppe')).toHaveText([/Neu\s+1/, /In Arbeit\s+1/]);
    await expect(k.locator('.schritte li.jetzt')).toHaveText('Versendet');
    await expect(k.locator('.versand-box').getByRole('button', { name: 'Rechnung erstellen' })).toBeVisible();   // jetzt: erst die Rechnung
    await expect(k.locator('.best-mehr')).not.toHaveAttribute('open', '');     // Status von Hand ist versteckt
  });

  test('Adresse kopieren legt Name und Adresse zeilenweise in die Zwischenablage', async ({ page, context, browserName }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = karte(page, 'KW-20261001-003');
    await k.locator('summary').first().click();
    await k.locator('.kopier-knopf').click();
    await expect(page.locator('#statusText')).toHaveText(/Adresse kopiert/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Kim Muster\nMoorblick 4\n24329 Dannau');   // ohne Land
  });

  test('Startseite meldet neue Bestellungen unter „Zu tun“', async ({ page }) => {
    await openAdmin(page, [], { seite: '', api: true });
    const punkt = page.locator('.todo').filter({ hasText: '2 neue Bestellungen' });
    await expect(punkt).toBeVisible();
    await punkt.click();
    await expect(page).toHaveURL(/#bestellungen$/);
    await expect(page.locator('#bestFilterLeiste button.active')).toContainText('Offen');
  });
});

/* ---------------- Lager ---------------- */
const P0 = katalog.produkte[0];
const SKU = (p, f, g) => ['KR', p.kuerzel, p.merkmale.farbe.find(x => x.wert === f).kuerzel, katalog.merkmale.groesse.werte.find(x => x.wert === g).kuerzel].join('-');
const PARTY = katalog.produkte.find(p => p.name === 'Party');
const PARTY_ROSA_GR = SKU(PARTY, PARTY.merkmale.farbe[0].wert, 'Gross');
const partyPreis = PARTY.merkmale.groesse.find(g => g.wert === 'Gross').preis;
const lagerStand = t => t.post({ aktion: 'lager', schluessel: 'GEHEIM123' });
const zelle = (page, sku) => page.locator(`input[data-sku="${sku}"]`);

test.describe('Admin: Lager', () => {
  test('leeres Lager: Anleitung, alle Kisten, jedes Produkt mit Farben × Größen', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true });
    await expect(page.locator('#lagerInhalt')).toContainText('So funktioniert das Lager');
    await expect(page.locator('#lagerKisten button')).toHaveText([/^\s*Alle Kisten/, /^\s*Markt & Webshop/, /^\s*Werkstatt/]);
    await expect(page.locator('.lg-produkt')).toHaveCount(katalog.produkte.length);
    const karte = page.locator('.lg-produkt').first();
    await karte.locator("summary").first().click();
    await expect(karte.locator('tbody tr')).toHaveCount(P0.merkmale.farbe.length);
    await expect(karte.locator('thead th')).toHaveText(['Farbe', ...P0.merkmale.groesse.map(g => g.wert)]);
  });

  test('Zählen: nur Änderungen werden als Inventur gebucht, Bestand und Lagerwert stimmen', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('.lg-modus [data-modus="zaehlen"]');
    // ohne gewählte Kiste wird nichts gezählt, sondern nach der Kiste gefragt
    await expect(page.locator('#kisteBanner')).toContainText('Welche Kiste?');
    await expect(page.locator('#lagerListe input')).toHaveCount(0);
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await expect(page.locator('#kisteBanner')).toHaveText(/Du arbeitest in der Kiste\s+Markt & Webshop/);
    await expect(page.locator('#lagerKisten .active')).toHaveAttribute('data-kiste', 'Markt & Webshop');
    await expect(page.locator('#lagerLeiste')).toContainText('Zählen in Markt & Webshop · noch nichts geändert');
    await zelle(page, PARTY_ROSA_GR).fill('3');
    await expect(page.locator('#lagerLeiste')).toContainText('Zählen in Markt & Webshop · 1 Änderung');
    await page.click('#lgSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Zählung gespeichert.*1 Korrektur/);
    expect(lagerStand(t).bestand).toEqual({ [PARTY_ROSA_GR]: { 'Markt & Webshop': 3 } });
    await page.click('.lg-modus [data-modus="bestand"]');
    await expect(page.locator('.lg-wert')).toContainText('3 Kronen');
    await expect(page.locator('.lg-wert')).toContainText((3 * partyPreis).toFixed(2).replace('.', ',') + ' €');
    await expect(page.locator('#lagerBewegungen li').first()).toContainText('Inventur · Markt & Webshop');
  });

  test('Mindestbestand → Nähliste: erst aus der Werkstatt nachfüllen, dann nähen', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true,
      lager: [['01.11.2026', '10:00', PARTY_ROSA_GR, '', 'Werkstatt', 1, 'Genäht', '', '']] });
    await page.click('.lg-modus [data-modus="mindest"]');
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await expect(page.locator('#lagerKisten .active')).toHaveText(/Markt & Webshop/);
    await zelle(page, PARTY_ROSA_GR).fill('2');
    await page.click('#lgSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Mindestbestand gespeichert/);
    await page.click('.lg-modus [data-modus="bestand"]');
    const zeile = page.locator(`.naeh-zeile[data-sku="${PARTY_ROSA_GR}"][data-kiste="Markt & Webshop"]`);
    await expect(zeile).toContainText('0 da, 2 sollen · fehlt 2');
    await zeile.getByRole('button', { name: '1 aus Werkstatt' }).click();
    await expect(page.locator('#statusText')).toHaveText(/nach Markt & Webshop ✓/);
    await expect(zeile).toContainText('1 da, 2 sollen · fehlt 1');
    await expect(zeile.getByRole('button', { name: /aus Werkstatt/ })).toHaveCount(0);
    await zeile.getByRole('button', { name: '+1 genäht' }).click();
    await expect(page.locator('#naehliste')).toHaveCount(0);
    expect(lagerStand(t).bestand[PARTY_ROSA_GR]).toEqual({ Werkstatt: 0, 'Markt & Webshop': 2 });
  });

  test('Zahlenkrone Konfetti liegt getrennt nach Bommelfarbe im Lager', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true,
      lager: [['01.11.2026', '10:00', 'KR-ZKONFETTI-MINT-GR', '', 'Werkstatt', 2, 'Genäht', '', ''],
              ['01.11.2026', '10:00', 'KR-ZKONFETTI-ROSA-GR', '', 'Werkstatt', 5, 'Genäht', '', '']] });
    const zeilen = page.locator('.lg-produkt[data-produkt="Zahlenkrone Konfetti"] tbody tr');
    await expect(zeilen).toHaveCount(2);
    expect(await zeilen.evaluateAll(z => z.map(r => [...r.cells].slice(0, 2).map(c => c.textContent.trim()))))
      .toEqual([['Bommel grün', '2'], ['Bommel rosa', '5']]);
    // Verkäufe buchen je nach gewählter Farbe der Zahlenpads ab
    expect(await page.evaluate(() => ['Zahlenpads Mint', 'Zahlenpads Rosa'].map(f => artikelnummer('Zahlenkrone Konfetti', f, 'Gross + 6 Pets'))))
      .toEqual(['KR-ZKONFETTI-MINT-GR', 'KR-ZKONFETTI-ROSA-GR']);
  });

  test('Zahlenkronen Konfetti und Glitzer haben im Lager auch die Größe Extra Mini', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await page.click('.lg-modus [data-modus="zaehlen"]');
    for (const sku of ['KR-ZKONFETTI-MINT-XM', 'KR-ZKONFETTI-ROSA-XM', 'KR-ZGLITZER-BASIS-XM']) await expect(zelle(page, sku)).toBeVisible();
  });

  test('Mindestbestand für alle Artikel einer Kiste auf einmal', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('.lg-modus [data-modus="mindest"]');
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await page.click('.lg-alle button');
    // Lagerartikel: je Farbe und Größe, Zahlenkronen nach Lagerartikel (ohne Pads)
    const anzahl = katalog.produkte.reduce((n, p) => n + new Set(p.merkmale.farbe.map(f => (f.lager && f.lager.name) || f.wert)).size * p.merkmale.groesse.length, 0);
    await expect(page.locator('#lagerLeiste')).toContainText('Mindestbestand in Markt & Webshop · ' + anzahl + ' Änderungen');
    await page.click('#lgSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Mindestbestand gespeichert/);
    expect(Object.keys(lagerStand(t).mindest)).toHaveLength(anzahl);
  });

  test('+ Buchung: Umlagern bucht aus der einen Kiste ab und in die andere ein', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true,
      lager: [['01.11.2026', '10:00', PARTY_ROSA_GR, '', 'Werkstatt', 4, 'Genäht', '', '']] });
    await page.click('#btnBuchung');
    await page.selectOption('#lbArt', 'Umlagerung');
    await page.selectOption('#lbKiste', 'Werkstatt');
    await page.selectOption('#lbNach', 'Markt & Webshop');
    const pos = page.locator('#lagerBuchung .bf-pos').first();
    await pos.locator('select').nth(0).selectOption('Party');
    await pos.locator('select').nth(1).selectOption(PARTY.merkmale.farbe[0].wert);
    await pos.locator('select').nth(2).selectOption('Gross');
    await expect(pos).toContainText('Werkstatt: 4 da');
    await pos.locator('input').fill('3');
    await pos.locator('input').blur();
    await page.click('#lbSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/3 Kronen umgelagert/);
    await expect(page.locator('#lagerBuchung')).toBeEmpty();
    expect(lagerStand(t).bestand[PARTY_ROSA_GR]).toEqual({ Werkstatt: 1, 'Markt & Webshop': 3 });
  });

  test('Etsy-Verkauf von Hand bucht aus „Markt & Webshop“ ab; fehlt die Krone, steht sie auf der Nähliste', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    await expect(page.locator('#bfKiste')).toHaveValue('Markt & Webshop');
    await page.selectOption('#bfKanal', 'Markt');
    await expect(page.locator('#bfKiste')).toHaveValue('Markt & Webshop');
    await page.selectOption('#bfKanal', 'Etsy');
    await page.fill('#bfKunde', 'Etsy Kundin');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Bestellung KW-\d{8}-\d{3} gespeichert/);
    const sku = SKU(P0, P0.merkmale.farbe[0].wert, P0.merkmale.groesse[0].wert);
    expect(lagerStand(t).bestand).toEqual({ [sku]: { 'Markt & Webshop': -1 } });
    await expect(page.locator('.best[open] .best-details')).toContainText('Lager: aus Kiste Markt & Webshop');
    await page.click('.nav-item[data-nav="lager"]');
    await expect(page.locator(`.naeh-zeile[data-sku="${sku}"]`)).toContainText('1 verkauft, nicht auf Lager');
    await page.click('.nav-item[data-nav="start"]');
    await expect(page.locator('#startTodo')).toContainText('Nähliste: 1 Krone nähen');
    await expect(page.locator('#startZahlen')).toContainText('auf Lager');
  });

  test('„nicht vom Lager“ bucht nichts ab', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    await page.selectOption('#bfKiste', '');
    await page.fill('#bfKunde', 'Auftrag');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/KW-\d{8}-\d{3} gespeichert/);
    expect(lagerStand(t).bewegungen).toEqual([]);
  });

  test('am Handy passt die Lagertabelle ohne seitliches Scrollen', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('.lg-modus [data-modus="zaehlen"]');
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await expect(page.locator('.lg-produkt[open]').first()).toBeVisible();
    const breit = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(breit).toBeLessThanOrEqual(0);
    const rahmen = await page.locator('.lg-tabelle-rahmen').evaluateAll(l => l.map(r => r.scrollWidth - r.clientWidth));
    expect(Math.max(...rahmen)).toBeLessThanOrEqual(1);
  });
});

test.describe('Admin: Lager – Kisten', () => {
  test('Kiste wechseln mit ungespeicherten Eingaben fragt nach; „Alle Kisten“ führt zurück zum Bestand', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('#lagerKisten [data-kiste="Werkstatt"]');
    await page.click('.lg-modus [data-modus="zaehlen"]');
    await zelle(page, PARTY_ROSA_GR).fill('2');
    page.once('dialog', d => { expect(d.message()).toContain('Werkstatt'); d.dismiss(); });
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await expect(page.locator('#kisteBanner')).toContainText('Werkstatt');           // bleibt in der Werkstatt
    page.once('dialog', d => d.accept());
    await page.click('#lagerKisten .kiste-kachel.alle');
    await expect(page.locator('#kisteBanner')).toContainText('Alle Kisten');
    await expect(page.locator('.lg-modus .active')).toHaveText('Bestand');
    await expect(page.locator('#lagerLeiste')).toBeEmpty();
  });

  test('der Kisten-Balken bleibt beim Scrollen im Zählmodus sichtbar', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await page.click('.lg-modus [data-modus="zaehlen"]');
    await page.locator('.lg-produkt').last().scrollIntoViewIfNeeded();
    await expect(page.locator('#kisteBanner')).toBeInViewport();
    await expect(page.locator('.lg-leiste')).toBeInViewport();
    const nav = await page.locator('#hauptNav').boundingBox(), leiste = await page.locator('.lg-leiste').boundingBox();
    if (nav.y > 100) expect(leiste.y + leiste.height).toBeLessThanOrEqual(nav.y + 1);   // Handy: nicht hinter der Navigation
  });
});

/* ---------------- Lücken aus der Prüfung (Lager und Bestellungen) ---------------- */
test.describe('Admin: Lager – Buchungen und Sonderfälle', () => {
  test('+ Buchung „Neu genäht“ startet in der gewählten Kiste und bucht dort ein', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await page.click('#btnBuchung');
    await expect(page.locator('#lbArt')).toHaveValue('Genäht');
    await expect(page.locator('#lbKiste')).toHaveValue('Markt & Webshop');
    const pos = page.locator('#lagerBuchung .bf-pos').first();
    await pos.locator('select').nth(0).selectOption('Party');
    await pos.locator('select').nth(1).selectOption(PARTY.merkmale.farbe[0].wert);
    await pos.locator('select').nth(2).selectOption('Gross');
    await pos.locator('input').fill('2'); await pos.locator('input').blur();
    await page.click('#lbSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/2 Kronen eingebucht/);
    expect(lagerStand(t).bestand).toEqual({ [PARTY_ROSA_GR]: { 'Markt & Webshop': 2 } });
    expect(lagerStand(t).bewegungen[0]).toMatchObject({ grund: 'Genäht', artikel: 'Party · ' + PARTY.merkmale.farbe[0].wert + ' · Gross' });
  });

  test('Ausbuchen mit Notiz; mehr als vorhanden wird angezeigt; Umlagern in dieselbe Kiste geht nicht', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true,
      lager: [['01.11.2026', '10:00', PARTY_ROSA_GR, '', 'Werkstatt', 1, 'Genäht', '', '']] });
    await page.click('#btnBuchung');
    await page.selectOption('#lbArt', 'Umlagerung');
    await page.selectOption('#lbNach', 'Werkstatt');
    await page.selectOption('#lbKiste', 'Werkstatt');
    await page.click('#lbSpeichern');
    await expect(page.locator('#statusText')).toContainText('Von- und Nach-Kiste sind gleich');
    await page.selectOption('#lbArt', 'Ausgebucht');
    const pos = page.locator('#lagerBuchung .bf-pos').first();
    await pos.locator('select').nth(0).selectOption('Party');
    await pos.locator('select').nth(1).selectOption(PARTY.merkmale.farbe[0].wert);
    await pos.locator('select').nth(2).selectOption('Gross');
    await pos.locator('input').fill('2'); await pos.locator('input').blur();
    await expect(pos).toContainText('mehr als vorhanden');
    await pos.locator('input').fill('1'); await pos.locator('input').blur();
    await expect(pos).not.toContainText('mehr als vorhanden');
    await page.fill('#lbNotiz', 'Geschenk an Oma');
    await page.click('#lbSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/1 Krone ausgebucht/);
    expect(lagerStand(t).bewegungen[0]).toMatchObject({ grund: 'Ausgebucht', menge: -1, kiste: 'Werkstatt', notiz: 'Geschenk an Oma' });
  });

  test('Mindestbestand in der Werkstatt: Nähliste bietet nur „+1 genäht“', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true });
    t.post({ aktion: 'mindest', schluessel: 'GEHEIM123', kiste: 'Werkstatt', werte: { [PARTY_ROSA_GR]: 2 } });
    await page.click('#tab-lager button:has-text("Aktualisieren")');
    const zeile = page.locator(`.naeh-zeile[data-kiste="Werkstatt"]`);
    await expect(zeile).toContainText('fehlt 2');
    await expect(zeile.getByRole('button', { name: /aus Werkstatt/ })).toHaveCount(0);
    await zeile.getByRole('button', { name: '+1 genäht' }).click();
    await expect(zeile).toContainText('fehlt 1');
  });

  test('alte Apps-Script-Version: klare Meldung statt leerer Seite', async ({ page }) => {
    await openAdmin(page, [], { seite: '#produkte/preise', api: true });
    await page.route(/script\.google\.com/, r => r.fulfill({ contentType: 'application/json', body: '{"ok":false,"fehler":"unbekannte_aktion"}' }));
    await page.click('.nav-item[data-nav="lager"]');
    await expect(page.locator('#lagerInhalt')).toContainText('Das Apps Script ist noch die alte Version');
    await expect(page.locator('#lagerInhalt button:has-text("Nochmal versuchen")')).toBeVisible();
  });

  test('Anleitung: eingeklappt bleibt eingeklappt, auch nach dem Neuladen', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true });
    await expect(page.locator('#lagerAnleitung')).toHaveAttribute('open', '');   // leeres Lager: offen
    await page.evaluate(() => new Promise(r => setTimeout(() => setTimeout(r))));  // ein „toggle“ hätte jetzt gefeuert
    expect(await page.evaluate(() => localStorage.getItem('mkw_lager_anleitung'))).toBeNull();  // nur Klicks werden gemerkt
    await page.click('#lagerAnleitung summary');
    await expect(page.locator('#lagerAnleitung')).not.toHaveAttribute('open', '');
    await page.reload();
    await expect(page.locator('#lagerAnleitung')).toBeVisible();
    await expect(page.locator('#lagerAnleitung')).not.toHaveAttribute('open', '');
  });

  test('Storno im Admin bucht zurück, das Lager zeigt es ohne Neuladen', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    await page.fill('#bfKunde', 'Etsy Kundin');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/KW-\d{8}-\d{3} gespeichert/);
    const sku = SKU(P0, P0.merkmale.farbe[0].wert, P0.merkmale.groesse[0].wert);
    await page.click('.nav-item[data-nav="lager"]');
    await expect(page.locator(`.naeh-zeile[data-sku="${sku}"]`)).toBeVisible();
    await page.click('.nav-item[data-nav="bestellungen"]');
    const k = page.locator('.best[open]');
    await k.locator('.best-mehr summary').click();
    await k.locator('select[id^="st-"]').selectOption('Storniert');
    await expect(page.locator('#stOk')).toHaveText('Stornieren ohne Mail');          // Etsy: keine Mail vorgewählt
    await page.click('#stOk');
    await expect(page.locator('#statusText')).toHaveText(/Storniert ✓/);
    expect(lagerStand(t).bestand[sku]).toEqual({ 'Markt & Webshop': 0 });
    await page.click('.nav-item[data-nav="lager"]');
    await expect(page.locator('#naehliste')).toHaveCount(0);
    await expect(page.locator('#lagerBewegungen li').first()).toContainText('Storno');
  });

  test('Start: Tipp auf die Nähliste öffnet das Lager', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#produkte/preise', api: true });
    t.post({ aktion: 'mindest', schluessel: 'GEHEIM123', kiste: 'Markt & Webshop', werte: { [PARTY_ROSA_GR]: 1 } });
    await page.click('.nav-item[data-nav="start"]');
    const punkt = page.locator('.todo').filter({ hasText: 'Nähliste' });
    await punkt.click();
    await expect(page).toHaveURL(/#lager$/);
    await expect(page.locator('#naehliste')).toBeVisible();
  });
});

test.describe('Admin: Bestellungen – Markt, Alter, Handy', () => {
  test('Markt-Verkauf: zwei Schritte, „Übergeben“ erledigt ihn, keine Alters-Warnung', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const nr = t.post({ aktion: 'anlegen', schluessel: 'GEHEIM123', kanal: 'Markt', datum: '01.09.2026', status: 'Neu',
      positionen: [{ variante: 'Party', farbe: PARTY.merkmale.farbe[0].wert, groesse: 'Gross', pers: 'LUNA' }], preis: 15, kunde: 'Marktstand' }).bestellung.nr;
    await page.click('button:has-text("Aktualisieren")');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await expect(k.locator('.best-alter')).not.toHaveClass(/warn/);
    await k.locator('summary').first().click();
    await expect(k.locator('.schritte li')).toHaveText(['Bestellt', 'Übergeben']);
    await expect(k.locator('input[id^="sn-"]')).toHaveCount(0);                  // Markt: kein Versand
    await k.locator('.best-schritt button:has-text("Übergeben")').click();
    await expect(page.locator('#statusText')).toHaveText(/Übergeben ✓/);
    await page.click('#bestFilterLeiste [data-filter="erledigt"]');
    await expect(k.locator('.schritt-text')).toContainText('Übergeben');
  });

  test('Alter zählt nur Werktage, rot ab 4 Werktagen', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-09T10:00:00'));               // Montag
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const wt = d => page.evaluate(x => werktageSeit(x), d);
    expect(await wt('09.11.2026')).toBe(0);   // heute
    expect(await wt('06.11.2026')).toBe(1);   // Freitag → Montag
    expect(await wt('07.11.2026')).toBe(1);   // Samstag → Montag
    expect(await wt('03.11.2026')).toBe(4);   // Dienstag
    expect(await wt('kein Datum')).toBe(null);
  });

  test('am Handy passt eine aufgeklappte Bestellung ohne seitliches Scrollen', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = page.locator('.best[data-nr="KW-20261001-003"]');
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();
    await k.locator('.best-mehr summary').click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});

/* ---------------- Zahlung prüfen ---------------- */
test.describe('Admin: Zahlung prüfen', () => {
  const shopBestellung = (t, preis, id) => t.post({ variante: 'Party', farbe: PARTY.merkmale.farbe[0].wert, groesse: 'Gross', hundename: 'NALA',
    preis: String(preis), kunde_name: 'Mona Mogel', kunde_email: 'm@example.de', lieferadresse: 'Weg 1, 76137 Karlsruhe, DE', paypal_id: id }).bestellnr;

  test('1 Cent bezahlt: rot markiert, oben unter „Zu tun“, Versenden nur nach Rückfrage', async ({ page }) => {
    const paypal = { orders: { BILLIG123456: paypalZahlung(0.01) } };
    const t = await openAdmin(page, [], { seite: '#produkte/preise', api: true, paypal });
    const nr = shopBestellung(t, '0,01', 'BILLIG123456');
    await page.click('.nav-item[data-nav="start"]');
    await expect(page.locator('#startTodo .todo').first()).toContainText('1 Bestellung: Zahlung prüfen');
    await page.locator('#startTodo .todo').first().click();
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await expect(k.locator('.badge-pruefen')).toHaveText('Zahlung prüfen');
    await k.locator('summary').first().click();
    await expect(k.locator('.zahlung-warnung')).toContainText('bezahlt 0,01 €, laut Preisliste ' + partyPreis.toFixed(2).replace('.', ',') + ' €');
    await k.locator('button:has-text("Jetzt versenden")').click();
    await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    await k.locator('input[id^="sn-"]').fill('00340434123456789012');
    page.once('dialog', d => { expect(d.message()).toContain('nicht bestätigt'); d.dismiss(); });
    await k.locator('button:has-text("Als versendet markieren")').click();
    expect(t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0].status).toBe('Neu');   // nichts passiert
    expect(t.mails).toHaveLength(0);
  });

  test('„Nochmal prüfen“: sobald PayPal die Zahlung kennt, wird daraus ein OK', async ({ page }) => {
    const paypal = { orders: {} };
    const t = await openAdmin(page, [], { seite: '#produkte/preise', api: true, paypal });
    const nr = shopBestellung(t, partyPreis, 'SPAETER12345');
    await page.click('.nav-item[data-nav="bestellungen"]');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await expect(k.locator('.zahlung-warnung')).toContainText('Zahlung bei PayPal nicht gefunden');
    paypal.orders.SPAETER12345 = paypalZahlung(partyPreis);
    await k.locator('button:has-text("Nochmal prüfen")').click();
    await expect(page.locator('#statusText')).toHaveText(/Zahlung bestätigt/);
    await expect(k.locator('.zahlung-warnung')).toHaveCount(0);
    await expect(k.locator('.badge-pruefen')).toHaveCount(0);
    await expect(k.locator('.zahlung-ok')).toHaveText('✓ bei PayPal bestätigt');
  });

  test('Zahlung bestätigt: keine Warnung; ohne PayPal-Zugang grauer Hinweis', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#produkte/preise', api: true, paypal: { orders: { GUT123456789: paypalZahlung(partyPreis) } } });
    const gut = shopBestellung(t, partyPreis, 'GUT123456789');
    await page.click('.nav-item[data-nav="bestellungen"]');
    const k = page.locator(`.best[data-nr="${gut}"]`);
    await k.locator('summary').first().click();
    await expect(k.locator('.zahlung-warnung')).toHaveCount(0);
    await expect(k.locator('.zahlung-ok')).toBeVisible();
    // ohne Zugang
    const t2 = await openAdmin(page, [], { seite: '#produkte/preise', api: true });
    const offen = shopBestellung(t2, partyPreis, 'GUT123456789');
    await page.click('.nav-item[data-nav="bestellungen"]');
    const k2 = page.locator(`.best[data-nr="${offen}"]`);
    await k2.locator('summary').first().click();
    await expect(k2.locator('.zahlung-warnung.grau')).toContainText('Zahlung noch nicht geprüft');
    await expect(k2.locator('.badge-pruefen')).toHaveCount(0);
  });

  test('nicht geprüft (PayPal kurz gestört): unter „Jetzt wichtig“; Versenden holt die Prüfung nach, ohne Rückfrage', async ({ page }) => {
    const paypal = { orders: { SPAETER12345: paypalZahlung(partyPreis) }, falsch: true };
    const t = await openAdmin(page, [], { seite: '#produkte/preise', api: true, paypal });
    const nr = shopBestellung(t, partyPreis, 'SPAETER12345');
    await page.click('.nav-item[data-nav="start"]');
    await expect(page.locator('#startTodo .todo').first()).toContainText('1 Bestellung: Zahlung noch nicht geprüft');
    await expect(page.locator('#navZahlBestellungen')).toHaveClass(/rot/);
    await page.click('.nav-item[data-nav="bestellungen"]');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await expect(k.locator('.zahlung-warnung.grau')).toContainText('Zahlung noch nicht geprüft');
    paypal.falsch = false;                                                     // PayPal wieder erreichbar
    let dialog = '';
    page.on('dialog', d => { dialog = d.message(); d.dismiss(); });
    await k.locator('button:has-text("Jetzt versenden")').click();
    await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    await k.locator('input[id^="sn-"]').fill('00340434123456789012');          // Eingabe bleibt trotz Nachprüfung erhalten
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toHaveText(/^Versendet ✓/);
    expect(dialog).toBe('');
    const b = t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen.find(x => x.nr === nr);
    expect(b.status).toBe('Versendet');
    expect(b.sendungsnummer).toBe('00340434123456789012');
    expect(b.zahlungGeprueft).toMatch(/^OK/);
  });

  test('bleibt nicht geprüft: Versenden und Rechnung erst nach Rückfrage', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#produkte/preise', api: true, paypal: { orders: {}, falsch: true } });
    const nr = shopBestellung(t, partyPreis, 'GESTOERT1234');
    await page.click('.nav-item[data-nav="bestellungen"]');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();
    const meldungen = [];
    page.on('dialog', d => { meldungen.push(d.message()); d.dismiss(); });
    await k.getByRole('button', { name: 'Rechnung erstellen' }).click();
    await expect.poll(() => meldungen.length).toBe(1);
    expect(meldungen[0]).toContain('konnte nicht geprüft werden');
    expect(meldungen[0]).toContain('die Rechnung schreiben');
    expect(t.blatt('Rechnungen')).toBeUndefined();                             // keine Rechnung
    await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    await k.locator('input[id^="sn-"]').fill('00340434123456789012');
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect.poll(() => meldungen.length).toBe(2);
    expect(meldungen[1]).toContain('trotzdem versenden');
    expect(t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen.find(x => x.nr === nr).status).toBe('Neu');
    expect(t.mails).toHaveLength(0);
  });

  test('Einstellungen zeigen, ob die PayPal-Prüfung eingerichtet ist', async ({ page }) => {
    await openAdmin(page, [], { seite: '#einstellungen', api: true, paypal: { orders: {} } });
    await page.click('button[onclick="saveSchnittstelle()"]');
    await expect(page.locator('#schnittstelleStatus')).toContainText('PayPal-Prüfung ist eingerichtet');
  });
});

test('Admin-Tab hat ein eigenes Kronen-Symbol (orange statt petrol wie im Shop)', async ({ page }) => {
  await openAdmin(page, [], { seite: '#start' });
  const href = await page.locator('link[rel="icon"]').getAttribute('href');
  expect(href).toMatch(/^data:image\/svg\+xml,/);
  const svg = decodeURIComponent(href.replace(/^data:image\/svg\+xml,/, ''));
  expect(svg).toContain('#e8a33d');
  // Das Symbol lässt sich als Bild laden
  const ok = await page.evaluate(h => new Promise(r => { const i = new Image(); i.onload = () => r(i.width > 0); i.onerror = () => r(false); i.src = h; }), href);
  expect(ok).toBe(true);
});

/* ---------------- Stornieren mit Mail ---------------- */
test.describe('Admin: Stornieren', () => {
  const oeffnen = async (page, nr) => {
    const k = page.locator(`.best[data-nr="${nr}"]`);
    if (await k.getAttribute('open') === null) await k.locator('summary').first().click();
    if (await k.locator('.best-mehr').getAttribute('open') === null) await k.locator('.best-mehr summary').click();
    await k.locator('select[id^="st-"]').selectOption('Storniert');
    await expect(page.locator('#stornoDialog')).toBeVisible();
    return k;
  };

  test('Webshop: Fenster mit vorausgefüllter Mail, Mail geht erst nach Bestätigung raus', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await oeffnen(page, 'KW-20261001-003');
    const d = page.locator('#stornoDialog');
    await expect(d).toContainText('KW-20261001-003 · Kim Muster · 29,00 €');
    await expect(d.locator('#stMail')).toBeChecked();
    await expect(d.locator('#stText')).toHaveValue(/^Hallo Kim,\n\nwie gewünscht haben wir deine Bestellung KW-20261001-003 storniert\.\n\nDen Betrag von 29,00 € erstatten wir dir in den nächsten Tagen über PayPal\./);
    await d.locator('#stErstattet').check();
    await expect(d.locator('#stText')).toHaveValue(/haben wir dir über PayPal zurückgezahlt/);
    expect(t.mails).toHaveLength(0);                                                       // noch nichts verschickt
    await page.click('#stOk');
    await expect(page.locator('#statusText')).toHaveText(/Storniert ✓ Mail an k@example\.de ist raus\./);
    await expect(page.locator('#stornoDialog')).toHaveCount(0);
    expect(t.mails).toHaveLength(1);
    expect(t.mails[0].subject).toBe('Deine Bestellung KW-20261001-003 wurde storniert');
    expect(t.mails[0].htmlBody).toContain('zurückgezahlt');
    const b = t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen.find(x => x.nr === 'KW-20261001-003');
    expect(b.status).toBe('Storniert');
    expect(b.notiz).toMatch(/Stornomail 07\.11\.2026/);
  });

  test('Abbrechen ändert nichts; selbst geänderter Text bleibt beim Grundwechsel stehen und wird so verschickt', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await oeffnen(page, 'KW-20261001-003');
    await page.click('#stornoDialog button:has-text("Abbrechen")');
    await expect(page.locator('#stornoDialog')).toHaveCount(0);
    expect(t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen.find(x => x.nr === 'KW-20261001-003').status).toBe('Neu');
    await expect(page.locator('.best[data-nr="KW-20261001-003"] select[id^="st-"]')).toHaveValue('Neu');
    await oeffnen(page, 'KW-20261001-003');
    await page.fill('#stText', 'Hallo Kim,\n\nmein eigener Text.\n\nSara');
    await page.selectOption('#stGrund', 'fertigung');
    await expect(page.locator('#stText')).toHaveValue('Hallo Kim,\n\nmein eigener Text.\n\nSara');
    await page.click('#stOk');
    await expect(page.locator('#statusText')).toHaveText(/ist raus/);
    expect(t.mails[0].body).toMatch(/^Hallo Kim,\n\nmein eigener Text\.\n\nSara/);
  });

  test('Testbestellung oder Haken weg: storniert ohne Mail', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await oeffnen(page, 'KW-20261001-003');
    await page.selectOption('#stGrund', 'test');
    await expect(page.locator('#stMail')).not.toBeChecked();
    await expect(page.locator('#stText')).toHaveCount(0);
    await expect(page.locator('#stOk')).toHaveText('Stornieren ohne Mail');
    await page.click('#stOk');
    await expect(page.locator('#statusText')).toHaveText(/Storniert ✓$/);
    expect(t.mails).toHaveLength(0);
  });

  test('am Handy passt das Fenster', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await oeffnen(page, 'KW-20261001-003');
    await expect(page.locator('#stOk')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});

/* ---------------- Zahlenkronen: im Lager ohne Pads, Farbe wählt Sara bei der Bestellung ---------------- */
test.describe('Admin: Lager – Zahlenkronen ohne Pads', () => {
  const LEO = katalog.produkte.find(p => p.name === 'Zahlenkrone Leo');
  const BRAUN_XM = 'KR-' + LEO.kuerzel + '-BRAUN-XM';
  const ZAHLEN = katalog.produkte.filter(p => (p.optionen || []).includes('zahlenpets'));

  test('Zahlenkronen liegen ohne Pads im Lager (Klassik nach Hauptfarbe, Konfetti nach Bommelfarbe), andere Kronen nach Farbe', async ({ page }) => {
    await openAdmin(page, [], { seite: '#lager', api: true });
    const rows = name => page.locator(`.lg-produkt[data-produkt="${name}"] tbody td:first-child`);
    for (const p of ZAHLEN) {
      await page.locator(`.lg-produkt[data-produkt="${p.name}"] summary`).click();
      await expect(rows(p.name)).toHaveText({ 'Zahlenkrone Klassik': ['Rosa', 'Mint', 'Weiss/bunte Punkte'], 'Zahlenkrone Leo': ['Leo braun, ohne Zahlenpads'], 'Zahlenkrone Glitzer': ['Glitzer rosa, ohne Zahlenpads'], 'Zahlenkrone Konfetti': ['Bommel grün', 'Bommel rosa'] }[p.name] || ['ohne Zahlenpads']);
    }
    await page.locator('.lg-produkt[data-produkt="Party"] summary').click();
    await expect(rows('Party')).toHaveCount(PARTY.merkmale.farbe.length);
  });

  test('Verkauf mit egal welcher Zahlenfarbe bucht die Krone ohne Pads ab', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    const pos = page.locator('.bf-pos').first();
    await pos.locator('select').nth(0).selectOption('Zahlenkrone Leo');
    await expect(pos.locator('select').nth(1)).toHaveValue(LEO.merkmale.farbe[0].wert);   // Formular ist neu aufgebaut
    await pos.locator('select').nth(1).selectOption(LEO.merkmale.farbe[1].wert);
    await expect(pos.locator('select').nth(1)).toHaveValue(LEO.merkmale.farbe[1].wert);
    await pos.locator('select').nth(2).selectOption('Extra Mini');
    await expect(pos.locator('select').nth(2)).toHaveValue('Extra Mini');
    await page.fill('#bfKunde', 'Leo Fan');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Bestellung KW-\d{8}-\d{3} gespeichert/);
    expect(lagerStand(t).bestand).toEqual({ [BRAUN_XM]: { 'Markt & Webshop': -1 } });
    const b = t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0];
    expect(b.farbe).toBe(LEO.merkmale.farbe[1].wert);                               // Zahlenfarbe bleibt in der Bestellung
    expect(b.artikel).toBe(BRAUN_XM);
  });

  test('Zählen und Buchen arbeiten mit der Krone ohne Pads', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await page.click('.lg-modus [data-modus="zaehlen"]');
    await page.locator(`input[data-sku="${BRAUN_XM}"]`).fill('3');
    await page.click('#lgSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Zählung gespeichert/);
    expect(lagerStand(t).bestand[BRAUN_XM]).toEqual({ 'Markt & Webshop': 3 });
    expect(lagerStand(t).bewegungen[0].artikel).toBe('Zahlenkrone Leo · Leo braun, ohne Zahlenpads · Extra Mini');
    await page.click('#btnBuchung');
    const pos = page.locator('#lagerBuchung .bf-pos').first();
    await pos.locator('select').nth(0).selectOption('Zahlenkrone Leo');
    await expect(pos.locator('select').nth(1).locator('option')).toHaveText(['Leo braun, ohne Zahlenpads']);
    await pos.locator('select').nth(2).selectOption('Extra Mini');
    await page.click('#lbSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/1 Krone eingebucht/);
    expect(lagerStand(t).bestand[BRAUN_XM]).toEqual({ 'Markt & Webshop': 4 });
  });
});

/* ---------------- MK-Seriennummern ---------------- */
test('Rechnung ansehen: Esc schließt auch, wenn der Fokus in der Rechnung liegt (nach dem Drucken)', async ({ page }) => {
  await openAdmin(page, [], { seite: '#rechnungen', api: true });
  await page.evaluate(() => { druckAnsicht('<!doctype html><p>Rechnung</p>', false); });
  await page.frameLocator('#druckAnsicht iframe').getByText('Rechnung').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#druckAnsicht')).toHaveCount(0);
});

/* ---- Shop ⇔ Lager: Was man kaufen kann, muss man auch zählen können ---- */
test.describe('Shop ⇔ Lager', () => {
  // Nur bei diesen Kronen dürfen sich mehrere Farben eine Lagerzeile teilen, weil es dieselbe Krone mit anderen
  // Zahlenpads ist (Entscheidung vom Dezember 2026). Unterscheidet sich die Krone selbst (Stoff, Bommel), braucht jede
  // Farbe ihre eigene Zeile, sonst weiß niemand, welche noch da ist.
  const GLEICHE_KRONE = ['Zahlenkrone Leo', 'Zahlenkrone Glitzer'];

  test('jede Farbe hat ihre eigene Lagerzeile, außer die Krone ist wirklich dieselbe', () => {
    for (const p of katalog.produkte) {
      const zeilen = {}, namen = {};
      for (const f of p.merkmale.farbe) {
        const kz = (f.lager && f.lager.kuerzel) || f.kuerzel, name = (f.lager && f.lager.name) || f.wert;
        (zeilen[kz] = zeilen[kz] || []).push(f.wert);
        (namen[name] = namen[name] || new Set()).add(kz);
      }
      if (!GLEICHE_KRONE.includes(p.name)) {
        expect(Object.values(zeilen).filter(z => z.length > 1), p.name + ': diese Farben liegen zusammen in einer Lagerzeile. Ist es wirklich dieselbe Krone?').toEqual([]);
      }
      // Gleicher Name bei verschiedenen Nummern: Der Admin zeigt nur eine der Zeilen, die andere wäre unsichtbar
      for (const [name, kz] of Object.entries(namen)) expect([...kz], `${p.name}: Lagername „${name}“ steht für mehrere Artikelnummern`).toHaveLength(1);
    }
  });

  test('alles, was der Shop anbietet, lässt sich im Admin zählen – und im Lager steht nichts, was es nicht gibt', async ({ page }) => {
    // Shop durchklicken wie ein Kunde: jede Krone, jede Farbe, jede sichtbare Größe
    await openShop(page);
    const imShop = await page.evaluate(() => {
      const nr = new Set();
      for (const v of document.querySelectorAll('.chip[data-v]')) {
        v.click();
        for (const c of [...document.querySelectorAll('#colorChips [data-c]')]) {
          c.click();
          for (const g of document.querySelectorAll('.szcard[data-s]:not([hidden])')) {
            g.click();
            nr.add(artikelnummer(state.variant, state.color, state.size, true) || `ohne Nummer: ${state.variant}, ${state.color}, ${state.size}`);
          }
        }
      }
      return [...nr].sort();
    });
    expect(imShop.length).toBeGreaterThan(100);
    await openAdmin(page, [], { seite: '#lager', api: true });
    await page.click('#lagerKisten [data-kiste="Markt & Webshop"]');
    await page.click('.lg-modus [data-modus="zaehlen"]');
    await expect(page.locator('#lagerListe input[data-sku]').first()).toBeAttached();
    const imAdmin = await page.$$eval('#lagerListe input[data-sku]', e => e.map(x => x.dataset.sku).sort());
    expect(imAdmin).toEqual(imShop);
  });

  test('Etsy-Bestellungen buchen dieselbe Lagernummer ab wie der Shop', () => {
    const { ctx } = umgebung([]);
    for (const p of katalog.produkte) for (const f of p.merkmale.farbe) for (const g of p.merkmale.groesse) {
      const gk = katalog.merkmale.groesse.werte.find(x => x.wert === g.wert).kuerzel;
      const nr = kz => ['KR', p.kuerzel, kz, gk].join('-');
      expect((ctx.etsyArtikel(nr(f.kuerzel), katalog) || {}).lagerSku, `${p.name}, ${f.wert}, ${g.wert}`).toBe(nr((f.lager && f.lager.kuerzel) || f.kuerzel));
    }
  });
});

test.describe('Admin: MK-Seriennummern', () => {
  const HERST = 'Mila’s Kronenwelt, Vogesenweg 8, 75045 Walzbachtal, Deutschland';
  const liste = () => [['(SN) Seriennnummer', 'Verkaufsplattform', 'Produktbezeichnung / Typ', 'Herstellungsdatum', 'Herstellername & Kontakt', 'Verweis auf Sicherheits-/Risikoakte'],
    ['MK-2025-309', 'etsy', 'Gross, grün', '10.11.2026', HERST, 'Risikoakte_Hundekrone_2025.xlsx'], ['MK-2025-310', '', '', '', '', '']];
  const zumVersand = async (page, nr, mitRechnung) => {
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await k.locator('button:has-text("Jetzt versenden")').click();
    if (!mitRechnung) await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    return k;
  };

  test('Versenden schlägt je Krone die nächste MK-Nummer vor und trägt sie in Saras Liste ein', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    const k = await zumVersand(page, 'KW-20261001-003');
    const felder = k.locator('.serien input[id^="mk-"]');
    await expect(felder).toHaveCount(2);
    await expect(felder.nth(0)).toHaveValue('MK-2026-310');
    await expect(felder.nth(1)).toHaveValue('MK-2026-311');
    await expect(k.locator('.serien')).toContainText('„FRIDOLIN“');
    await k.locator('input[id^="re-"]').fill('RE-2026-0042');
    page.once('dialog', d => d.accept());                                  // ohne Sendungsnummer
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toHaveText(/MK-Nummern: MK-2026-310, MK-2026-311/);
    expect(t.serien.map(z => z[0])).toEqual(['(SN) Seriennnummer', 'MK-2025-309', 'MK-2026-310', 'MK-2026-311']);
    expect(t.serien[2].slice(1, 3)).toEqual(['kronenwelt', 'Einfarbig, Grün, Extra Mini, FRIDOLIN']);
    expect(t.serien[2].slice(6)).toEqual(['KW-20261001-003', 'RE-2026-0042']);
    await page.click('#bestFilterLeiste [data-filter="erledigt"]');
    await expect(k.locator('.best-details .mk')).toHaveText(['MK-2026-310', 'MK-2026-311']);
    await expect(k.locator('.best-details')).toContainText('Rechnung RE-2026-0042');
  });

  test('schon vergebene Nummer: freie Nummern werden eingesetzt, nichts ist versendet', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    const k = await zumVersand(page, 'KW-20261001-003', true);
    await expect(k.locator('input[id^="mk-"]').first()).toHaveValue('MK-2026-310');
    await k.locator('input[id^="mk-"]').first().fill('MK-2025-309');
    await k.getByRole('button', { name: 'Rechnung erstellen' }).click();
    await expect(page.locator('#statusText')).toContainText('schon vergeben');
    await expect(k.locator('input[id^="mk-"]').first()).toHaveValue('MK-2026-310');
    expect(t.blatt('Rechnungen')).toBeUndefined();                           // keine Rechnung mit falscher Nummer
    expect(t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen.find(b => b.nr === 'KW-20261001-003').status).toBe('Neu');
  });

  test('Haken weg: versendet ohne Eintrag in die Liste; leeres Feld wird bemängelt', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    const k = await zumVersand(page, 'KW-20261001-003');
    await expect(k.locator('input[id^="mk-"]').first()).toHaveValue('MK-2026-310');
    await k.locator('input[id^="mk-"]').nth(1).fill('');
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toContainText('Bitte bei jeder Krone eine MK-Nummer');
    await k.locator('input[id^="mkan-"]').uncheck();
    page.once('dialog', d => d.accept());
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toHaveText(/^Versendet ✓/);
    expect(t.serien).toHaveLength(3);
  });

  test('ohne eingerichtete Liste gibt es keine MK-Felder, Versenden geht wie bisher', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const k = await zumVersand(page, 'KW-20261001-003');
    await expect(k.locator('.versand-box')).toBeVisible();
    await expect(k.locator('.serien')).toHaveCount(0);
  });

  test('Markt: Übergeben mit MK-Nummer', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    const nr = t.post({ aktion: 'anlegen', schluessel: 'GEHEIM123', kanal: 'Markt', status: 'Neu', positionen: [{ variante: 'Party', farbe: PARTY.merkmale.farbe[0].wert, groesse: 'Mini', pers: 'BELLA' }], preis: 13, kunde: 'Marktstand' }).bestellung.nr;
    await page.click('#tab-bestellungen button:has-text("Aktualisieren")');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await expect(k.locator('input[id^="mk-"]')).toHaveValue('MK-2026-310');
    await k.locator('.best-schritt button:has-text("Übergeben")').click();
    await expect(page.locator('#statusText')).toHaveText(/Übergeben ✓/);
    expect(t.serien[2].slice(0, 3)).toEqual(['MK-2026-310', 'markt', 'Party, ' + PARTY.merkmale.farbe[0].wert + ', Mini, BELLA']);
  });

  test('Etsy-Bestellung Traumfänger + Krone: MK-Nummer nur für die Krone; Rechnung ohne „Hundekrone“ beim Traumfänger, Adresse ohne Land und Großbuchstaben', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    const nr = t.post({ aktion: 'anlegen', schluessel: 'GEHEIM123', kanal: 'Etsy', status: 'In Arbeit', plattformNr: '4243100400',
      positionen: [{ variante: 'Traumfänger klein', farbe: 'Natur', groesse: '', pers: '' },
        { variante: 'Party', farbe: PARTY.merkmale.farbe[0].wert, groesse: 'Mini', pers: 'BELLA' }],
      preis: 25, kunde: 'Luca Adomeit', adresse: 'Scheidtstraße 62, 42369 WUPPERTAL, DEUTSCHLAND' }).bestellung.nr;
    await page.click('#tab-bestellungen button:has-text("Aktualisieren")');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await expect(k.locator('.best-details')).toContainText('Scheidtstraße 62');
    await expect(k.locator('.best-details')).toContainText('42369 Wuppertal');
    await expect(k.locator('.best-details')).not.toContainText(/DEUTSCHLAND|WUPPERTAL/);
    const felder = k.locator('.serien input[id^="mk-"]');
    await expect(felder).toHaveCount(1);                                      // nur die Krone
    await expect(felder.first()).toHaveValue('MK-2026-310');
    await expect(k.locator('.serien')).not.toContainText('Traumfänger');
    // Vorschau: zeigt die Rechnung mit MK-Nummer, speichert aber nichts
    await k.getByRole('button', { name: 'Rechnungsvorschau' }).click();
    const vor = page.frameLocator('#druckAnsicht iframe');
    await expect(vor.locator('.entwurf')).toHaveText('ENTWURF');
    await expect(vor.locator('tbody tr').nth(1)).toContainText('MK-Nummer: MK-2026-310');
    await expect(vor.locator('body')).toContainText('R-01272');
    await page.locator('#druckAnsicht').getByRole('button', { name: 'Schließen' }).click();
    expect((t.blatt('Rechnungen') || []).length).toBeLessThanOrEqual(1);     // höchstens der Kopf, keine Rechnung
    expect(t.serien).toHaveLength(3);
    await k.getByRole('button', { name: 'Rechnung erstellen' }).click();      // zuerst die Rechnung
    await expect(page.locator('#statusText')).toContainText('ist festgeschrieben');
    expect(t.serien[2].slice(0, 3)).toEqual(['MK-2026-310', 'etsy', 'Party, ' + PARTY.merkmale.farbe[0].wert + ', Mini, BELLA']);
    expect(t.serien[2].slice(6)).toEqual([nr, 'R-01272']);                   // Rechnungsnr. gleich in Saras Liste
    expect(t.serien.filter(z => /Traumfänger/.test(z[2] || ''))).toHaveLength(0);
    const re = page.frameLocator('#druckAnsicht iframe');
    await expect(re.locator('body')).toContainText('Traumfänger klein, Natur');
    await expect(re.locator('body')).not.toContainText('Hundekrone Traumfänger');
    await expect(re.locator('body')).toContainText('Handgemachte Hundekrone Party');
    await expect(re.locator('body')).toContainText('42369 Wuppertal');
    await expect(re.locator('body')).not.toContainText(/DEUTSCHLAND|WUPPERTAL/);
    // MK-Nummer steht bei ihrer Krone, der Traumfänger hat keine
    const zeilen = re.locator('tbody tr');
    await expect(zeilen.nth(0)).not.toContainText('MK-');
    await expect(zeilen.nth(1)).toContainText('MK-Nummer: MK-2026-310');
    // zuletzt: versenden (ohne Sendungsnummer)
    await page.locator('#druckAnsicht').getByRole('button', { name: 'Schließen' }).click();
    await expect(k.locator('.serien')).toHaveCount(0);                        // Nummer ist schon vergeben
    page.once('dialog', d => d.accept());
    await k.getByRole('button', { name: 'Versenden', exact: true }).click();
    await expect(page.locator('#statusText')).toHaveText(/Als versendet markiert ✓/);
    expect(t.serien).toHaveLength(3);                                         // keine zweite Eintragung
  });

  test('Etsy: drei Traumfänger ohne Farbe und Größe – drei Positionen, Betrag aufgeteilt, keine MK-Nummer', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    const tf = { variante: 'Small dreamcatcher / naturally beautiful', farbe: '', groesse: '', pers: '' };
    const nr = t.post({ aktion: 'anlegen', schluessel: 'GEHEIM123', kanal: 'Etsy', status: 'In Arbeit', plattformNr: '4260082874',
      positionen: [tf, tf, tf], preis: 36, kunde: 'Maren Muster', adresse: 'Weg 1, 47829 Krefeld' }).bestellung.nr;
    await page.click('#tab-bestellungen button:has-text("Aktualisieren")');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await expect(k.locator('.was-naehen li')).toHaveCount(3);
    await expect(k.locator('.was-naehen li').first()).toContainText('Kleiner Traumfänger / natürlich schön');
    await expect(k.locator('.serien')).toHaveCount(0);                        // Traumfänger: keine MK-Nummer
    await k.getByRole('button', { name: 'Rechnungsvorschau' }).click();
    const zeilen = page.frameLocator('#druckAnsicht iframe').locator('tbody tr');
    await expect(zeilen).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      await expect(zeilen.nth(i)).toContainText('Kleiner Traumfänger / natürlich schön');   // auf Deutsch, auch wenn Etsy Englisch liefert
      await expect(zeilen.nth(i)).not.toContainText(/Größe|Personalisierung|,\s*,/);
      await expect(zeilen.nth(i)).toContainText('12,00');
    }
    await expect(page.frameLocator('#druckAnsicht iframe').locator('.summe')).toContainText('€ 36,00');
  });

  test('nur ein Traumfänger: keine MK-Felder, Versenden geht ohne MK-Nummer', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    const nr = t.post({ aktion: 'anlegen', schluessel: 'GEHEIM123', kanal: 'Etsy', status: 'In Arbeit', plattformNr: '4243100401',
      positionen: [{ variante: 'Traumfänger klein', farbe: 'Lila', groesse: '', pers: '' }], preis: 12, kunde: 'Lia', adresse: 'Weg 1, 76137 Karlsruhe' }).bestellung.nr;
    await page.click('#tab-bestellungen button:has-text("Aktualisieren")');
    const k = page.locator(`.best[data-nr="${nr}"]`);
    await k.locator('summary').first().click();
    await expect(k.locator('.serien')).toHaveCount(0);
    await k.getByRole('button', { name: 'Ohne Rechnung versenden' }).click();
    page.once('dialog', d => d.accept());
    await k.locator('button:has-text("Als versendet markieren")').click();
    await expect(page.locator('#statusText')).toHaveText(/Als versendet markiert ✓$/);
    expect(t.serien).toHaveLength(3);                                         // Liste unverändert
  });

  test('Einstellungen zeigen die zuletzt vergebene MK-Nummer', async ({ page }) => {
    await openAdmin(page, [], { seite: '#einstellungen', api: true, serienliste: liste() });
    await page.click('button[onclick="saveSchnittstelle()"]');
    await expect(page.locator('#schnittstelleStatus')).toContainText('Seriennummernliste: zuletzt MK-2025-309');
  });
});

test.describe('Admin: Verkauf über Etsy/Amazon in einem Schritt', () => {
  const liste = () => [['(SN) Seriennnummer', 'Verkaufsplattform', 'Produktbezeichnung / Typ', 'Herstellungsdatum', 'Herstellername & Kontakt', 'Verweis auf Sicherheits-/Risikoakte'],
    ['MK-2025-309', 'etsy', 'Gross, grün', '10.11.2026', 'Hersteller', 'Risikoakte_Hundekrone_2025.xlsx'], ['MK-2025-310', '', '', '', '', '']];

  test('Amazon „Schon verschickt“: Bestellnummer, Sendung, MK-Nummer und Rechnung in einem Rutsch', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    await page.click('#btnNeueBestellung');
    await page.selectOption('#bfKanal', 'Amazon');
    await page.fill('#bfPlattformNr', '302-1234567-1234567');
    await page.fill('#bfKunde', 'Elly Muster');
    await page.check('#bfDirekt');
    await expect(page.locator('#bfMk-0')).toHaveValue('MK-2026-310');
    await expect(page.locator('#bfStatus')).toHaveCount(0);
    await page.fill('#bfSendung', '00340434123456789012');
    await page.fill('#bfRechnung', 'RE-8');
    await expect(page.locator('#bfSpeichern')).toHaveText('Speichern als versendet');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/KW-\d{8}-\d{3} gespeichert ✓ MK-Nummern: MK-2026-310/);
    const b = t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0];
    expect(b).toMatchObject({ kanal: 'Amazon', status: 'Versendet', plattformNr: '302-1234567-1234567', sendungsnummer: '00340434123456789012', seriennummern: 'MK-2026-310', rechnungsnr: 'RE-8' });
    expect(t.serien[2].slice(0, 2)).toEqual(['MK-2026-310', 'amazon']);
    await expect(page.locator(`.best[data-nr="${b.nr}"] .best-details`)).toContainText('Amazon-Nr. 302-1234567-1234567');
  });

  test('zwei Kronen: zwei MK-Nummern vorgeschlagen; ohne Haken bleibt die Liste unberührt', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    await page.click('#btnNeueBestellung');
    await page.fill('#bfKunde', 'Etsy Kundin');
    await page.check('#bfDirekt');
    await expect(page.locator('#bfMk-0')).toHaveValue('MK-2026-310');
    await page.click('.bf button:has-text("+ weitere Krone")');
    await expect(page.locator('#bfMk-1')).toHaveValue('MK-2026-311');
    await page.uncheck('#bfMkAn');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/KW-\d{8}-\d{3} gespeichert ✓$/);
    expect(t.serien).toHaveLength(3);
    expect(t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0].status).toBe('Versendet');
  });
});

test.describe('Admin: Instagram, Sonstiges, Rechnung nachtragen', () => {
  const liste = () => [['(SN) Seriennnummer', 'Verkaufsplattform', 'Produktbezeichnung / Typ', 'Herstellungsdatum', 'Herstellername & Kontakt', 'Verweis auf Sicherheits-/Risikoakte'],
    ['MK-2025-309', 'etsy', 'Gross, grün', '10.11.2026', 'Hersteller', 'Risikoakte_Hundekrone_2025.xlsx']];

  test('Instagram ist ein eigener Kanal, Zahlung PayPal, ohne Plattform-Nummer', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    await page.selectOption('#bfKanal', 'Instagram');
    await expect(page.locator('#bfPlattformNr')).toHaveCount(0);
    await page.fill('#bfKunde', 'Insta Kundin');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/KW-\d{8}-\d{3} gespeichert ✓/);
    expect(t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0]).toMatchObject({ kanal: 'Instagram', zahlung: 'PayPal' });
  });

  test('Sonstiges: freie Bezeichnung und Preis, ohne Bezeichnung wird nicht gespeichert', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    await page.fill('#bfKunde', 'Etsy Kundin');
    await page.locator('.bf-pos select').first().selectOption('Sonstiges (freie Bezeichnung)');
    const bez = page.locator('.bf-pos input[placeholder^="z. B. Zahlen-Set"]');
    await expect(bez).toBeVisible();
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Bezeichnung eintragen/);
    await bez.fill('Zahlen-Set 1–9');
    await page.locator('.bf-pos input[type="number"]').fill('9.5');
    await page.locator('.bf-pos input[type="number"]').dispatchEvent('change');
    await expect(page.locator('#bfSumme')).toContainText('9,50');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/KW-\d{8}-\d{3} gespeichert ✓/);
    const b = t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0];
    expect(b).toMatchObject({ variante: 'Zahlen-Set 1–9', preis: 9.5 });
    expect(t.post({ aktion: 'lager', schluessel: 'GEHEIM123' }).bewegungen).toEqual([]);
  });

  test('Rechnungsnummer unter „Weitere Aktionen“ nachtragen, landet auch in Saras Liste', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: liste() });
    t.post({ aktion: 'versenden', schluessel: 'GEHEIM123', nr: 'KW-20261001-003', sendungsnummer: '', mail: false, seriennummern: ['MK-2026-310', 'MK-2026-311'] });
    await page.reload();
    await page.click('#bestFilterLeiste [data-filter="erledigt"]');
    const k = page.locator('.best[data-nr="KW-20261001-003"]');
    await k.locator('summary').first().click();
    await k.locator('.best-mehr summary').click();
    await k.locator('input[id^="re2-"]').fill('RE-2026-0050');
    await k.locator('.best-mehr button:has-text("Speichern")').click();
    await expect(page.locator('#statusText')).toHaveText(/Rechnungsnummer gespeichert ✓/);
    const re = t.serien[0].indexOf('Rechnungsnr.');
    expect(t.serien.slice(2).map(z => z[re])).toEqual(['RE-2026-0050', 'RE-2026-0050']);
    await expect(k.locator('.best-details')).toContainText('Rechnung RE-2026-0050');
  });
});

test.describe('Admin: Spende', () => {
  test('Spende: Preis fest 0 €, Zahlung „Keine“, „Persönlich übergeben“ in der Karte', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    await page.click('#btnNeueBestellung');
    await page.selectOption('#bfKanal', 'Spende');
    await expect(page.locator('label[for="bfKunde"]')).toHaveText('Beschenkt / gesponsert an');
    await expect(page.locator('#bfZahlung')).toHaveValue('Keine (Spende)');
    await expect(page.locator('.bf-pos input[type="number"]')).toBeDisabled();
    await expect(page.locator('#bfSumme')).toContainText('0,00');
    await page.fill('#bfKunde', 'Tierheim Bruchsal');
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/KW-\d{8}-\d{3} gespeichert ✓/);
    const b = t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0];
    expect(b).toMatchObject({ kanal: 'Spende', preis: 0, zahlung: 'Keine (Spende)' });
    const k = page.locator(`.best[data-nr="${b.nr}"]`);
    await k.locator('button:has-text("In Arbeit nehmen")').first().click();
    await k.locator('button:has-text("Persönlich übergeben")').click();
    await expect(page.locator('#statusText')).toHaveText(/Übergeben ✓/);
    expect(t.post({ aktion: 'bestellungen', schluessel: 'GEHEIM123' }).bestellungen[0].status).toBe('Übergeben');
  });
});

test.describe('Admin: Anmeldung ohne gespeichertes Passwort', () => {
  test('erster Start: Passwort festlegen; danach wird gefragt; nichts im Klartext gespeichert', async ({ page }) => {
    await page.route(/^https?:\/\/(?!localhost)/, r => r.abort());
    await page.goto('/admin.html');
    await expect(page.locator('#loginKnopf')).toHaveText('Passwort festlegen');
    await page.fill('#loginPassword', 'kurz');
    await page.click('#loginKnopf');
    await expect(page.locator('#loginError')).toHaveText(/mindestens 8 Zeichen/);
    await page.fill('#loginPassword', 'Krone-2026!');
    await page.fill('#loginPassword2', 'Krone-2026?');
    await page.click('#loginKnopf');
    await expect(page.locator('#loginError')).toHaveText(/nicht gleich/);
    await page.fill('#loginPassword2', 'Krone-2026!');
    await page.click('#loginKnopf');
    await expect(page.locator('#adminScreen')).toBeVisible();
    const speicher = await page.evaluate(() => JSON.stringify(localStorage));
    expect(speicher).not.toContain('Krone-2026!');
    expect(speicher).not.toContain('kronenwelt2024');
    await page.reload();
    await expect(page.locator('#loginScreen')).toBeVisible();
    await expect(page.locator('#loginKnopf')).toHaveText('Einloggen');
    await page.fill('#loginPassword', 'kronenwelt2024');               // altes Standardpasswort gilt nicht mehr
    await page.click('#loginKnopf');
    await expect(page.locator('#loginError')).toHaveText(/Falsches Passwort/);
    await page.fill('#loginPassword', 'Krone-2026!');
    await page.check('#loginMerken');
    await page.click('#loginKnopf');
    await expect(page.locator('#adminScreen')).toBeVisible();
    await page.reload();
    await expect(page.locator('#adminScreen')).toBeVisible();          // angemeldet bleiben
    await page.goto('/admin.html#einstellungen');
    await page.click('#tab-einstellungen button:has-text("Abmelden")');
    await expect(page.locator('#loginScreen')).toBeVisible();
    await page.reload();
    await expect(page.locator('#loginScreen')).toBeVisible();
  });

  test('Umstieg von 0.9: altes Klartext-Passwort wird ersetzt, Admin-Schlüssel geht weiter; neues Passwort verschlüsselt neu', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#einstellungen', api: true });
    expect(await page.evaluate(() => [localStorage.getItem('mkw_admin_pw'), !!localStorage.getItem('mkw_pw_pruef')])).toEqual([null, true]);
    await page.fill('#settingsPassword', 'Neues-Passwort-1');
    await page.uncheck('#settingsMerken');
    await page.click('button[onclick="savePasswort()"]');
    await expect(page.locator('#statusText')).toHaveText(/Neues Passwort gespeichert/);
    const enc = await page.evaluate(() => localStorage.getItem('mkw_api_schluessel_enc'));
    expect(await page.evaluate(e => decryptToken(e, 'Neues-Passwort-1'), enc)).toBe('GEHEIM123');
    expect(await page.evaluate(e => decryptToken(e, 'test'), enc)).toBe(null);
    expect(t).toBeTruthy();
  });
});

test.describe('Admin: Zugänge im Apps Script (Schnittstelle 1.8)', () => {
  test('Preise speichern läuft über das Apps Script, Token wird aus dem Browser gelöscht', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#produkte/preise', api: true, github: true, cloudinary: true });
    t.direkt.length = 0;                                                // beim Einrichten (noch ohne Schlüssel) zählt nicht
    await page.reload();
    await expect(page.locator('#statusText')).toHaveText(/Daten geladen/);
    expect(await page.evaluate(() => [localStorage.getItem('mkw_github_token'), localStorage.getItem('mkw_github_token_enc'), localStorage.getItem('mkw_cl_secret')])).toEqual([null, null, null]);
    await page.fill('#price_Party_Gross', '16.5');
    await page.evaluate(() => savePreise());
    await expect.poll(() => t.github.gespeichert.length).toBe(1);
    expect(t.github.gespeichert[0].datei).toBe('katalog.json');
    expect(JSON.parse(t.github.gespeichert[0].inhalt).produkte.find(p => p.name === 'Party').merkmale.groesse.find(g => g.wert === 'Gross').preis).toBe(16.5);
    expect(t.direkt).toEqual([]);                                       // kein direkter Aufruf bei GitHub
    await page.goto('/admin.html#einstellungen');
    await expect(page.locator('#githubServer')).toBeVisible();
    await expect(page.locator('#cloudServer')).toBeVisible();
    await expect(page.locator('#githubAlt')).toBeHidden();
  });

  test('Foto-Upload: Unterschrift vom Apps Script, das Secret ist nie im Browser', async ({ page }) => {
    await openAdmin(page, [], { seite: '#produkte/medien', api: true, github: true, cloudinary: true });
    let formular = '';
    await page.route(/api\.cloudinary\.com\/v1_1\/dw6amyijc\/image\/upload/, r => { formular = r.request().postData() || ''; r.fulfill({ json: { public_id: 'party-test' } }); });
    const id = await page.evaluate(async () => (await cloudinaryUpload(new Blob(['x'], { type: 'image/jpeg' }), { public_id: 'party-test', overwrite: 'true' }, 'image')).public_id);
    expect(id).toBe('party-test');
    expect(formular).toContain('CL-KEY');
    expect(formular).toMatch(/name="signature"\r\n\r\n[0-9a-f]{40}/);
    expect(formular).not.toContain('CL-SECRET');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('CL-SECRET');
  });
});

test.describe('Admin: Startseite und neue Bestellungen', () => {
  const heuteText = () => { const h = new Date(); return String(h.getDate()).padStart(2, '0') + '.' + String(h.getMonth() + 1).padStart(2, '0') + '.' + h.getFullYear(); };
  const shopBestellung = (t, name) => t.post({ variante: 'Party', farbe: 'Rosa mit Punkten', groesse: 'Gross', hundename: 'NALA', preis: '15,00',
    kunde_name: name, kunde_email: 'm@example.de', lieferadresse: 'Weg 1, 76137 Karlsruhe, DE' }).bestellnr;

  test('„Jetzt wichtig“ zeigt nur Aufgaben mit den Bestellungen darin; Fotos und Videos stehen unter „Shop pflegen“', async ({ page }) => {
    await openAdmin(page, [], { seite: '', api: true });
    await expect(page.locator('#startTodo .todo-best')).toHaveCount(2);
    await expect(page.locator('#startTodo .todo-best').first()).toContainText('Kim Muster');
    await expect(page.locator('#startTodo .todo-best').first().locator('.alter')).toHaveClass(/warn/);
    await expect(page.locator('#startTodo')).not.toContainText('Video');
    await expect(page.locator('#startPflegeKarte')).not.toHaveAttribute('open', '');
    await expect(page.locator('#startPflegeZahl')).toHaveText(/\d+ Hinweise?/);
    await page.click('#startPflegeKarte > summary');
    await expect(page.locator('#startPflege .todo').first()).toBeVisible();
    await expect(page.locator('#startLage')).toHaveText('2 neue Bestellungen');
    await page.locator('#startTodo .todo-best').nth(1).click();
    await expect(page.locator('.best[data-nr="KW-20260408-000"]')).toHaveAttribute('open', '');
  });

  test('„+ Verkauf erfassen“ öffnet gleich das Formular', async ({ page }) => {
    await openAdmin(page, [], { seite: '', api: true });
    await page.click('button:has-text("+ Verkauf erfassen")');
    await expect(page).toHaveURL(/#bestellungen$/);
    await expect(page.locator('#bfKanal')).toBeVisible();
  });

  test('Zahlen des Monats: ohne Storno, Spenden extra, Vergleich zum Vormonat, Jahresumsatz', async ({ page }) => {
    await openAdmin(page, [], { seite: '' });
    const s = await page.evaluate(() => startStatistik([
      { datum: '03.11.2026', preis: 39, kanal: 'Markt', status: 'Übergeben', variante: 'Party' },
      { datum: '10.11.2026', preis: 29, kanal: 'Webshop', status: 'Versendet', variante: 'Einfarbig, Glitzer', farbe: 'Grün, Blau', groesse: 'Mini, Gross' },
      { datum: '11.11.2026', preis: 15, kanal: 'Webshop', status: 'Storniert', variante: 'Party' },
      { datum: '12.11.2026', preis: 0, kanal: 'Spende', status: 'Übergeben', variante: 'Party, Party', farbe: 'Rosa, Grau', groesse: 'Mini, Mini' },
      { datum: '20.10.2026', preis: 50, kanal: 'Etsy', status: 'Versendet', variante: 'Glitzer' },
      { datum: '20.12.2025', preis: 99, kanal: 'Etsy', status: 'Versendet', variante: 'Glitzer' }
    ], new Date(2026, 10, 13)));
    expect(s.monat).toEqual({ umsatz: 68, anzahl: 2, kronen: 3, spenden: 2, kanaele: { Markt: 39, Webshop: 29 } });
    expect(s.vormonat).toMatchObject({ umsatz: 50, anzahl: 1 });
    expect(s.jahresumsatz.umsatz).toBe(118);
    const jan = await page.evaluate(() => startStatistik([{ datum: '15.12.2025', preis: 10, kanal: 'Etsy', status: 'Neu', variante: 'Party' }], new Date(2026, 0, 5)));
    expect(jan.vormonat.umsatz).toBe(10);                                   // Vormonat über den Jahreswechsel
  });

  test('Kleinunternehmergrenze: Balken, Warnung ab 80 %, deutlicher Hinweis darüber', async ({ page }) => {
    await openAdmin(page, [], { seite: '', api: true });
    const setze = async summe => {
      await page.evaluate(([summe, d]) => { bestellungen = [{ nr: 'KW-X', datum: d, preis: summe, kanal: 'Etsy', status: 'Versendet', variante: 'Party' }]; renderStartMonat(); }, [summe, heuteText()]);
    };
    await setze(5000);
    await expect(page.locator('#startMonat .grenze')).not.toHaveClass(/knapp|drueber/);
    await expect(page.locator('#startMonat .grenze')).toContainText('von 25.000 €');
    await setze(21000);
    await expect(page.locator('#startMonat .grenze')).toHaveClass(/knapp/);
    await expect(page.locator('#startMonat .grenze')).toContainText('Es wird knapp');
    await setze(26000);
    await expect(page.locator('#startMonat .grenze')).toHaveClass(/drueber/);
    await expect(page.locator('#startMonat .grenze')).toContainText('Steuerberater');
    await expect(page.locator('#startMonat .kanal-balken')).toContainText('26.000 €');
  });

  test('Zähler an „Bestellungen“ und im Titel; verschwindet, sobald nichts mehr neu ist', async ({ page }) => {
    await openAdmin(page, [], { seite: '', api: true });
    const zahl = page.locator('#navZahlBestellungen');
    await expect(zahl).toHaveText('2');
    await expect(page).toHaveTitle('(2) Kronenwelt Admin');
    for (const nr of ['KW-20261001-003', 'KW-20260408-000']) await page.evaluate(n => statusSpeichern(n, 'In Arbeit', {}), nr);
    await expect(zahl).toBeHidden();
    await expect(page).toHaveTitle('Kronenwelt Admin');
  });

  test('neue Bestellung kommt von selbst: Meldung, Zähler, Punkt „neu für dich“ – auf der Bestellseite nur ein Hinweis', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '', api: true });
    await expect(page.locator('#navZahlBestellungen')).toHaveText('2');
    await expect(page.locator('#startTodo .frisch-punkt')).toHaveCount(0);       // alte Bestellungen gelten als gesehen
    const nr = shopBestellung(t, 'Mona Mogel');
    await page.evaluate(() => bestellAbgleich());
    await expect(page.locator('#statusText')).toHaveText('Neue Bestellung: Mona Mogel · Party');
    await expect(page.locator('#navZahlBestellungen')).toHaveText('3');
    await expect(page.locator('#startTodo .todo-best').filter({ hasText: 'Mona Mogel' }).locator('.frisch-punkt')).toHaveCount(1);
    // Bestellseite: Punkt beim ersten Ansehen, danach nicht mehr
    await page.click('.nav-item[data-nav="bestellungen"]');
    await expect(page.locator(`.best[data-nr="${nr}"] .frisch-punkt`)).toHaveCount(1);
    // Während Sara auf der Bestellseite ist: nichts umbauen, nur Hinweis
    await page.locator(`.best[data-nr="${nr}"] summary`).first().click();
    shopBestellung(t, 'Nora Neu');
    await page.evaluate(() => bestellAbgleich());
    await expect(page.locator('#bestNeuHinweis')).toBeVisible();
    await expect(page.locator('#bestNeuHinweis')).toContainText('Eine neue Bestellung');
    await expect(page.locator('#bestListe .best')).toHaveCount(3);
    await expect(page.locator('#navZahlBestellungen')).toHaveText('4');
    await page.click('#bestNeuHinweis button');
    await expect(page.locator('#bestListe .best')).toHaveCount(4);
    await expect(page.locator('#bestNeuHinweis')).toBeHidden();
    await page.click('.nav-item[data-nav="start"]');
    await page.click('.nav-item[data-nav="bestellungen"]');
    await expect(page.locator('#bestListe .frisch-punkt')).toHaveCount(0);
  });
});


// ============================================================
// Etsy: verbinden und neue Bestellungen holen
// ============================================================
test.describe('Admin: Etsy', () => {
  const etsyBestellung = id => ({ receipt_id: id, status: 'paid', name: 'Erika Etsy', created_timestamp: Math.floor(Date.now() / 1000) + 3600,
    formatted_address: 'Erika Etsy\nHundeweg 3\n76131 Karlsruhe', grandtotal: { amount: 1500, divisor: 100 },
    transactions: [{ title: 'Personalisierte Hundekrone, blau', quantity: 1, sku: 'KR-PARTY-ROSA-GR', variations: [{ formatted_name: 'Personalisierung', formatted_value: 'BELLO' }] }] });
  // Etsy nachstellen: die Anmeldeseite schickt sofort mit Code und state zurück zur Admin-Seite
  const etsySeite = page => page.route(/www\.etsy\.com\/oauth\/connect/, r => {
    const state = new URL(r.request().url()).searchParams.get('state');
    r.fulfill({ status: 302, headers: { location: 'http://localhost:4173/admin.html?code=CODE&state=' + state } });
  });

  test('ohne Zugang im Apps Script: Hinweis, was einzutragen ist', async ({ page }) => {
    await openAdmin(page, [], { seite: '#einstellungen', api: true });
    await expect(page.locator('#etsyStatus')).toContainText('ETSY_KEYSTRING');
    await expect(page.locator('#etsyKnoepfe')).not.toContainText('Mit Etsy verbinden');
  });

  test('verbinden: weiter zu Etsy, zurück mit Code, Code wird eingelöst und steht nicht mehr in der Adresse', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#einstellungen', api: true, etsy: {} });
    await etsySeite(page);
    await expect(page.locator('#etsyStatus')).toContainText('Zugriff auf den Shop erlauben');
    await page.getByRole('button', { name: 'Mit Etsy verbinden' }).click();
    await expect(page.locator('#etsyStatus')).toContainText('Mit dem Etsy-Shop verbunden');
    expect(page.url()).toBe('http://localhost:4173/admin.html#einstellungen');
    expect(JSON.parse(t.props.ETSY_TOKEN).refresh).toBe('ETSY-RT-1');
    // Weder Secret noch Tokens sind je im Browser gelandet
    const speicher = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
    expect(speicher).not.toMatch(/ETSY-SECRET|ETSY-AT|ETSY-RT/);
  });

  test('Etsy lehnt ab oder der state passt nicht: klare Meldung, nicht verbunden', async ({ page }) => {
    await openAdmin(page, [], { seite: '#einstellungen', api: true, etsy: {} });
    await page.goto('/admin.html?code=CODE&state=FREMD');
    await expect(page.locator('#etsyStatus')).toContainText('abgelaufen');
    await expect(page.locator('#etsyKnoepfe')).toContainText('Mit Etsy verbinden');
    await page.goto('/admin.html?error=access_denied&state=X');
    await expect(page.locator('#etsyStatus')).toContainText('nicht erlaubt');
  });

  test('Etsy verbunden: „+ Bestellung“ startet mit Amazon; Etsy von Hand nur mit Bestellnummer und nie doppelt', async ({ page }) => {
    const etsy = { receipts: [etsyBestellung(98765)] };
    const t = await openAdmin(page, [], { seite: '#einstellungen', api: true, etsy });
    await etsySeite(page);
    await page.getByRole('button', { name: 'Mit Etsy verbinden' }).click();
    await expect(page.locator('#etsyStatus')).toContainText('Mit dem Etsy-Shop verbunden');
    await page.goto('/admin.html#bestellungen');
    await page.getByRole('button', { name: 'Aktualisieren' }).click();
    await expect(page.locator('#bestListe')).toContainText('Erika Etsy');
    const zeilen = t.daten.length;
    await page.click('#btnNeueBestellung');
    await expect(page.locator('#bfKanal')).toHaveValue('Amazon');
    await expect(page.locator('#bfEtsyHinweis')).toHaveCount(0);
    await page.selectOption('#bfKanal', 'Etsy');
    await expect(page.locator('#bfEtsyHinweis')).toContainText('kommen von selbst');
    await page.fill('#bfKunde', 'Erika Etsy');
    await page.click('#bfSpeichern');                                   // ohne Etsy-Nummer
    await expect(page.locator('#statusText')).toContainText('Etsy-Bestellnummer eintragen');
    await page.fill('#bfPlattformNr', '98765');                         // schon vom Abruf übernommen
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toContainText('steht schon in der Liste');
    expect(t.daten.length).toBe(zeilen);
    await page.fill('#bfPlattformNr', '11111');                         // ältere Bestellung von vor dem Verbinden
    await page.click('#bfSpeichern');
    await expect(page.locator('#statusText')).toHaveText(/Bestellung KW-\d{8}-\d{3} gespeichert/);
    expect(t.daten.length).toBe(zeilen + 1);
  });

  test('„Etsy-Artikel abgleichen“ füllt das Blatt und meldet, wie viele noch offen sind', async ({ page }) => {
    const preis = { amount: 1200, divisor: 100 };
    const etsy = { listings: [{ listing_id: 1, title: 'Personalisierte handgemachte Hundekrone, individuelle Krone, perfekt für Geburtstag und Fotoshooting mit Hund, berry', price: preis },
      { listing_id: 2, title: 'Leo Handytasche', price: preis }] };
    const t = await openAdmin(page, [], { seite: '#einstellungen', api: true, etsy });
    await etsySeite(page);
    await page.getByRole('button', { name: 'Mit Etsy verbinden' }).click();
    await page.getByRole('button', { name: 'Etsy-Artikel abgleichen' }).click();
    await expect(page.locator('#statusText')).toHaveText(/2 Etsy-Artikel im Blatt „Etsy-Artikel“ \(2 neu\), 1 noch ohne Krone/);
    expect(t.blatt('Etsy-Artikel').length).toBe(3);
  });

  test('„Aktualisieren“ holt neue Etsy-Bestellungen in die Liste; ein zweites Mal kommt nichts doppelt', async ({ page }) => {
    const etsy = { receipts: [] };
    const t = await openAdmin(page, [], { seite: '#einstellungen', api: true, etsy });
    await etsySeite(page);
    await page.getByRole('button', { name: 'Mit Etsy verbinden' }).click();
    await expect(page.locator('#etsyStatus')).toContainText('Mit dem Etsy-Shop verbunden');
    etsy.receipts.push(etsyBestellung(98765));
    await page.goto('/admin.html#bestellungen');
    await page.getByRole('button', { name: 'Aktualisieren' }).click();
    await expect(page.locator('#statusText')).toHaveText(/1 neue Etsy-Bestellung übernommen/);
    await expect(page.locator('#bestListe')).toContainText('Erika Etsy');
    const zeilen = t.daten.length;
    await page.getByRole('button', { name: 'Aktualisieren' }).click();
    await expect(page.locator('#statusText')).toHaveText(/Bestellungen aktualisiert/);
    expect(t.daten.length).toBe(zeilen);
  });
});

// ============================================================
// Rechnungen (ersetzt Papierkram) und zweiter Etsy-Shop
// ============================================================
// Bestellung von Hand auf „Versendet“ setzen (wie unter „Weitere Aktionen“)
async function alsVersendetSetzen(karte) {
  await karte.locator('.best-mehr > summary').click();
  await karte.locator('select[id^="st-"]').selectOption('Versendet');
  await expect(karte.page().locator('#statusText')).toContainText('Versendet ✓');
  await karte.page().click('#bestFilterLeiste [data-filter="erledigt"]');        // steht jetzt unter „Erledigt“
}

test.describe('Admin: Rechnungen', () => {
  test('neue Bestellung mit Kronen: „Rechnung erstellen“ öffnet den Versand mit MK-Feldern statt einer Rechnung ohne MK-Nummern', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true, serienliste: [['(SN) Seriennnummer', 'Verkaufsplattform', 'Produktbezeichnung / Typ', 'Herstellungsdatum', 'Herstellername & Kontakt', 'Verweis auf Sicherheits-/Risikoakte'], ['MK-2026-309', 'Etsy', 'Krone', '', '', '']] });
    const karte = page.locator('.best[data-nr="KW-20261001-003"]');
    await karte.locator('summary').first().click();
    await karte.locator('.re-aktion').getByRole('button', { name: 'Rechnung erstellen' }).click();
    await expect(page).toHaveURL(/#bestellungen$/);                         // bleibt bei der Bestellung
    await expect(karte.locator('.re-aktion button')).toHaveCount(0);       // nur noch der Knopf im Versand-Abschnitt
    await expect(karte.locator('.versand-box input[id^="mk-"]')).toHaveCount(2);   // je Krone ein MK-Feld
    await expect(karte.locator('.versand-box input[id^="mk-"]').first()).not.toHaveValue('');
    await expect(page.locator('#statusText')).toContainText('MK-Nummer prüfen');
    await karte.locator('.versand-box').getByRole('button', { name: 'Rechnung erstellen' }).click();
    await expect(page.locator('#statusText')).toContainText('Rechnung R-01272 ist festgeschrieben');
    const druck = page.frameLocator('#druckAnsicht iframe');
    await expect(druck.locator('tbody tr').first()).toContainText(/MK-Nummer: MK-\d{4}-\d{3}/);
    await expect(druck.locator('tbody tr').nth(1)).toContainText(/MK-Nummer: MK-\d{4}-\d{3}/);
    expect(t.blatt('Rechnungen').length).toBe(2);                         // Kopf + eine Rechnung
  });

  test('aus einer Bestellung: Entwurf mit Anschrift und Positionen, festschreiben als R-01272, drucken', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const karte = page.locator('.best[data-nr="KW-20261001-003"]');
    await karte.locator("summary").first().click();
    await alsVersendetSetzen(karte);                          // schon verschickt, noch ohne Rechnung → Rechnung von Hand
    await karte.getByRole('button', { name: 'Rechnung erstellen' }).click();
    await expect(page).toHaveURL(/#rechnungen$/);
    await expect(page.locator('#reEntwurf')).toContainText('Bekommt beim Festschreiben die Nummer R-01272');
    await expect(page.locator('#reEmpfaenger')).toHaveValue('Kim Muster\nMoorblick 4\n24329 Dannau');
    await expect(page.locator('#reBetreff')).toHaveValue('Bestellung KW-20261001-003');
    await expect(page.locator('#reHinweis')).toHaveValue('Bezahlt per PayPal am 01.10.2026');
    // zwei Kronen mit Katalogpreis, Rest als Ausgleich: Summe = Bestellbetrag
    await expect(page.locator('.re-pos tbody tr').first().locator('textarea')).toHaveValue(/Handgemachte Hundekrone Einfarbig, Grün, Größe Extra Mini\nPersonalisierung: FRIDOLIN/);
    await expect(page.locator('#reSumme')).toHaveText('€ 29,00');
    await expect(page.locator('#reHinweise')).toHaveText('');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Rechnung festschreiben' }).click();
    await expect(page.locator('#statusText')).toContainText('Rechnung R-01272 ist festgeschrieben');
    await expect(page.locator('.re-zeile[data-nr="R-01272"]')).toContainText('€ 29,00');
    expect(t.daten[3][t.daten[0].indexOf('Rechnungsnr.')]).toBe('R-01272');
    await page.locator('.re-zeile[data-nr="R-01272"]').getByRole('button', { name: 'Drucken / PDF' }).click();
    const fenster = page.frameLocator('#druckAnsicht iframe');
    await expect(fenster.locator('h1')).toHaveText('Rechnung');
    await expect(fenster.locator('body')).toContainText('R-01272');
    await expect(fenster.locator('body')).toContainText('Gemäß § 19 UStG');
    await expect(fenster.locator('.summe')).toContainText('€ 29,00');
    await expect.poll(() => page.locator('#druckAnsicht iframe').evaluate(f => f.contentDocument.title)).toMatch(/^Rechnung_R-01272_Kim_Muster_2026-/);
    await page.locator('#druckAnsicht').getByRole('button', { name: 'Schließen' }).click();
    // zurück bei der Bestellung: kein zweites „Rechnung erstellen“, sondern drucken
    await page.goto('/admin.html#bestellungen');
    await page.click('#bestFilterLeiste [data-filter="erledigt"]');
    await page.locator(".best[data-nr=\"KW-20261001-003\"] > summary").click();
    await expect(page.locator('.best[data-nr="KW-20261001-003"] .re-aktion')).toContainText('Rechnung R-01272');
    await expect(page.locator('.best[data-nr="KW-20261001-003"]').getByRole('button', { name: 'Rechnung erstellen' })).toHaveCount(0);
  });

  test('freie Rechnung über 250 € braucht die Anschrift; Storno erzeugt -S und markiert die alte', async ({ page }) => {
    const t = await openAdmin(page, [], { seite: '#rechnungen', api: true });
    await expect(page.locator('#reInhalt')).toContainText('die Nummer R-01272');
    await page.getByRole('button', { name: '+ Rechnung' }).click();
    await page.fill('#reEmpfaenger', 'Messe GmbH');
    await page.getByLabel('Beschreibung 1').fill('Sonderanfertigung Messe-Deko');
    await page.getByLabel('Preis 1').fill('485');
    await expect(page.locator('#reHinweise')).toContainText('Über 250 € braucht die Rechnung Name und vollständige Anschrift');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Rechnung festschreiben' }).click();
    await expect(page.locator('#statusText')).toContainText('Über 250 €');
    expect(t.blatt('Rechnungen').length).toBe(1);
    await page.fill('#reEmpfaenger', 'Messe GmbH\nMesseplatz 1\n68161 Mannheim');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Rechnung festschreiben' }).click();
    await expect(page.locator('.re-zeile[data-nr="R-01272"]')).toContainText('€ 485,00');
    page.once('dialog', d => d.accept('Doppelt berechnet'));
    await page.getByRole('button', { name: 'Weitere Aktionen zu R-01272', exact: true }).click();
    await page.locator('.re-zeile[data-nr="R-01272"]').getByRole('button', { name: 'Stornieren' }).click();
    await expect(page.locator('.re-zeile[data-nr="R-01272-S"]')).toContainText('€ -485,00');
    await expect(page.locator('.re-zeile[data-nr="R-01272"]')).toContainText('storniert durch R-01272-S');
    await expect(page.locator('.re-zeile[data-nr="R-01272"] .re-status')).toHaveText('Storniert');
    await page.getByRole('button', { name: 'Weitere Aktionen zu R-01272', exact: true }).click();
    await expect(page.locator('.re-zeile[data-nr="R-01272"]').getByRole('button', { name: 'Stornieren' })).toHaveCount(0);
    await page.locator('.re-zeile[data-nr="R-01272-S"]').getByRole('button', { name: 'Drucken / PDF' }).click();
    const fenster = page.frameLocator('#druckAnsicht iframe');
    await expect(fenster.locator('h1')).toHaveText('Stornorechnung');
    await expect(fenster.locator('body')).toContainText('Doppelt berechnet');
  });

  test('Status wie Papierkram: Etsy-Rechnung gleich bezahlt, freie Rechnung offen → bezahlt; Filter; zweimal drucken', async ({ page }) => {
    await openAdmin(page, [], { seite: '#bestellungen', api: true });
    const karte = page.locator('.best[data-nr="KW-20261001-003"]');
    await karte.locator('summary').first().click();
    await alsVersendetSetzen(karte);
    await karte.getByRole('button', { name: 'Rechnung erstellen' }).click();
    await expect(page.locator('#reZahlung')).toHaveValue('PayPal');
    await expect(page.locator('#reBezahltAm')).toHaveValue('2026-10-01');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Rechnung festschreiben' }).click();
    const z1 = page.locator('.re-zeile[data-nr="R-01272"]');
    await expect(z1.locator('.re-status')).toHaveText('Bezahlt');
    await expect(z1).toContainText('01.10.2026 · PayPal');
    // freie Rechnung: offen, Fälligkeit zieht im Überweisungstext mit
    await page.getByRole('button', { name: '+ Rechnung' }).click();
    await expect(page.locator('#reZahlung')).toHaveValue('');
    await page.fill('#reFaellig', '2030-01-31');
    await expect(page.locator('#reHinweis')).toHaveValue(/bis zum 31\.01\.2030 auf/);
    await page.fill('#reEmpfaenger', 'Hundeschule Wuff');
    await page.getByLabel('Beschreibung 1').fill('Kronen für den Welpenkurs');
    await page.getByLabel('Preis 1').fill('60');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Rechnung festschreiben' }).click();
    const z2 = page.locator('.re-zeile[data-nr="R-01273"]');
    await expect(z2.locator('.re-status')).toHaveText('Offen');
    await expect(page.locator('.re-kachel.re-st-offen')).toContainText('€ 60,00');
    await expect(page.locator('.re-kachel.re-st-offen')).toContainText('1 Rechnung');
    await expect(page.locator('.re-kachel.re-st-bezahlt')).toContainText('€ 29,00');
    await page.getByRole('tab', { name: /Offen/ }).click();
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(1);
    await page.getByRole('tab', { name: /Alle/ }).click();
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(2);
    // Menü öffnet und schließt (Klick daneben)
    await page.getByRole('button', { name: 'Weitere Aktionen zu R-01273' }).click();
    await expect(page.locator('.re-menue')).toBeVisible();
    await page.locator('#tab-rechnungen h1').click();
    await expect(page.locator('.re-menue')).toHaveCount(0);
    await page.getByRole('button', { name: 'Weitere Aktionen zu R-01273' }).click();
    await z2.getByRole('button', { name: /Als bezahlt markieren/ }).click();
    await page.selectOption('#reZArt', 'Bar');
    await z2.getByRole('button', { name: 'Speichern' }).click();
    await expect(z2.locator('.re-status')).toHaveText('Bezahlt');
    await expect(page.locator('.re-kachel.re-st-offen')).toContainText('0 Rechnungen');
    await expect(page.locator('.re-kachel.re-st-bezahlt')).toContainText('€ 89,00');
    await page.fill('#reFSuche', 'wuff');
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(1);
    // dieselbe Rechnung lässt sich beliebig oft drucken
    for (let i = 0; i < 2; i++) {
      await z2.getByRole('button', { name: 'Drucken / PDF' }).click();
      await expect(page.frameLocator('#druckAnsicht iframe').locator('body')).toContainText('R-01273');
      await page.keyboard.press('Escape');
      await expect(page.locator('#druckAnsicht')).toHaveCount(0);
    }
  });

  test('überfällige Rechnung wird rot markiert', async ({ page }) => {
    await openAdmin(page, [], { seite: '#rechnungen', api: true });
    await page.evaluate(() => { rechnungen = [{ nr: 'R-01300', art: 'Rechnung', datum: '01.01.2026', faellig: '15.01.2026', empfaenger: 'A', gesamt: 10, positionen: [] }]; renderRechnungen(); });
    await expect(page.locator('.re-zeile[data-nr="R-01300"] .re-status')).toHaveText('Überfällig');
    await expect(page.locator('.re-kachel.re-st-ueberfaellig')).toContainText('€ 10,00');
    await expect(page.locator('.re-zeile[data-nr="R-01300"] .re-faellig')).toHaveClass(/re-rot/);
    // Ansehen öffnet die Rechnung ohne Druckdialog
    await page.getByRole('button', { name: 'Weitere Aktionen zu R-01300' }).click();
    await page.getByRole('button', { name: 'Ansehen' }).click();
    await expect(page.frameLocator('#druckAnsicht iframe').locator('body')).toContainText('R-01300');
  });

  test('Papierkram-CSV einlesen (Windows-1252): Entwürfe übersprungen, Liste, Kacheln, Suche, Original-PDF', async ({ page }) => {
    await openAdmin(page, [], { seite: '#rechnungen', api: true, drive: { dateien: ['Rechnung R-01271.pdf'] } });
    await expect(page.locator('.re-pk')).toContainText('noch in Papierkram');
    const csv = ['Rechnungsnr.;Betreff;Kunde;Land;Projekt;Kundennummer;Datum;Fälligkeitsdatum;Status;Typ;Netto;USt.;Brutto;Skonto;Bezahlt;letztes Bezahldatum;Notiz;Mahnungsdatum;Waren & Dienstleistungen',
      'R-01271;Nr. 4226325495 über Etsy (MilasKronenwelt);Tanja Dreßler;Deutschland;"";K-01235;10.11.2026;24.11.2026;Bezahlt;Rechnung;24,00;0,00;24,00;0,00;24,00;2026-11-10;"";"";""',
      'R-01270;Bestellnummer: # 302-7797887-6825167;Kristina Ewig;Deutschland;"";K-01233;07.11.2026;21.11.2026;Bezahlt;Rechnung;14,00;0,00;14,00;0,00;14,00;2026-11-07;"";"";""',
      'R-00449;"2024; Sammel";Hundeschule;Deutschland;"";K-1;01.12.2024;15.12.2024;Storniert;Rechnung;1.269,50;0,00;1.269,50;0,00;0,00;"";"";"";""',
      'R-00449-S;2024;Hundeschule;Deutschland;"";K-1;02.12.2024;"";Bezahlt;Stornorechnung;-1.269,50;0,00;-1.269,50;0,00;0,00;"";"";"";""',
      'Entwurf;Baumwolltaschen grau;X;Deutschland;"";K-2;01.01.2023;"";Entwurf;Rechnung;24,50;0,00;24,50;0,00;0,00;"";"";"";""'].join('\r\n') + '\r\n';
    const bytes = Buffer.from(csv, 'latin1');
    page.once('dialog', d => { expect(d.message()).toContain('4 Rechnungen aus Papierkram (2024–2026)'); expect(d.message()).toContain('1 Entwürfe'); d.accept(); });
    await page.locator('.re-csv input').setInputFiles({ name: 'rechnungen_9.csv', mimeType: 'text/csv', buffer: bytes });
    await expect(page.locator('#statusText')).toHaveText(/4 Rechnungen aus Papierkram übernommen/);
    const z = page.locator('.re-zeile[data-nr="R-01271"]');
    await expect(z).toContainText('Tanja Dreßler');
    await expect(z.locator('.re-status')).toHaveText('Bezahlt');
    await expect(z).toContainText('10.11.2026 · Etsy Payments');
    await expect(page.locator('.re-zeile[data-nr="R-01270"]')).toContainText('Amazon');
    await expect(page.locator('.re-kachel.re-st-bezahlt')).toContainText('€ 38,00');
    await expect(page.locator('.re-pk')).toContainText('Enthält 4 Rechnungen aus Papierkram (R-00449 bis R-01271)');
    await page.selectOption('#reFJahr', '2024');
    await expect(page.locator('.re-zeile[data-nr="R-00449"] .re-status')).toHaveText('Storniert');
    await expect(page.locator('.re-zeile[data-nr="R-00449"]')).toContainText('storniert durch R-00449-S');
    await expect(page.locator('.re-zeile[data-nr="R-00449-S"] .re-status')).toHaveText('Storno');
    await page.selectOption('#reFJahr', '');
    await page.fill('#reFSuche', 'dreßler');
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(1);
    const geoeffnet = [];
    await page.context().route('https://drive.google.com/**', r => { geoeffnet.push(r.request().url()); r.fulfill({ body: 'PDF' }); });
    await Promise.all([page.waitForEvent('popup'), z.getByRole('button', { name: 'Original-PDF R-01271 öffnen' }).click()]);
    await expect.poll(() => geoeffnet[0] || '').toContain('drive.google.com/file/d/Rechnung%20R-01271.pdf');
  });

  test('Filter nach Shop und Kanal: in Rechnungen und Bestellungen, Auswahl gilt in beiden; Papierkram blau', async ({ page }) => {
    await openAdmin(page, [], { seite: '#rechnungen', api: true });
    await page.evaluate(() => {
      papierkramSetzen([
        { nr: 'R-01271', art: 'Rechnung', datum: '10.11.2026', betreff: 'Nr. 1 über Etsy (MilasKronenwelt)', empfaenger: 'Tanja', gesamt: 24, status: 'Bezahlt', bezahltAm: '10.11.2026', zahlungsart: 'Etsy Payments' },
        { nr: 'R-01266', art: 'Rechnung', datum: '02.11.2026', betreff: 'Nr. 2 über Etsy (Sternenstaubhandmade)', empfaenger: 'Veronika', gesamt: 12, status: 'Bezahlt', bezahltAm: '02.11.2026', zahlungsart: 'Etsy Payments' },
        { nr: 'R-01270', art: 'Rechnung', datum: '07.11.2026', betreff: 'Bestellnummer: # 302-1', empfaenger: 'Kristina', gesamt: 14, status: 'Bezahlt', bezahltAm: '07.11.2026', zahlungsart: 'Amazon' }]);
      renderRechnungen();
    });
    const pk = page.locator('.re-zeile[data-nr="R-01271"]');
    await expect(pk.locator('.re-quelle')).toHaveText('Papierkram');
    await expect(pk).toHaveClass(/re-papierkram/);
    expect(await pk.locator('.re-quelle').evaluate(e => getComputedStyle(e).backgroundColor)).toBe('rgb(223, 234, 246)');
    const leiste = page.locator('#tab-rechnungen .filter-leiste');
    await expect(leiste.locator('.shop-chip')).toHaveText(['Alle Shops', 'Kronenwelt2', 'Sternenstaub1']);
    await leiste.locator('.shop-chip', { hasText: 'Sternenstaub' }).click();
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(1);
    await expect(page.locator('.re-zeile[data-nr="R-01266"]')).toBeVisible();
    await expect(page.locator('.re-kachel.re-st-bezahlt')).toContainText('€ 12,00');
    await page.locator('#tab-rechnungen .shop-chip', { hasText: 'Alle Shops' }).click();
    await page.locator('#tab-rechnungen .kanal-wahl').selectOption('Amazon');
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(1);
    await expect(page.locator('.re-zeile[data-nr="R-01270"]')).toBeVisible();
    await page.locator('#tab-rechnungen .filter-weg').click();
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(3);
    // Bestellungen: gleiche Leiste, Auswahl bleibt erhalten
    await page.locator('#tab-rechnungen .shop-chip', { hasText: 'Sternenstaub' }).click();
    await page.click('.nav-item[data-nav="bestellungen"]');
    await expect(page.locator('#bestSumme')).not.toHaveText('');          // echte Liste ist geladen
    await page.evaluate(() => {
      bestellungen = [
        { nr: 'KW-1', datum: '14.11.2026', status: 'Neu', kanal: 'Etsy', shop: 'Sternenstaubhandmade', kunde: 'Veronika', preis: 12, variante: 'Party', farbe: 'Hellblau', groesse: 'S' },
        { nr: 'KW-2', datum: '13.11.2026', status: 'Neu', kanal: 'Etsy', shop: 'MilasKronenwelt', kunde: 'Rebecca', preis: 22.5, variante: 'Edel & Wild', farbe: 'Gold', groesse: 'M' },
        { nr: 'KW-3', datum: '12.11.2026', status: 'Neu', kanal: 'Webshop', kunde: 'Kristina', preis: 29, variante: 'Klassik', farbe: 'Mint', groesse: 'L' }];
      renderBestellungen();
    });
    const bl = page.locator('#bestFilter2 .filter-leiste');
    await expect(bl.locator('.shop-chip.active')).toContainText('Sternenstaub');
    await expect(page.locator('#bestListe .best')).toHaveCount(1);
    await expect(page.locator('#bestSumme')).toHaveText('1 Bestellung · 12,00 €');
    await bl.locator('.shop-chip', { hasText: 'Kronenwelt' }).click();
    await expect(page.locator('#bestListe .best')).toHaveCount(2);
    await page.locator('#bestFilter2 .kanal-wahl').selectOption('Webshop');
    await expect(page.locator('#bestListe .best')).toHaveCount(1);
    await expect(page.locator('#bestListe .best')).toContainText('Kristina');
  });

  test('Papierkram: falsche Datei wird abgelehnt; viele Rechnungen mit „Weitere anzeigen“', async ({ page }) => {
    await openAdmin(page, [], { seite: '#rechnungen', api: true });
    await page.locator('.re-csv input').setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('a;b\n1;2\n') });
    await expect(page.locator('#statusText')).toHaveText(/nicht nach dem Rechnungs-Export/);
    await page.evaluate(() => { papierkramSetzen(Array.from({ length: 450 }, (_, i) => ({ nr: 'R-' + String(i + 1).padStart(5, '0'), art: 'Rechnung',
      datum: '01.03.2026', empfaenger: 'K' + i, gesamt: 10, status: 'Bezahlt', bezahltAm: '01.03.2026' }))); renderRechnungen(); });
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(200);
    await page.getByRole('button', { name: /Weitere anzeigen \(250 mehr\)/ }).click();
    await expect(page.locator('.re-zeile[data-nr]')).toHaveCount(400);
  });

  test('Texte im Druck werden nicht als HTML ausgeführt', async ({ page }) => {
    await openAdmin(page, [], { seite: '#rechnungen', api: true });
    const html = await page.evaluate(() => rechnungHtml({ nr: 'R-1', art: 'Rechnung', datum: '14.11.2026', leistungsdatum: '14.11.2026',
      empfaenger: '<img src=x onerror=alert(1)>', betreff: '<b>x</b>', positionen: [{ text: '<script>x</script>', menge: 1, preis: 5 }], gesamt: 5 }, {}));
    expect(html).not.toMatch(/<img src=x|<script>x|<b>x/);
  });
});

test.describe('Admin: zweiter Etsy-Shop', () => {
  test('ohne Zugang: Hinweis auf ETSY2_*; mit Zugang: eigener Knopf zum Verbinden', async ({ page }) => {
    await openAdmin(page, [], { seite: '#einstellungen', api: true, etsy: {} });
    await expect(page.locator('#etsyStatus2')).toContainText('ETSY2_KEYSTRING');
    await expect(page.locator('#etsyKnoepfe2 button')).toHaveCount(0);
  });
  test('zweiter Zugang eingetragen: „Zweiten Shop verbinden“ startet die Anmeldung für Konto 2', async ({ page }) => {
    await openAdmin(page, [], { seite: '#einstellungen', api: true, etsy: { zwei: { receipts: [], listings: [], shop: 4712 } } });
    await expect(page.locator('#etsyStatus2')).toContainText('Zugang ist eingetragen');
    const ziel = page.waitForRequest(/www\.etsy\.com\/oauth\/connect/);
    await page.route(/www\.etsy\.com\/oauth\/connect/, r => r.fulfill({ body: 'etsy' }));
    await page.getByRole('button', { name: 'Zweiten Shop verbinden' }).click();
    expect(new URL((await ziel).url()).searchParams.get('client_id')).toBe('ETSY2-KEY');
  });
});
