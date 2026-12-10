// 08-12: twee prints kort na elkaar → twee runs (voortgang terug / ander
// bestand), een samengevoegde run splitsen, en afsluiten zonder run.
process.env.HA_URL = 'http://ha.test'; process.env.HA_TOKEN = 'nep';
process.env.PRINTERWACHTER_EINDE_S = '120';   // het echte uitstel: een einde telt pas na 2 min
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { vervangHa } from '../integraties/homeassistant.js';
import { tik, stopWachter } from '../productie/wachter.js';

let server, basis;
const staten = {};
before(async () => {
  initDb(':memory:');
  vervangHa(async (pad) => {
    if (pad === 'states') return { json: async () => Object.entries(staten).map(([entity_id, state]) => ({ entity_id, state: String(state), attributes: {} })) };
    return { json: async () => [[]] };
  });
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); stopWachter(); vervangHa(null); sluitDb(); });
const vraag = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
const A1 = 'sensor.a1mini_0309_';
const zet = o => Object.assign(staten, o);
let mini;

test('R1. volgende print binnen 2 min (voortgang 100 → 0): toch twee runs', async () => {
  const db = getDb();
  mini = db.prepare(`SELECT id FROM printers WHERE naam = 'Bambu Lab A1 Mini'`).get().id;
  await vraag('PUT', `/printers/${mini}`, { naam: 'Bambu Lab A1 Mini', machine_per_uur: 0.2, verbruik_watt: 95, koppeling: 'bambu_ha', ha_prefix: 'a1mini_0309_', watt_entity: 'sensor.stekker_power' });
  zet({ [`${A1}printstatus`]: 'running', [`${A1}printvoortgang`]: 40, [`${A1}taaknaam`]: 'eihouders_plate_2.3mf', 'sensor.stekker_power': 100 }); await tik();
  zet({ [`${A1}printvoortgang`]: 100 }); await tik();
  zet({ [`${A1}printstatus`]: 'finish' }); await tik();                       // einde gezien, nog geen 2 min
  zet({ [`${A1}printstatus`]: 'running', [`${A1}printvoortgang`]: 1 }); await tik();   // zelfde bestand, meteen herstart
  const runs = db.prepare('SELECT * FROM printruns WHERE printer_id = ? ORDER BY id').all(mini);
  assert.equal(runs.length, 2, 'twee runs');
  assert.equal(runs[0].uitkomst, 'klaar');
  assert.equal(runs[1].uitkomst, 'bezig');
  // ander bestand zonder pauze (na ±100 %): ook een nieuwe run
  zet({ [`${A1}printvoortgang`]: 100 }); await tik();
  zet({ [`${A1}printvoortgang`]: 100, [`${A1}taaknaam`]: 'ander.3mf' }); await tik();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM printruns WHERE printer_id = ?').get(mini).n, 3);
  zet({ [`${A1}printvoortgang`]: 30 }); await tik();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM printruns WHERE printer_id = ?').get(mini).n, 3);
  // gewone voortgang zonder terugval: geen nieuwe run
  zet({ [`${A1}printvoortgang`]: 60 }); await tik();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM printruns WHERE printer_id = ?').get(mini).n, 3);
  zet({ [`${A1}printstatus`]: 'idle' });
});

test('R1b. start van een print met nog de 100 % en naam van de vorige taak: géén extra run', async () => {
  const db = getDb();
  // vorige print helemaal afgelopen (einde-uitstel voorbij)
  zet({ [`${A1}printstatus`]: 'idle' }); await tik();
  db.prepare(`UPDATE printruns SET uitkomst = 'klaar', geeindigd_op = datetime('now') WHERE printer_id = ? AND geeindigd_op IS NULL`).run(mini);
  const voor = db.prepare('SELECT COUNT(*) n FROM printruns WHERE printer_id = ?').get(mini).n;
  // opwarmen / filament laden: de printer meldt nog de oude taak op 100 %
  zet({ [`${A1}printstatus`]: 'running', [`${A1}printvoortgang`]: 100, [`${A1}taaknaam`]: 'ander.3mf' }); await tik();
  zet({ [`${A1}printvoortgang`]: 100 }); await tik();
  // de echte taak komt door
  zet({ [`${A1}printvoortgang`]: 0, [`${A1}taaknaam`]: 'nieuw.3mf' }); await tik();
  zet({ [`${A1}printvoortgang`]: 5 }); await tik();
  const runs = db.prepare('SELECT * FROM printruns WHERE printer_id = ? ORDER BY id').all(mini);
  assert.equal(runs.length, voor + 1, 'één run voor de nieuwe print');
  assert.equal(runs.at(-1).bestand, 'nieuw.3mf');
  assert.equal(runs.at(-1).uitkomst, 'bezig');
  zet({ [`${A1}printstatus`]: 'idle' }); await tik();
  db.prepare(`UPDATE printruns SET uitkomst = 'klaar', geeindigd_op = datetime('now') WHERE printer_id = ? AND geeindigd_op IS NULL`).run(mini);
});

