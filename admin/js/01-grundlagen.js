// Kronenwelt Admin – Konfiguration und gemeinsamer Zustand
// Teil von admin.html; alle Dateien teilen sich einen Namensraum (klassische Skripte, Reihenfolge wie in admin.html).

// ============================================================
// KONFIGURATION
// ============================================================
const GITHUB_USER = 'wpeterchwarz-collab';
const GITHUB_REPO = 'kronenwelt.de';

// ---------- Gemeinsame Hilfsfunktionen (für alle Admin-Dateien) ----------
// Text sicher in HTML einsetzen (auch in Attribute mit "…" oder '…')
const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Betrag mit zwei Nachkommastellen und Euro-Zeichen: 12.5 → „12,50 €“
const euro = x => (Math.round((x || 0) * 100) / 100).toFixed(2).replace('.', ',') + ' €';
// Datum als „01.10.2026“ bzw. (für Eingabefelder) „2026-10-01“
const zweistellig = n => String(n).padStart(2, '0');
const datumText = d => zweistellig(d.getDate()) + '.' + zweistellig(d.getMonth() + 1) + '.' + d.getFullYear();
const datumIso  = d => d.getFullYear() + '-' + zweistellig(d.getMonth() + 1) + '-' + zweistellig(d.getDate());

// Kronen, Farben, Größen und Preise kommen immer aus katalog.json (siehe katalogUebernehmen in 08-daten.js),
// bis dahin aus dem erzeugten js/katalog-notfall.js
let VARIANTEN_LIST = [];
const groessenFuer = v => { const p = katalogProdukt(v); return p ? p.merkmale.groesse.map(g => g.wert) : []; };
const isZahlVariante = v => { const p = katalogProdukt(v); return !!p && (p.optionen || []).includes('zahlenpets'); };
// Größe für die Anzeige: gespeichert wird „Gross + 6 Pets“ (feste Kennung), gelesen „Gross + 6 Pads“
const groesseText = g => String(g || '').replace(/(\+ \d+) Pets?\b/g, '$1 Pads');
// Aufpreis für mehr Zahlenpads (Grundpreis = inkl. 3 Pads); die Schlüssel mit „Pets“ bleiben, sie sind nur intern
const AUFPREIS_KEY  = 'Zahlenpets Aufpreis';
const AUFPREIS_OPTS = ['6 Pets', '9 Pets'];

// ============================================================
// STATE
// ============================================================
let currentPrices = {};       // { Krone: { Gross: 15, … }, 'Zahlenpets Aufpreis': { '6 Pets': 3, … } }
let currentGalerie = [];
// Produktkatalog (katalog.json): eine Quelle für Website, Admin und Google-Produktdatei.
let KATALOG = null;
let currentMedien = {};
