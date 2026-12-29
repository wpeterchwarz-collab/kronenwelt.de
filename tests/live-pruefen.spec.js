// Logik des täglichen Tests der echten Seite (scripts/live-pruefen.js). Hier ohne Internet, mit erfundenen Antworten.
const { test, expect } = require('@playwright/test');
const { katalog } = require('./helpers');
const { lagerNummern, lagerPruefen, bericht } = require('../scripts/live-pruefen');

const namen = lagerNummern(katalog), alle = Object.fromEntries(Object.keys(namen).map(nr => [nr, 2]));

test('alles da und bekannt: keine Meldung', () => {
  expect(lagerPruefen(katalog, { ok: true, gezaehlt: true, lager: alle })).toEqual({ fehler: [], ausverkauft: [] });
  expect(bericht([], [], namen)).toContain('ohne Fehler');
});

test('Bestand unter einer alten Artikelnummer wird gemeldet, Zusammenlegungen im Lager zählen als bekannt', () => {
  const r = lagerPruefen(katalog, { ok: true, gezaehlt: true, lager: { ...alle, 'KR-ZLEO-GOLD-XM': 3 } });
  expect(r.fehler).toHaveLength(1);
  expect(r.fehler[0]).toContain('KR-ZLEO-GOLD-XM sind 3 Stück');
  expect(namen['KR-ZLEO-BRAUN-XM']).toBe('Zahlenkrone Leo, Leo braun, ohne Zahlenpads, Extra Mini');
});

test('ausverkauft ist nur eine Info, kein Fehler', () => {
  const lager = { ...alle }; delete lager['KR-PARTY-ROSA-GR'];
  const r = lagerPruefen(katalog, { ok: true, gezaehlt: true, lager });
  expect(r).toEqual({ fehler: [], ausverkauft: ['KR-PARTY-ROSA-GR'] });
  expect(bericht(r.fehler, r.ausverkauft, namen)).toContain('- Party, Rosa mit Punkten, Gross');
});

test('keine oder falsche Antwort der Schnittstelle, leeres Lager: klare Meldung', () => {
  for (const a of [null, { ok: false, fehler: 'nicht_erlaubt' }]) expect(lagerPruefen(katalog, a).fehler[0]).toContain('Code.gs');
  const leer = lagerPruefen(katalog, { ok: true, gezaehlt: false, lager: {} });
  expect(leer.fehler[0]).toContain('komplett leer');
  expect(leer.ausverkauft).toEqual([]);
});
