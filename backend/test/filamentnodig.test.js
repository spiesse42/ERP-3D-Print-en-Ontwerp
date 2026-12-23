// 24-12: waarschuwing als het filament niet volstaat voor de open
// printopdrachten; ook in "Te bestellen" (nodig voor prints).
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { stopWachter } from '../productie/wachter.js';

let server, basis;
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); stopWachter(); sluitDb(); });
async function vraag(methode, pad, body) {
  const res = await fetch(basis + pad, { method: methode, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch { /* leeg */ }
  return { status: res.status, data };
}
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.data)); return r.data; };

test('N1. filament tekort over alle open opdrachten samen; open rol voor de helft; Te bestellen', async () => {
  const db = getDb();
  const mini = db.prepare(`SELECT id FROM printers WHERE naam = 'Bambu Lab A1 Mini'`).get().id;
  const pg = ok(await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 }), 201).id;
  const kl = db.prepare(`SELECT id FROM filament_kleuren WHERE naam = 'Zwart'`).get().id;
  const zwart = ok(await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: pg, kleur_id: kl }), 201).id;
  ok(await vraag('POST', `/voorraad/artikelen/${zwart}/boeking`, { richting: 'in', aantal: 2, prijs_per_eenheid: 20 }));
  const maak = async gram => ok(await vraag('POST', '/productie/opdrachten', { printer_id: mini, naam: `Test ${gram}`, aantal: 1, soort: 'intern', materialen: [{ artikel_id: zwart, gram }] }), 201);
  const a = await maak(1200);
  let lijst = ok(await vraag('GET', '/productie/opdrachten?open=1'));
  assert.deepEqual(lijst.lijst.find(o => o.id === a.id).filament_tekort, [], '2 volle rollen = 2000 g');
  assert.equal(ok(await vraag('GET', '/voorraad/te-bestellen')).find(x => x.id === zwart), undefined);
  // één rol open → 1000 + 500 = 1500 g; nog 600 g erbij → 1800 nodig
  db.prepare('UPDATE artikelen SET rollen_open = 1 WHERE id = ?').run(zwart);
  const b = await maak(600);
  lijst = ok(await vraag('GET', '/productie/opdrachten?open=1')).lijst;
  for (const id of [a.id, b.id]) {
    const t = lijst.find(o => o.id === id).filament_tekort;
    assert.equal(t.length, 1); assert.equal(t[0].tekort_g, 300); assert.equal(t[0].beschikbaar_g, 1500); assert.equal(t[0].nodig_g, 1800);
  }
  const tb = ok(await vraag('GET', '/voorraad/te-bestellen')).find(x => x.id === zwart);
  assert.ok(tb, 'filament in Te bestellen'); assert.equal(tb.voorstel, 1); assert.deepEqual(tb.voor_prints, { rollen: 1, tekort_g: 300, opdrachten: 2 });
  // afgesloten opdracht telt niet meer mee
  ok(await vraag('POST', `/productie/opdrachten/${b.id}/annuleer`, {}));
  lijst = ok(await vraag('GET', '/productie/opdrachten?open=1')).lijst;
  assert.deepEqual(lijst.find(o => o.id === a.id).filament_tekort, []);
});

test('N2. /vandaag: printers met open opdrachten, filamenttekort, lijsten aanwezig', async () => {
  const v = ok(await vraag('GET', '/vandaag'));
  for (const k of ['printers', 'filament_tekort', 'offertes', 'nieuw', 'te_afrekenen', 'te_leveren', 'onbetaald', 'facturen']) assert.ok(Array.isArray(v[k]) || typeof v[k] === 'object', k);
  assert.equal(v.printers.length, 1); assert.equal(v.printers[0].open, 1); assert.equal(v.printers[0].eerste, 'Test 1200');
  assert.deepEqual(v.filament_tekort, []);
  assert.equal(v.webshop, 0); assert.deepEqual(v.facturen, { te_bekijken: 0, mislukt: 0, bezig: 0, gepauzeerd: 0 });
});
