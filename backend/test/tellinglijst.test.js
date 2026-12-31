// 23-11: tellingslijst als Excel en terug inlezen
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
after(async () => { server.close(); sluitDb(); });
const json = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json() }; };

test('T1. export: ID, Systeem, lege kolom Geteld, waarde; inlezen geeft de ingevulde rijen', async () => {
  const ring = (await json('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Sleutelring', wordt_gekocht: true })).data.id;
  const zak = (await json('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Zakje', wordt_gekocht: true })).data.id;
  await json('POST', `/voorraad/artikelen/${ring}/boeking`, { richting: 'in', aantal: 100, prijs_per_eenheid: 0.08 });
  const res = await fetch(`${basis}/voorraad/telling.xlsx`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /voorraadtelling-\d{4}-\d{2}-\d{2}\.xlsx/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  const ws = wb.worksheets[0];
  assert.deepEqual(ws.getRow(3).values.slice(1), ['ID', 'Artikel', 'Soort', 'Categorie', 'Locatie', 'Eenheid', 'Systeem', 'Geteld', 'Verschil', 'Waarde (€)', 'Rollen open']);
  const rijen = [];
  ws.eachRow((row, n) => { if (n > 3 && Number.isInteger(row.getCell(1).value)) rijen.push(n); });
  const rijVan = id => rijen.find(n => ws.getRow(n).getCell(1).value === id);
  assert.equal(ws.getRow(rijVan(ring)).getCell(7).value, 100);
  assert.equal(ws.getRow(rijVan(ring)).getCell(10).value, 8);
  assert.equal(ws.getRow(rijVan(ring)).getCell(8).value, null);
  // invullen: ring 95, zakje leeg, één foute
  ws.getRow(rijVan(ring)).getCell(8).value = 95;
  ws.getRow(rijVan(zak)).getCell(8).value = 'veel';
  const fd = new FormData();
  fd.append('bestand', new Blob([await wb.xlsx.writeBuffer()]), 'telling.xlsx');
  const r = await (await fetch(`${basis}/voorraad/telling/inlezen`, { method: 'POST', body: fd })).json();
  assert.deepEqual(r.regels, [{ artikel_id: ring, geteld: 95 }]);
  assert.equal(r.fouten.length, 1);
  assert.match(r.fouten[0], /geen geldig aantal/);
  // geen excel
  const fd2 = new FormData();
  fd2.append('bestand', new Blob(['hallo']), 'x.xlsx');
  assert.match((await (await fetch(`${basis}/voorraad/telling/inlezen`, { method: 'POST', body: fd2 })).json()).error, /geen geldig Excel/);
});

test('T2. kolommen verschoven (op naam gezocht) en Rollen open mee inlezen', async () => {
  const db = getDb();
  const ins = (s, ...p) => Number(db.prepare(s).run(...p).lastInsertRowid);
  const merk = ins("INSERT INTO filament_merken (naam) VALUES ('Testmerk')");
  const mat = ins("INSERT INTO filament_materialen (naam) VALUES ('Testmat')");
  const ft = ins('INSERT INTO filament_types (merk_id, materiaal_id, verkoopprijs_per_kg) VALUES (?,?,25)', merk, mat);
  const kl = ins("INSERT INTO filament_kleuren (naam, hex) VALUES ('Testkleur', '#123456')");
  const fil = ins(`INSERT INTO artikelen (type, wordt_gekocht, filament_type_id, kleur_id, eenheid) VALUES ('filament', 1, ?, ?, 'rollen')`, ft, kl);
  const bout = (await json('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Bout', wordt_gekocht: true })).data.id;
  // zelf gemaakte lijst met een andere volgorde: Rollen open naast Geteld
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Telling');
  ws.addRow(['Voorraadtelling']); ws.addRow(['uitleg']);
  ws.addRow(['ID', 'Artikel', 'Systeem', 'Geteld', 'Rollen open', 'Verschil']);
  ws.addRow([fil, 'Filament', 0, 3, 2, null]);
  ws.addRow([bout, 'Bout', 0, 7, 1, null]);       // rollen open bij een artikel: genegeerd
  ws.addRow([fil + 999, 'Weg', 0, '', '', null]);  // leeg: overgeslagen
  const fd = new FormData();
  fd.append('bestand', new Blob([await wb.xlsx.writeBuffer()]), 'telling.xlsx');
  const r = await (await fetch(`${basis}/voorraad/telling/inlezen`, { method: 'POST', body: fd })).json();
  assert.deepEqual(r.regels, [{ artikel_id: fil, geteld: 3 }, { artikel_id: bout, geteld: 7 }]);
  assert.deepEqual(r.open, [{ artikel_id: fil, rollen_open: 2 }]);
  assert.deepEqual(r.fouten, []);
});
