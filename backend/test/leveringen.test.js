// Stap 5c: leveringen in meerdere keren, voorraad FIFO, pakbon, ongedaan maken.
process.env.MAIL_NEP = '1';
if (!process.env.PUPPETEER_EXECUTABLE_PATH && (await import('fs')).existsSync('/opt/pw-browsers/chromium')) process.env.PUPPETEER_EXECUTABLE_PATH = '/opt/pw-browsers/chromium';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { sluitBrowser, vindBrowser } from '../documenten/pdf.js';
import { nepPostvak } from '../documenten/mail.js';

let server, basis;
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); sluitDb(); await sluitBrowser(); });
async function vraag(methode, pad, body) {
  const res = await fetch(basis + pad, { method: methode, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
  if ((res.headers.get('content-type') || '').includes('pdf')) return { status: res.status, pdf: Buffer.from(await res.arrayBuffer()) };
  let data = null; try { data = await res.json(); } catch { /* leeg */ }
  return { status: res.status, data };
}
const jaar = new Date().getFullYear();
const vandaag = new Date().toISOString().slice(0, 10);
let d, klant, hond, ring, verzending;
const voorraad = async id => (await vraag('GET', `/voorraad/artikelen/${id}`)).data.voorraad;

test('G0. voorbereiding: eigen product met voorraad, gekocht artikel, dienst', async () => {
  await vraag('PUT', '/printers/1', { naam: 'Bambu Lab A1 Mini', machine_per_uur: 0.18, verbruik_watt: 95 });
  klant = (await vraag('POST', '/klanten', { type: 'particulier', naam: 'Maes', email: 'm@voorbeeld.be' })).data.id;
  hond = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Hondje', zelf_geprint: true, wordt_verkocht: true, verkoopprijs: 8 })).data.id;
  ring = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Sleutelring', wordt_gekocht: true, wordt_verkocht: true, verkoopprijs: 1 })).data.id;
  verzending = (await vraag('POST', '/voorraad/artikelen', { type: 'dienst', naam: 'Verzending', wordt_verkocht: true, verkoopprijs: 4.5, vaste_prijs: true })).data.id;
  await vraag('POST', `/voorraad/artikelen/${hond}/boeking`, { richting: 'in', aantal: 5, prijs: 2, reden: 'productie' });
  await vraag('POST', `/voorraad/artikelen/${ring}/boeking`, { richting: 'in', aantal: 2, prijs: 0.3, reden: 'ontvangst' });
  assert.equal(await voorraad(hond), 5);
  d = (await vraag('POST', '/dossiers', { titel: 'Hondjes', klant_id: klant, regels: [
    { type: 'printen', omschrijving: 'Naamplaatje', printer_id: 1, aantal: 3, tijd_min: 60 },
    { type: 'artikel', artikel_id: hond, aantal: 4 },
    { type: 'artikel', artikel_id: ring, aantal: 3 },
    { type: 'artikel', artikel_id: verzending, aantal: 1 },
    { type: 'ontwerp', minuten: 15 }] })).data;
  assert.deepEqual(d.leverbaar.map(x => x.omschrijving), ['Naamplaatje', 'Hondje', 'Sleutelring'], 'geen dienst, geen ontwerp');
  assert.equal(d.lever_status, 'geen');
  assert.ok(d.stappen.includes('geleverd'));
});

test('G1. eerste levering: deels, voorraad FIFO eraf, pakbon PB-…-001', async () => {
  const [np, h, rg] = d.leverbaar;
  let r = await vraag('POST', `/dossiers/${d.id}/leveringen`, { datum: vandaag, regels: [{ regel_id: rg.regel_id, aantal: 3 }] });
  assert.match(r.data.error, /Sleutelring: Onvoldoende voorraad: 2 beschikbaar/);
  assert.equal(await voorraad(ring), 2, 'niets geboekt bij een fout');
  assert.equal(getDb().prepare('SELECT COUNT(*) n FROM leveringen').get().n, 0, 'transactie teruggedraaid');
  r = await vraag('POST', `/dossiers/${d.id}/leveringen`, { datum: vandaag, regels: [{ regel_id: np.regel_id, aantal: 5 }] });
  assert.match(r.data.error, /nog 3 te leveren/);
  assert.match((await vraag('POST', `/dossiers/${d.id}/leveringen`, { datum: vandaag, regels: [] })).data.error, /minstens één regel/);
  r = await vraag('POST', `/dossiers/${d.id}/leveringen`, { datum: vandaag, opmerking: 'Rest volgt', regels: [
    { regel_id: np.regel_id, aantal: 2 }, { regel_id: h.regel_id, aantal: '4' }, { regel_id: rg.regel_id, aantal: '' }] });
  assert.equal(r.status, 201);
  d = r.data;
  assert.equal(d.leveringen[0].nummer, `PB-${jaar}-001`);
  assert.equal(d.fase, 'deels');
  assert.equal(await voorraad(hond), 1);
  const m = getDb().prepare(`SELECT * FROM voorraad_mutaties WHERE artikel_id = ? AND reden = 'levering'`).all(hond);
  assert.equal(m.length, 1); assert.equal(m[0].aantal, -4); assert.equal(m[0].bron_type, 'levering_regel');
  const lijst = (await vraag('GET', `/voorraad/mutaties?artikel_id=${hond}&reden=levering`)).data;
  assert.deepEqual(lijst[0].bron, { label: `Levering PB-${jaar}-001`, pad: `/dossiers/${d.id}?tab=leveringen` }, 'bron klikbaar in Mutaties');
  assert.deepEqual(d.leverbaar.map(x => x.rest), [1, 0, 3]);
});

test('G2. geleverde regels beschermd; annuleren/verwijderen geweigerd', async () => {
  const zonderHond = d.regels.filter(x => x.artikel_id !== hond).map(({ werkelijk: _w, ...x }) => x);
  let r = await vraag('PUT', `/dossiers/${d.id}`, { soort: 'klant', klant_id: klant, titel: 'Hondjes', regels: zonderHond });
  assert.match(r.data.error, /al \(deels\) geleverd en kan niet weg/);
  const minder = d.regels.map(({ werkelijk: _w, ...x }) => (x.type === 'printen' ? { ...x, aantal: 1 } : x));
  r = await vraag('PUT', `/dossiers/${d.id}`, { soort: 'klant', klant_id: klant, titel: 'Hondjes', regels: minder });
  assert.match(r.data.error, /al 2 stuks geleverd/);
  const meer = d.regels.map(({ werkelijk: _w, ...x }) => (x.type === 'printen' ? { ...x, aantal: 4 } : x));
  r = await vraag('PUT', `/dossiers/${d.id}`, { soort: 'klant', klant_id: klant, titel: 'Hondjes', regels: meer });
  assert.equal(r.status, 200, 'meer bestellen mag');
  d = r.data;
  assert.match((await vraag('POST', `/dossiers/${d.id}/annuleren`)).data.error, /leveringen ongedaan/);
  assert.match((await vraag('DELETE', `/dossiers/${d.id}`)).data.error, /al geleverd/);
});

test('G3. tweede levering → geleverd; afrekenen daarna; levering ook na afrekenen', async () => {
  await vraag('POST', `/voorraad/artikelen/${ring}/boeking`, { richting: 'in', aantal: 1, prijs: 0.3, reden: 'ontvangst' });
  const rest = d.leverbaar.filter(x => x.rest > 0).map(x => ({ regel_id: x.regel_id, aantal: x.rest }));
  d = (await vraag('POST', `/dossiers/${d.id}/leveringen`, { datum: vandaag, regels: rest })).data;
  assert.equal(d.fase, 'geleverd');
  assert.equal(d.acties.leveren, false);
  assert.equal(await voorraad(ring), 0);
  assert.equal((await vraag('GET', '/dossiers')).data.find(x => x.id === d.id).fase, 'geleverd');
  const l = (await vraag('GET', '/leveringen')).data;
  assert.equal(l.length, 2);
  assert.equal(l[0].klant, 'Maes');
});

test('G4. pakbon PDF + mail', { skip: !vindBrowser() && 'geen Chromium' }, async () => {
  const eerste = d.leveringen[0];
  const r = await vraag('GET', `/leveringen/${eerste.id}/pdf`);
  assert.equal(r.pdf.subarray(0, 5).toString(), '%PDF-');
  const m = await vraag('POST', `/leveringen/${eerste.id}/mail`, { aan: 'm@voorbeeld.be' });
  assert.equal(m.status, 200);
  assert.equal(nepPostvak().at(-1).attachments[0].filename, `Pakbon PB-${jaar}-001.pdf`);
});

test('G5. enkel de laatste levering ongedaan; voorraad terug op dezelfde partijen', async () => {
  const [eerste, tweede] = d.leveringen;
  assert.match((await vraag('DELETE', `/leveringen/${eerste.id}`)).data.error, /Enkel de laatste/);
  d = (await vraag('DELETE', `/leveringen/${tweede.id}`)).data;
  assert.equal(d.fase, 'deels');
  assert.equal(await voorraad(ring), 3, 'alle 3 sleutelringen terug');
  const corr = getDb().prepare(`SELECT * FROM voorraad_mutaties WHERE artikel_id = ? AND reden = 'correctie'`).all(ring);
  assert.deepEqual(corr.map(c => c.aantal), [2, 1], 'terug op dezelfde twee partijen (FIFO: 2 + 1)');
  const partijen = getDb().prepare('SELECT aantal_resterend FROM voorraad_partijen WHERE artikel_id = ? ORDER BY id').all(ring).map(p => p.aantal_resterend);
  assert.deepEqual(partijen, [2, 1]);
  d = (await vraag('DELETE', `/leveringen/${eerste.id}`)).data;
  assert.equal(d.fase, 'nieuw');
  assert.equal(await voorraad(hond), 5);
  // nieuwe levering krijgt een nieuw nummer (niet hergebruikt)
  const h = d.leverbaar.find(x => x.omschrijving === 'Hondje');
  d = (await vraag('POST', `/dossiers/${d.id}/leveringen`, { datum: vandaag, regels: [{ regel_id: h.regel_id, aantal: 1 }] })).data;
  assert.equal(d.leveringen[0].nummer, `PB-${jaar}-00${getDb().prepare(`SELECT laatste FROM nummering WHERE reeks = 'PB'`).get().laatste}`);
  assert.notEqual(d.leveringen[0].nummer, `PB-${jaar}-001`);
  // eigen product: geen levering
  const e = (await vraag('POST', '/dossiers', { titel: 'Eigen', soort: 'eigen', regels: [{ type: 'artikel', artikel_id: hond, aantal: 1 }] })).data;
  assert.match((await vraag('POST', `/dossiers/${e.id}/leveringen`, { datum: vandaag, regels: [] })).data.error, /Enkel een klantopdracht/);
});

test('G6. printregel uit een product: onderdelen in de prijs (klant, niet voorraad) en uit voorraad bij de levering', async () => {
  // (zonder verkoopprijs: met een verkoopprijs geldt die als eindbedrag in een klantdossier, zie L1b)
  const kh = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Sleutelhanger rechthoek', zelf_geprint: true, wordt_verkocht: true })).data.id;
  const r = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Ring G6', wordt_gekocht: true })).data.id;
  const bk = await vraag('POST', `/voorraad/artikelen/${r}/boeking`, { richting: 'in', aantal: 3, prijs_per_eenheid: 0.12, reden: 'ontvangst' });
  assert.equal(bk.status, 200, JSON.stringify(bk.data));
  assert.equal((await vraag('PUT', `/producten/${kh}/onderdelen`, { onderdelen: [{ onderdeel_id: r, aantal: 1 }] })).status, 200);
  const regel = { type: 'printen', omschrijving: 'Sleutelhangers', printer_id: 1, aantal: 4, tijd_min: 60, artikel_id: kh };
  const zonder = (await vraag('POST', '/bereken', { regels: [{ ...regel, artikel_id: null }] })).data;
  const met = (await vraag('POST', '/bereken', { regels: [regel] })).data;
  assert.equal(met.regels[0]._berekend.detail.onderdelen, 0.48, '4 stuks × 1 ring × € 0,12');
  assert.equal(Math.round((met.totaal - zonder.totaal) * 100) / 100, 0.48);
  assert.equal(met.prijsopbouw.onderdelen, 0.48);
  assert.equal(met.regels[0]._berekend.kost.onderdelen, 0.48);
  assert.equal(met.productiekost.opbouw.onderdelen, 0.48);
  assert.equal(Math.round((zonder.regels[0]._berekend.kost.winst - met.regels[0]._berekend.kost.winst) * 100) / 100, 0, 'onderdelen aan kostprijs: winst gelijk');
  const vr = (await vraag('POST', '/bereken', { regels: [regel], onderdelen: false })).data;
  assert.equal(vr.totaal, zonder.totaal, 'voorraaddossier: niet meegerekend');

  const e = (await vraag('POST', '/dossiers', { titel: 'Voorraad G6', soort: 'eigen', regels: [regel] })).data;
  assert.equal(e.berekening.regels[0]._berekend.detail.onderdelen, 0);
  let k = (await vraag('POST', '/dossiers', { titel: 'Sleutelhangers G6', klant_id: klant, regels: [regel] })).data;
  assert.equal(k.berekening.regels[0]._berekend.detail.onderdelen, 0.48);
  const lv = k.leverbaar.find(x => x.type === 'printen');
  k = (await vraag('POST', `/dossiers/${k.id}/leveringen`, { datum: vandaag, regels: [{ regel_id: lv.regel_id, aantal: 4 }] })).data;
  assert.equal(await voorraad(r), 0, '3 ringen eraf, 1 te weinig');
  assert.match(getDb().prepare(`SELECT tekst o FROM gebeurtenissen WHERE entiteit = 'dossier' AND entiteit_id = ? AND tekst LIKE 'Geleverd%' ORDER BY id DESC`).get(k.id)?.o || '', /Ring G6 \(1 te weinig/);
  k = (await vraag('DELETE', `/leveringen/${k.leveringen[0].id}`)).data;
  assert.equal(await voorraad(r), 3, 'ongedaan: ringen terug');
});

test('G7. afrekenen: het geprinte deel van een product met onderdelen gaat mee op de automatische pakbon', async () => {
  const kh = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Sleutelhanger G7', zelf_geprint: true, wordt_verkocht: true, verkoopprijs: 1.5 })).data.id;
  const r = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Ring G7', wordt_gekocht: true })).data.id;
  await vraag('POST', `/voorraad/artikelen/${r}/boeking`, { richting: 'in', aantal: 10, prijs_per_eenheid: 0.1, reden: 'ontvangst' });
  await vraag('PUT', `/producten/${kh}/onderdelen`, { onderdelen: [{ onderdeel_id: r, aantal: 1 }] });
  let k = (await vraag('POST', '/dossiers', { titel: 'G7', klant_id: klant, regels: [{ type: 'printen', omschrijving: 'Hangers', printer_id: 1, aantal: 4, tijd_min: 60, artikel_id: kh }] })).data;
  k = (await vraag('POST', `/dossiers/${k.id}/starten`)).data;
  const o = getDb().prepare('SELECT id FROM printopdrachten WHERE dossier_regel_id = ?').get(k.regels[0].id);
  const iso = u => new Date(Date.now() - u * 3600e3).toISOString();
  const run = (await vraag('POST', '/productie/runs', { printer_id: 1, gestart_op: iso(3), geeindigd_op: iso(1), uitkomst: 'klaar', kwh: 0.1 })).data;
  assert.equal((await vraag('POST', `/productie/runs/${run.id}/koppel`, { printopdracht_id: o.id })).status, 200);
  assert.equal((await vraag('POST', `/productie/opdrachten/${o.id}/bevestig`, { aantal_goed: 3 })).status, 200);
  k = (await vraag('POST', `/dossiers/${k.id}/afrekenen`, { soort: 'factuur', nummer: 'G7-1', datum: vandaag })).data;
  assert.equal(await voorraad(r), 7, '3 geprinte stuks geleverd → 3 ringen eraf');
  assert.equal(k.leverbaar[0].geleverd, 3);
  assert.equal(k.leverbaar[0].rest, 1, 'nog niet geprint = niet geleverd');
  assert.ok(getDb().prepare(`SELECT 1 FROM printopdrachten WHERE dossier_regel_id = ? AND voltooid_op IS NULL AND geannuleerd_op IS NULL`).get(k.regels[0].id), 'de rest blijft gepland');
});

test('G8. printregel → printprofiel van het product; één kost per stuk (zelf ingevuld → geschat)', async () => {
  const kh = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Sleutelhanger G8', zelf_geprint: true, wordt_verkocht: true, verkoopprijs: 1.5, productieprijs: 0.6 })).data.id;
  let kost = (await vraag('GET', `/producten/${kh}/kost`)).data.per_stuk;
  assert.deepEqual([kost.bron, kost.bedrag], ['zelf ingevuld', 0.6]);
  const pg = getDb().prepare('SELECT id FROM filament_types LIMIT 1').get()?.id
    ?? (await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 })).data.id;
  // één plaat met 20 stuks (zonder "per stuk"): totalen van de plaat
  const regel = { type: 'printen', printer_id: 1, aantal: 20, per_stuk: false, tijd_min: 751, voorbereiding_min: 10, nabewerking_min: 10, materialen: [{ filament_type_id: pg, gram: 171 }] };
  const p = (await vraag('POST', `/productie/printprofiel/${kh}/uit-regel`, { regel })).data;
  assert.equal(p.vervangen, false);
  assert.deepEqual([p.profiel.tijd_min, p.profiel.per_plaat, p.profiel.voorbereiding_min, p.profiel.nabewerking_min, p.profiel.materialen[0].gram, p.profiel.printer_id], [37.55, 20, 10, 0.5, 8.55, 1]);
  kost = (await vraag('GET', `/producten/${kh}/kost`)).data.per_stuk;
  assert.equal(kost.bron, 'geschat');
  const lijst = (await vraag('GET', '/voorraad/artikelen')).data.find(a => a.id === kh);
  assert.equal(lijst.kost.soort, 'geschat');
  assert.equal(lijst.kost.bedrag, Math.round(kost.bedrag * 1e4) / 1e4);
  const prod = (await vraag('GET', '/producten')).data.find(a => a.id === kh);
  assert.equal(prod.kost_bron, 'geschat');
  // per stuk met stuks per plaat: voorbereiding per plaat, rest per stuk
  const p2 = (await vraag('POST', `/productie/printprofiel/${kh}/uit-regel`, { regel: { ...regel, aantal: 100, per_stuk: true, per_plaat: 20, tijd_min: 3755, voorbereiding_min: 50, nabewerking_min: 50 } })).data;
  assert.equal(p2.vervangen, true);
  assert.deepEqual([p2.profiel.tijd_min, p2.profiel.voorbereiding_min, p2.profiel.nabewerking_min], [37.55, 10, 0.5]);
  assert.equal((await vraag('POST', `/productie/printprofiel/${hond}/uit-regel`, { regel: { type: 'ontwerp' } })).status, 400);
});

test('G9. gekocht artikel (enkel "gekocht", uit een factuur) bruikbaar in een dossier: aan inkoopprijs, levering uit voorraad', async () => {
  const tand = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Tandwiel test', wordt_gekocht: true })).data.id;
  await vraag('POST', `/voorraad/artikelen/${tand}/boeking`, { richting: 'in', aantal: 2, prijs_per_eenheid: 4.25, reden: 'ontvangst' });
  const dd = (await vraag('POST', '/dossiers', { titel: 'Herstelling', klant_id: klant, regels: [{ type: 'artikel', artikel_id: tand, aantal: 2 }] })).data;
  const b = dd.berekening.regels[0]._berekend;
  assert.equal(b.eindbedrag, 8.5, 'inkoopprijs × aantal');
  assert.ok(dd.berekening.volledig, 'niet "onvolledig"');
  assert.deepEqual(dd.leverbaar.map(x => x.omschrijving), ['Tandwiel test']);
  const r = await vraag('POST', `/dossiers/${dd.id}/leveringen`, { datum: vandaag, regels: [{ regel_id: dd.leverbaar[0].regel_id, aantal: 2 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(await voorraad(tand), 0, 'uit voorraad');
  // zonder inkoopprijs: blijft onvolledig (eindbedrag zelf invullen)
  const leeg = (await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Zonder prijs test', wordt_gekocht: true })).data.id;
  const d2 = (await vraag('POST', '/dossiers', { titel: 'Leeg', klant_id: klant, regels: [{ type: 'artikel', artikel_id: leeg, aantal: 1 }] })).data;
  assert.equal(d2.berekening.volledig, false);
});
