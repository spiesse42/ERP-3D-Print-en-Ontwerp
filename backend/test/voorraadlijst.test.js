// 23-12: voorraadlijst 31/12 voor de boekhouder (terugrekenen, open rollen, Excel, voorraadwijziging in Financiën)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';

let server, basis;
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); sluitDb(); });
const vraag = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
const db = () => getDb();
const ins = (sql, ...a) => Number(db().prepare(sql).run(...a).lastInsertRowid);

let fil, ring;
test('V1. lijst op 31/12: terugrekenen, gemiddelde prijs, open rollen aan 50 %', async () => {
  const t = ins('INSERT INTO filament_types (merk_id, materiaal_id, verkoopprijs_per_kg) VALUES (1, 1, 25)');
  fil = ins(`INSERT INTO artikelen (type, wordt_gekocht, filament_type_id, kleur_id, eenheid, rollen_open) VALUES ('filament', 1, ?, 1, 'rollen', 2)`, t);
  ring = ins(`INSERT INTO artikelen (type, wordt_gekocht, naam, eenheid) VALUES ('artikel', 1, 'Sleutelring 25 mm', 'stuks')`);
  const p1 = ins(`INSERT INTO voorraad_partijen (artikel_id, ontvangen_op, aantal_ontvangen, aantal_resterend, prijs_per_eenheid) VALUES (?, '2026-11-01', 3, 3, 10)`, fil);
  const p2 = ins(`INSERT INTO voorraad_partijen (artikel_id, ontvangen_op, aantal_ontvangen, aantal_resterend, prijs_per_eenheid) VALUES (?, '2026-12-10', 2, 2, 13)`, fil);
  ins(`INSERT INTO voorraad_mutaties (artikel_id, partij_id, aantal, reden, tijdstip) VALUES (?, ?, 3, 'ontvangst', '2026-11-01 10:00:00')`, fil, p1);
  ins(`INSERT INTO voorraad_mutaties (artikel_id, partij_id, aantal, reden, tijdstip) VALUES (?, ?, 2, 'ontvangst', '2026-12-10 10:00:00')`, fil, p2);
  // in januari 1 rol verbruikt (na 31/12) → telt nog mee op 31/12
  db().prepare('UPDATE voorraad_partijen SET aantal_resterend = 2 WHERE id = ?').run(p1);
  ins(`INSERT INTO voorraad_mutaties (artikel_id, partij_id, aantal, reden, tijdstip) VALUES (?, ?, -1, 'gebruik', '2027-01-05 10:00:00')`, fil, p1);
  // in januari gekocht → telt niet
  ins(`INSERT INTO voorraad_partijen (artikel_id, ontvangen_op, aantal_ontvangen, aantal_resterend, prijs_per_eenheid) VALUES (?, '2027-01-03', 5, 5, 11)`, fil);
  // ring zonder prijs
  const p3 = ins(`INSERT INTO voorraad_partijen (artikel_id, ontvangen_op, aantal_ontvangen, aantal_resterend, prijs_per_eenheid) VALUES (?, '2026-10-01', 100, 100, NULL)`, ring);
  ins(`INSERT INTO voorraad_mutaties (artikel_id, partij_id, aantal, reden, tijdstip) VALUES (?, ?, 100, 'ontvangst', '2026-10-01 10:00:00')`, ring, p3);
  const l = (await vraag('GET', '/voorraad/voorraadlijst?datum=2026-12-31')).data;
  const f = l.regels.find(r => r.artikel_id === fil);
  assert.equal(f.aantal, 5);
  assert.equal(f.prijs, 11.2);           // (3×10 + 2×13) / 5
  assert.equal(f.open, 2); assert.equal(f.vol, 3);
  assert.equal(f.waarde, 44.8);          // 3 × 11,2 + 2 × 11,2 × 50 %
  assert.equal(l.totaal, 44.8);
  assert.ok(l.waarschuwingen.zonder_prijs.some(x => x.artikel_id === ring));
  // categorie uitsluiten / open aanpassen
  const l2 = (await vraag('GET', `/voorraad/voorraadlijst?datum=2026-12-31&open_pct=0`)).data;
  assert.equal(l2.regels.find(r => r.artikel_id === fil).waarde, 33.6);
});

test('V2. vastleggen, Excel in het formaat van de boekhouder, voorraadwijziging in Financiën', async () => {
  const v = await vraag('POST', '/voorraad/voorraadlijst', { datum: '2026-12-31', open_pct: 50, open: { [fil]: 1 } });
  assert.equal(v.status, 201, JSON.stringify(v.data));
  assert.equal(v.data.totaal, 50.4);     // 4 × 11,2 + 1 × 5,6
  const res = await fetch(`${basis}/voorraad/voorraadlijsten/2026/excel`);
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('A2').value, 'Opname voorraad dd 31/12/2026');
  assert.deepEqual(ws.getRow(4).values.slice(1), ['Omschrijving', 'aantal', 'eenheidsprijs incl BTW', 'totaal incl BTW']);
  assert.match(String(ws.getCell('A6').value), /open\/begonnen rol \(50 %\)/);
  assert.equal(ws.getCell('B6').value, 1); assert.equal(ws.getCell('C6').value, 5.6);
  assert.equal(ws.getCell('C60').value, 'TOTAAL:');
  const o = (await vraag('GET', '/financien/overzicht?jaar=2026')).data;
  assert.deepEqual([o.voorraad.begin, o.voorraad.eind, o.voorraad.wijziging], [0, 50.4, 50.4]);
  assert.equal(o.totaal.winst_na_voorraad, Math.round((o.totaal.winst + 50.4) * 100) / 100);
  assert.equal((await vraag('GET', '/voorraad/voorraadlijsten')).data[0].jaar, 2026);
});

test('V3. ontbrekende aankoopprijs invullen (per artikel en per partij)', async () => {
  const r = await vraag('PUT', `/voorraad/artikelen/${ring}/prijs-aanvullen`, { prijs: '0,08' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.aangevuld, 1);
  const l = (await vraag('GET', '/voorraad/voorraadlijst?datum=2026-12-31')).data;
  assert.equal(l.regels.find(x => x.artikel_id === ring).waarde, 8);
  const pid = db().prepare('SELECT id FROM voorraad_partijen WHERE artikel_id = ?').get(ring).id;
  assert.equal((await vraag('PUT', `/voorraad/partijen/${pid}/prijs`, { prijs: 0.1 })).status, 200);
  assert.equal((await vraag('PUT', `/voorraad/partijen/${pid}/prijs`, { prijs: 'x' })).status, 400);
});

test('V4. aankoop in januari ingelezen met ontvangstdatum in december telt mee op 31/12', async () => {
  const a = ins(`INSERT INTO artikelen (type, wordt_gekocht, naam, eenheid) VALUES ('artikel', 1, 'Magneet 6 mm', 'stuks')`);
  const p = ins(`INSERT INTO voorraad_partijen (artikel_id, ontvangen_op, aantal_ontvangen, aantal_resterend, prijs_per_eenheid) VALUES (?, '2026-12-28', 50, 50, 0.1)`, a);
  ins(`INSERT INTO voorraad_mutaties (artikel_id, partij_id, aantal, reden, tijdstip) VALUES (?, ?, 50, 'ontvangst', '2027-01-05 09:00:00')`, a, p);
  const l = (await vraag('GET', '/voorraad/voorraadlijst?datum=2026-12-31')).data;
  assert.equal(l.regels.find(r => r.artikel_id === a)?.aantal, 50);
});