test('R2. samengevoegde run splitsen (voorstel uit het verbruik) en afsluiten zonder run', async () => {
  const db = getDb();
  const t = (min) => new Date(Date.parse('2026-12-06T08:00:00Z') + min * 60000).toISOString();
  const id = Number(db.prepare(`INSERT INTO printruns (printer_id, gestart_op, geeindigd_op, uitkomst, bestand, kwh, gewicht_g) VALUES (?,?,?,'klaar','eih.3mf',1.2,190.9)`).run(mini, t(0), t(840)).lastInsertRowid);
  const ins = db.prepare('INSERT INTO wattmetingen (run_id, tijdstip, watt) VALUES (?,?,?)');
  for (let m = 0; m <= 840; m += 5) ins.run(id, t(m), m >= 415 && m <= 425 ? 8 : 90);   // pauze 415–425 min
  const v = (await vraag('GET', `/productie/runs/${id}/splitsvoorstel`)).data;
  assert.equal(v.bron, 'verbruik');
  assert.equal(v.eind1, t(415)); assert.equal(v.start2, t(425));
  assert.match((await vraag('POST', `/productie/runs/${id}/splits`, { eind1: t(900) })).data.error, /tussen de start en het einde/);
  const r = await vraag('POST', `/productie/runs/${id}/splits`, v);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [a, b] = [db.prepare('SELECT * FROM printruns WHERE id = ?').get(id), db.prepare('SELECT * FROM printruns WHERE id = ?').get(r.data.deel2.id)];
  assert.equal(a.geeindigd_op, t(415)); assert.equal(b.gestart_op, t(425)); assert.equal(b.geeindigd_op, t(840));
  assert.ok(Math.abs(a.kwh + b.kwh - 1.2) < 0.03, `kWh verdeeld: ${a.kwh} + ${b.kwh}`);
  assert.equal(b.gewicht_g, 190.9);
  assert.equal(b.bron, 'manueel');
  // afsluiten zonder run
  const pg = (await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 })).data.id;
  const k = (await vraag('POST', '/klanten', { type: 'particulier', voornaam: 'A', naam: 'B' })).data.id;
  const d = (await vraag('POST', '/dossiers', { titel: 'x', klant_id: k, regels: [{ type: 'printen', printer_id: mini, aantal: 5, tijd_min: 400, materialen: [{ filament_type_id: pg, gram: 190 }] }] })).data;
  await vraag('POST', `/dossiers/${d.id}/starten`);
  const op = db.prepare('SELECT id FROM printopdrachten WHERE dossier_regel_id = ?').get(d.regels[0].id).id;
  assert.match((await vraag('POST', `/productie/opdrachten/${op}/voltooi-zonder-run`, { aantal_goed: 'x' })).data.error, /Aantal goede stuks/);
  const z = await vraag('POST', `/productie/opdrachten/${op}/voltooi-zonder-run`, { aantal_goed: 5 });
  assert.equal(z.status, 200, JSON.stringify(z.data));
  assert.equal(z.data.status, 'voltooid');
  assert.equal(z.data.aantal_goed, 5);
  assert.equal(z.data.kost_onvolledig, 1);
  assert.match(z.data.kost_ontbreekt, /met de hand afgesloten/);
  assert.equal((await vraag('GET', `/dossiers/${d.id}`)).data.productie.status, 'klaar');
});

test('R3. korte run samenvoegen met de volgende run', async () => {
  const db = getDb();
  const t = m => new Date(Date.UTC(2026, 11, 9, 8, 0) + m * 60000).toISOString();
  const ins = db.prepare(`INSERT INTO printruns (printer_id, gestart_op, geeindigd_op, uitkomst, bestand, kwh, gewicht_g) VALUES (?,?,?,?,?,?,?)`);
  const kort = Number(ins.run(mini, t(0), t(5), 'klaar', 'oud.3mf', 0.02, null).lastInsertRowid);
  const echt = Number(ins.run(mini, t(5), t(300), 'klaar', 'echt.3mf', 0.5, 80).lastInsertRowid);
  db.prepare('INSERT INTO wattmetingen (run_id, tijdstip, watt) VALUES (?,?,?)').run(kort, t(2), 150);
  const info = await vraag('GET', `/productie/runs/${kort}`);
  assert.equal(info.data.samenvoegbaar?.id, echt);
  const r = await vraag('POST', `/productie/runs/${kort}/samenvoegen`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.id, echt);
  const x = db.prepare('SELECT * FROM printruns WHERE id = ?').get(echt);
  assert.equal(x.gestart_op, t(0));
  assert.equal(x.kwh, 0.52);
  assert.equal(x.bestand, 'echt.3mf');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM printruns WHERE id = ?').get(kort).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM wattmetingen WHERE run_id = ?').get(echt).n, 1);
  // geen volgende run kort erna → fout
  const r2 = await vraag('POST', `/productie/runs/${echt}/samenvoegen`);
  assert.equal(r2.status, 400);
});
