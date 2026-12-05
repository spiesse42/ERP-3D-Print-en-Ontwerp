// 05-12: tussentijds leveren wat bevestigd is + voorschot per dossier
process.env.MAIL_NEP = '1';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { documentHtml } from '../documenten/sjabloon.js';
import { factuurHtml } from '../documenten/factuur.js';

let server, basis;
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); sluitDb(); });
const vraag = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
let dos;

test('V1. leveren: per printregel "klaar" en voorstel = bevestigd maar nog niet geleverd', async () => {
  const db = getDb();
  const p = db.prepare(`SELECT id FROM printers WHERE naam = 'Bambu Lab A1 Mini'`).get().id;
  await vraag('PUT', `/printers/${p}`, { naam: 'Bambu Lab A1 Mini', machine_per_uur: 0.18, verbruik_watt: 95 });
  const pg = (await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 })).data.id;
  const k = (await vraag('POST', '/klanten', { type: 'particulier', voornaam: 'S', naam: 'V', email: 's@v.test' })).data.id;
  const regel = (n, a) => ({ type: 'printen', omschrijving: n, printer_id: p, aantal: a, per_plaat: 16, tijd_min: 240, materialen: [{ filament_type_id: pg, gram: 80 }] });
  dos = (await vraag('POST', '/dossiers', { titel: 'Struisvogels', klant_id: k, regels: [regel('Mannetje', 96), regel('Meisje', 48)] })).data;
  let d = (await vraag('GET', `/dossiers/${dos.id}`)).data;
  assert.equal(d.leverbaar[0].klaar, undefined, 'nog geen printopdrachten: niets te zeggen');
  await vraag('POST', `/dossiers/${dos.id}/starten`);
  const [r1] = d.regels;
  const op = db.prepare('SELECT id FROM printopdrachten WHERE dossier_regel_id = ? ORDER BY id LIMIT 1').get(r1.id).id;
  db.prepare(`UPDATE printopdrachten SET voltooid_op = datetime('now'), aantal_goed = 32 WHERE id = ?`).run(op);
  d = (await vraag('GET', `/dossiers/${dos.id}`)).data;
  const m = d.leverbaar.find(x => x.regel_id === r1.id), v = d.leverbaar.find(x => x.regel_id !== r1.id);
  assert.equal(m.klaar, 32);
  assert.equal(m.klaar_te_leveren, 32);
  assert.equal(v.klaar, 0);
  assert.equal(v.klaar_te_leveren, 0);
  // 20 geleverd → nog 12 klaar om te leveren
  assert.ok([200, 201].includes((await vraag('POST', `/dossiers/${dos.id}/leveringen`, { datum: vandaag, regels: [{ regel_id: r1.id, aantal: 20 }] })).status));
  d = (await vraag('GET', `/dossiers/${dos.id}`)).data;
  assert.equal(d.leverbaar.find(x => x.regel_id === r1.id).klaar_te_leveren, 12);
});

test('V2. voorschot: ingeven, aanpassen, weghalen; op werkbon/factuur afgetrokken (ook in de QR)', async () => {
  let r = await vraag('POST', `/dossiers/${dos.id}/voorschot`, { bedrag: '50,00', datum: vandaag, hoe: 'overschrijving' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.voorschot_bedrag, 50);
  assert.equal(r.data.voorschot_hoe, 'overschrijving');
  assert.equal(r.data.acties.voorschot, true);
  assert.match((await vraag('POST', `/dossiers/${dos.id}/voorschot`, { bedrag: '-5' })).data.error, /geldig bedrag/);
  assert.match((await vraag('POST', `/dossiers/${dos.id}/voorschot`, { bedrag: '5', datum: '2999-01-01' })).data.error, /toekomst/);
  // document
  const inhoud = { bedrijf: { naam: 'X', iban: 'BE68539007547034' }, klant: null, dossier: {}, regels: [], totaal: 120, vast: 0, voorschot: { bedrag: 50, datum: '2026-12-01' } };
  const wb = documentHtml({ soort: 'WERKBON', nummer: 'W', datum: '2026-12-05', inhoud });
  assert.match(wb, /Voorschot ontvangen op 01-12-2026<\/span><span class="num">− € 50,00/);
  assert.match(wb, /Nog te betalen<\/span><span class="num">€ 70,00/);
  assert.doesNotMatch(documentHtml({ soort: 'OFFERTE', nummer: 'O', datum: '2026-12-05', inhoud }), /Voorschot ontvangen/, 'niet op een offerte');
  const fac = await factuurHtml({ inhoud, nummer: 'Factuur 2026-010', datum: '2026-12-05', vervaldatum: '2026-12-12' });
  assert.match(fac, /Nog te betalen<\/span><span class="num">€ 70,00/);
  assert.doesNotMatch(fac, />TE BETALEN</, 'het totaal is dan geen "te betalen"');
  // weghalen
  r = await vraag('POST', `/dossiers/${dos.id}/voorschot`, { bedrag: '' });
  assert.equal(r.data.voorschot_bedrag, null);
  // na afrekenen ligt het vast
  await vraag('POST', `/dossiers/${dos.id}/voorschot`, { bedrag: 30 });
  const af = await vraag('POST', `/dossiers/${dos.id}/afrekenen`, { soort: 'bonnetje', nummer: `${vandaag.slice(0, 4)}-950`, datum: vandaag });
  assert.equal(af.status, 200, JSON.stringify(af.data));
  assert.equal(af.data.werkbon.document.voorschot.bedrag, 30, 'voorschot in de definitieve werkbon');
  assert.match((await vraag('POST', `/dossiers/${dos.id}/voorschot`, { bedrag: 10 })).data.error, /ligt vast/);
});
