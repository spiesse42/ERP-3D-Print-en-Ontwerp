// 05-12: Financiën → Filament (winst per filament)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { kostPerKg } from '../productie/kost.js';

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
const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });

test('F1. per filament: kg, aangerekend, inkoop, winst; klant-filament en vaste prijs niet mee', async () => {
  const db = getDb();
  const p = db.prepare(`SELECT id FROM printers WHERE naam = 'Bambu Lab A1 Mini'`).get().id;
  await vraag('PUT', `/printers/${p}`, { naam: 'Bambu Lab A1 Mini', machine_per_uur: 0.18, verbruik_watt: 95 });
  const pg = (await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 })).data.id;
  const kleur = (await vraag('GET', '/filament/kleuren')).data[0].id;
  const rol = (await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: pg, kleur_id: kleur, wordt_gekocht: true })).data.id;
  await vraag('POST', `/voorraad/artikelen/${rol}/boeking`, { richting: 'in', aantal: 2, prijs_per_eenheid: 12 });
  const k = (await vraag('POST', '/klanten', { type: 'particulier', voornaam: 'A', naam: 'B' })).data.id;
  const regel = (gram, extra = {}) => ({ type: 'printen', printer_id: p, aantal: 1, tijd_min: 120, materialen: [{ artikel_id: rol, gram }], ...extra });
  const maak = async (regels, nr) => {
    const d = (await vraag('POST', '/dossiers', { titel: 'x', klant_id: k, regels })).data;
    const r = await vraag('POST', `/dossiers/${d.id}/afrekenen`, { soort: 'bonnetje', nummer: `${jaar}-9${nr}`, datum: vandaag });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };
  const d1 = await maak([regel(400), regel(100)], 1);
  await maak([regel(300, { filament_klant: true })], 2);
  await maak([regel(200, { handmatig_bedrag: 10 })], 3);
  const r = (await vraag('GET', `/financien/filament?jaar=${jaar}`)).data;
  assert.equal(r.rijen.length, 1);
  const x = r.rijen[0];
  assert.equal(x.kg, 0.5, 'enkel de 500 g van dossier 1');
  assert.equal(x.dossiers, 1);
  assert.deepEqual(r.overgeslagen, { klant: 1, vast: 1, fout: 0 });
  // aangerekend = wat de rekenmotor als materiaal rekende
  const mat = d1.berekening.regels.reduce((t, y) => t + y._berekend.detail.materiaal, 0);
  assert.ok(Math.abs(x.aangerekend - mat) < 0.01, `${x.aangerekend} vs ${mat}`);
  const ink = kostPerKg(db, { artikel_id: rol });
  assert.equal(x.inkoop_per_kg, Math.round(ink * 100) / 100);
  assert.ok(Math.abs(x.winst - (x.aangerekend - 0.5 * ink)) < 0.01);
  assert.equal(r.totaal.winst, x.winst);
  assert.equal(x.aangerekend_per_kg, Math.round(x.aangerekend / 0.5 * 100) / 100);
});
