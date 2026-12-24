// 24-12: startoverzicht — voorraad per post + controlelijst.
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

test('S1. posten (filament, aankoopcategorie, zonder post) en controlelijst', async () => {
  const db = getDb();
  const lev = ok(await vraag('POST', '/leveranciers', { naam: 'Winkel S' }), 201).id;
  const pg = ok(await vraag('POST', '/filament/types', { merk_id: 1, materiaal_id: 1, verkoopprijs_per_kg: 25 }), 201).id;
  const kl = db.prepare(`SELECT id FROM filament_kleuren WHERE naam = 'Zwart'`).get().id;
  const zwart = ok(await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: pg, kleur_id: kl }), 201).id;
  ok(await vraag('POST', `/voorraad/artikelen/${zwart}/boeking`, { richting: 'in', aantal: 2, prijs_per_eenheid: 3 }));   // € 3/kg: verdacht
  const ring = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Sleutelring S', wordt_gekocht: true }), 201).id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'artikel', artikel_id: ring, aantal: 300, prijs_per_eenheid: 0.05 },
    { soort: 'kost', omschrijving: 'Bubbelfolie 10 m', aantal: 1, prijs_per_eenheid: 7.9 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  db.prepare(`UPDATE aankoop_regels SET categorie_id = (SELECT id FROM aankoop_categorieen WHERE sleutel = 'onderdelen'), categorie_zelf = 1 WHERE artikel_id = ?`).run(ring);
  ok(await vraag('POST', `/voorraad/artikelen/${ring}/boeking`, { richting: 'in', aantal: 35, prijs_per_eenheid: 0.05 }));
  const los = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Secondelijm S', wordt_gekocht: true }), 201).id;
  ok(await vraag('POST', `/voorraad/artikelen/${los}/boeking`, { richting: 'in', aantal: 2 }));   // geen prijs, geen post

  const s = ok(await vraag('GET', '/voorraad/startoverzicht'));
  assert.deepEqual(s.posten.map(p => p.naam), ['Filament', 'Onderdelen voor producten', 'Zonder post']);
  assert.equal(s.posten.find(p => p.naam === 'Onderdelen voor producten').waarde, 1.75);
  assert.deepEqual(s.controles.geen_prijs.map(x => x.omschrijving), ['Secondelijm S']);
  assert.deepEqual(s.controles.verdachte_prijs.map(x => x.artikel_id), [zwart]);
  assert.deepEqual(s.controles.zonder_post.map(x => x.omschrijving), ['Secondelijm S']);
  assert.deepEqual(s.controles.gekocht_niet_in_voorraad.map(x => [x.omschrijving, x.post]), [['Bubbelfolie 10 m', 'Verpakking']]);
  assert.ok(s.controles.niet_uit_factuur.some(x => x.artikel_id === ring), 'prijs uit een boeking, niet uit een factuur');
  assert.equal(s.nog_te_doen, 3); assert.equal(s.klaar, false);
});

test('S2. inventaris: artikel gekocht in een kost-categorie (gereedschap) staat in het startoverzicht maar niet op de voorraadlijst (tenzij aangevinkt)', async () => {
  const db = getDb();
  const lev = db.prepare("SELECT id FROM leveranciers WHERE naam = 'Winkel S'").get().id;
  const bout = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Soldeerbout S', wordt_gekocht: true }), 201).id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'artikel', artikel_id: bout, aantal: 1, prijs_per_eenheid: 12.95 }] }), 201);
  db.prepare("UPDATE aankoop_regels SET categorie_id = (SELECT id FROM aankoop_categorieen WHERE sleutel = 'gereedschap'), categorie_zelf = 1 WHERE aankoop_id = ?").run(ak.id);
  ok(await vraag('POST', `/voorraad/artikelen/${bout}/boeking`, { richting: 'in', aantal: 1, prijs_per_eenheid: 12.95 }));
  const s = ok(await vraag('GET', '/voorraad/startoverzicht'));
  const post = s.posten.find(p => p.naam === 'Gereedschap & werkmateriaal');
  assert.ok(post?.inventaris, JSON.stringify(s.posten)); assert.equal(post.op_lijst, false);
  assert.equal(s.totaal_inventaris, 12.95); assert.equal(Math.round((s.totaal - s.totaal_lijst) * 100) / 100, 12.95);
  const vandaag = new Date().toISOString().slice(0, 10);
  const lijst = ok(await vraag('GET', `/voorraad/voorraadlijst?datum=${vandaag}`));
  assert.ok(!lijst.regels.find(r => r.artikel_id === bout).meegeteld, 'standaard niet op de lijst');
  const sleutel = lijst.categorieen.find(c => c.naam === 'Gereedschap & werkmateriaal').sleutel;
  assert.ok(lijst.uitgesloten.includes(sleutel));
  const alles = ok(await vraag('GET', `/voorraad/voorraadlijst?datum=${vandaag}&uitgesloten=`));
  assert.ok(alles.regels.find(r => r.artikel_id === bout).meegeteld, 'zelf aangevinkt → wel mee');
});

test('S3. per artikel kiezen: grondstof of inventaris wint van de aankoopcategorie', async () => {
  const db = getDb();
  const bout = db.prepare("SELECT id FROM artikelen WHERE naam = 'Soldeerbout S'").get().id;
  const ring = db.prepare("SELECT id FROM artikelen WHERE naam = 'Sleutelring S'").get().id;
  const zet = async (id, boekhouding) => { const a = ok(await vraag('GET', `/voorraad/artikelen/${id}`)); ok(await vraag('PUT', `/voorraad/artikelen/${id}`, { ...a, boekhouding })); };
  let a = ok(await vraag('GET', `/voorraad/artikelen/${bout}`));
  assert.deepEqual(a.boekhouding_auto, { soort: 'inventaris', post: 'Gereedschap & werkmateriaal' }); assert.equal(a.boekhouding, null);
  await zet(bout, 'grondstof'); await zet(ring, 'inventaris');
  const vandaag = new Date().toISOString().slice(0, 10);
  const l = ok(await vraag('GET', `/voorraad/voorraadlijst?datum=${vandaag}`));
  assert.equal(l.regels.find(r => r.artikel_id === bout).meegeteld, true, 'grondstof: op de lijst');
  assert.equal(l.regels.find(r => r.artikel_id === ring).meegeteld, false, 'inventaris: niet op de lijst');
  await zet(bout, null);
  a = ok(await vraag('GET', `/voorraad/artikelen/${bout}`)); assert.equal(a.boekhouding, null, 'terug naar automatisch');
});
