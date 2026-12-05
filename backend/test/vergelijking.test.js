// 05-12: gepland (gcode) ↔ gemeten per printopdracht en per printer
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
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
const vraag = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
const jaar = new Date().getFullYear();

test('G1. opdracht: geschat vs gemeten (tijd, kWh, gram, kost), mislukt apart; per printer + voorstel watt', async () => {
  const db = getDb();
  const p = db.prepare(`SELECT id FROM printers WHERE naam = 'Bambu Lab A1 Mini'`).get().id;
  await vraag('PUT', `/printers/${p}`, { naam: 'Bambu Lab A1 Mini', machine_per_uur: 0.2, verbruik_watt: 100 });
  await vraag('PUT', '/tarieven', { kwh_prijs: 0.4 });
  const pg = (await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 })).data.id;
  const k = (await vraag('POST', '/klanten', { type: 'particulier', voornaam: 'A', naam: 'B' })).data.id;
  const d = (await vraag('POST', '/dossiers', { titel: 'x', klant_id: k, regels: [{ type: 'printen', printer_id: p, aantal: 1, tijd_min: 300, materialen: [{ filament_type_id: pg, gram: 180 }] }] })).data;
  await vraag('POST', `/dossiers/${d.id}/starten`);
  const op = db.prepare('SELECT id FROM printopdrachten WHERE dossier_regel_id = ?').get(d.regels[0].id).id;
  const run = (start, eind, uitkomst, kwh, gram) => db.prepare(`INSERT INTO printruns (printer_id, gestart_op, geeindigd_op, uitkomst, kwh, gewicht_g, printopdracht_id) VALUES (?,?,?,?,?,?,?)`).run(p, start, eind, uitkomst, kwh, gram, op);
  run(`${jaar}-03-01T08:00:00Z`, `${jaar}-03-01T09:00:00Z`, 'mislukt', 0.1, null);
  run(`${jaar}-03-01T10:00:00Z`, `${jaar}-03-01T15:30:00Z`, 'klaar', 0.66, 189);   // 5,5 u, 120 W gemiddeld
  db.prepare(`UPDATE printopdrachten SET voltooid_op = ?, aantal_goed = 1 WHERE id = ?`).run(`${jaar}-03-01 15:31:00`, op);
  const o = (await vraag('GET', `/dossiers/${d.id}`)).data.productie.regels[0].opdrachten[0];
  const v = o.vergelijking;
  assert.ok(v, 'vergelijking aanwezig');
  assert.equal(v.geschat.uren, 5);
  assert.equal(v.geschat.kwh, 0.5);
  assert.equal(v.geschat.gram, 180);
  assert.equal(v.gemeten.uren, 5.5);
  assert.equal(v.gemeten.kwh, 0.66);
  assert.equal(v.gemeten.gram, 189);
  assert.deepEqual([v.verschil_pct.uren, v.verschil_pct.kwh, v.verschil_pct.gram], [10, 32, 5]);
  assert.ok(v.gemeten.kost > v.geschat.kost);
  assert.equal(v.mislukt.runs, 1);
  assert.equal(v.mislukt.uren, 1);
  // per printer
  const pr = (await vraag('GET', `/financien/printers?jaar=${jaar}`)).data;
  const x = pr.rijen.find(y => y.printer_id === p);
  assert.equal(x.opdrachten, 1);
  assert.equal(x.uren.verschil_pct, 10);
  assert.equal(x.kwh.verschil_pct, 32);
  assert.deepEqual(x.watt, { ingesteld: 100, gemeten: 120, voorstel: 120 });
  assert.equal(x.mislukt.runs, 1);
});
