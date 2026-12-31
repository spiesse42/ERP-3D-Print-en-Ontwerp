// 31-12: jaarafsluiting — stappen rond de jaarwissel.
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { stopWachter } from '../productie/wachter.js';
import { standaardJaar } from '../domein/jaarafsluiting.js';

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
const stap = (d, id) => d.stappen.find(s => s.id === id);

test('J0. standaardjaar: december = dit jaar, anders het vorige', () => {
  assert.equal(standaardJaar(new Date('2026-12-31T12:00:00')), 2026);
  assert.equal(standaardJaar(new Date('2027-01-05T12:00:00')), 2026);
});

test('J1. stappen volgen de stand: telling, indelen, voorraadlijst, nummering afvinken', async () => {
  const jaar = new Date().getFullYear();
  let d = ok(await vraag('GET', `/instellingen/jaarafsluiting?jaar=${jaar}`));
  assert.deepEqual(d.stappen.map(s => s.id), ['telling', 'controle', 'ingedeeld', 'voorraadlijst', 'nummering']);
  assert.equal(stap(d, 'telling').klaar, false); assert.equal(stap(d, 'voorraadlijst').klaar, false); assert.equal(d.klaar, false);

  // aankoopregel zonder categorie → niet ingedeeld
  const lev = ok(await vraag('POST', '/leveranciers', { naam: 'Winkel J' }), 201).id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: 'iets J', aantal: 1, prijs_per_eenheid: 1 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  getDb().prepare('UPDATE aankoop_regels SET categorie_id = NULL WHERE aankoop_id = ?').run(ak.id);
  getDb().prepare('UPDATE aankopen SET datum = ? WHERE id = ?').run(`${jaar}-06-01`, ak.id);
  d = ok(await vraag('GET', `/instellingen/jaarafsluiting?jaar=${jaar}`));
  assert.equal(stap(d, 'ingedeeld').klaar, false);

  // telling verwerken (ook zonder verschil) → telling gedaan
  const art = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Ring J', wordt_gekocht: true }), 201).id;
  ok(await vraag('POST', `/voorraad/artikelen/${art}/boeking`, { richting: 'in', aantal: 2, prijs_per_eenheid: 1 }));
  ok(await vraag('POST', '/voorraad/telling', { regels: [{ artikel_id: art, geteld: 2 }] }));
  d = ok(await vraag('GET', `/instellingen/jaarafsluiting?jaar=${jaar}`));
  assert.equal(stap(d, 'telling').klaar, new Date().getMonth() === 11, 'telling telt vanaf december');

  // voorraadlijst vastleggen
  const vandaag = new Date().toISOString().slice(0, 10);
  ok(await vraag('POST', '/voorraad/voorraadlijst', { datum: vandaag }), 201);
  d = ok(await vraag('GET', `/instellingen/jaarafsluiting?jaar=${jaar}`));
  assert.equal(stap(d, 'voorraadlijst').klaar, true);

  // nummering: enkel zelf af te vinken, en weer uit
  assert.ok(stap(d, 'nummering').reeksen.some(r => r.reeks === 'BON' && r.voorbeeld.includes(`${jaar + 1}-001`)));
  d = ok(await vraag('POST', `/instellingen/jaarafsluiting/${jaar}/nummering`, {}));
  assert.equal(stap(d, 'nummering').klaar, true);
  d = ok(await vraag('POST', `/instellingen/jaarafsluiting/${jaar}/nummering`, { nagekeken: false }));
  assert.equal(stap(d, 'nummering').klaar, false);
});
