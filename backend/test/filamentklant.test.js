// 01-12: filament aangeleverd door de klant (per printregel)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { documentInhoud, klantFilamentTekst } from '../domein/documenten.js';
import { leesDossier } from '../domein/dossiers.js';
import { documentHtml } from '../documenten/sjabloon.js';

let server, basis;
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); sluitDb(); });
const vraag = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };

test('K1. prijs zonder filament, wel gram en naam; productiekost zonder filament; vermelding op de offerte', async () => {
  const db = getDb();
  const p = db.prepare(`SELECT id FROM printers WHERE naam = 'Bambu Lab A1 Mini'`).get().id;
  await vraag('PUT', `/printers/${p}`, { naam: 'Bambu Lab A1 Mini', machine_per_uur: 0.18, verbruik_watt: 95 });
  const pg = (await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 })).data.id;
  const k = (await vraag('POST', '/klanten', { type: 'particulier', voornaam: 'A', naam: 'B' })).data.id;
  const regel = extra => ({ type: 'printen', omschrijving: 'Vaas', printer_id: p, aantal: 1, tijd_min: 600, materialen: [{ filament_type_id: pg, gram: 650 }], ...extra });
  const eigen = (await vraag('POST', '/dossiers', { titel: 'Eigen', klant_id: k, regels: [regel({})] })).data;
  const klant = (await vraag('POST', '/dossiers', { titel: 'Klant', klant_id: k, regels: [regel({ filament_klant: true })] })).data;
  assert.equal(klant.regels[0].filament_klant, true);
  assert.equal(eigen.regels[0].filament_klant, undefined, 'zonder vinkje: veld weg (oude offertes blijven gelijk)');
  assert.equal(klant.regels[0].materialen[0].gram, 650, 'gram blijft');
  const mat = x => x.berekening.regels[0]._berekend.detail.materiaal;
  assert.ok(mat(eigen) > 15);
  assert.equal(mat(klant), 0);
  assert.ok(Math.abs((eigen.berekening.totaal - klant.berekening.totaal) - mat(eigen)) < 0.02, 'enkel het materiaal valt weg');
  assert.equal(klant.berekening.productiekost.opbouw?.filament ?? klant.berekening.regels[0]._berekend.kost.filament, 0);
  assert.equal(klant.berekening.regels[0]._berekend.kost.onvolledig, false, 'geen melding "inkoopprijs filament"');
  // document
  const inhoud = documentInhoud(db, leesDossier(db, klant.id), leesDossier(db, klant.id).berekening);
  assert.match(inhoud.regels[0].notitie, /^Filament aangeleverd door de klant: .+ ± 650 g \(\+ 10 % reserve: 715 g in totaal\)$/);
  assert.equal(documentInhoud(db, leesDossier(db, eigen.id), leesDossier(db, eigen.id).berekening).regels[0].notitie, undefined);
  const html = documentHtml({ soort: 'OFFERTE', nummer: 'O', datum: '2026-12-01', inhoud });
  assert.match(html, /<div class="sub">Filament aangeleverd door de klant/);
  assert.equal(klantFilamentTekst([{ naam: 'PLA Zwart', gram: 1200 }, { naam: 'PLA Wit', gram: 300 }]), 'Filament aangeleverd door de klant: PLA Zwart ± 1.200 g, PLA Wit ± 300 g (+ 10 % reserve: 1.650 g in totaal)');
  // printopdracht weet het
  await vraag('POST', `/dossiers/${klant.id}/starten`);
  const ops = (await vraag('GET', `/dossiers/${klant.id}`)).data.productie.regels[0].opdrachten;
  assert.equal(ops[0].filament_klant, 1);
});
