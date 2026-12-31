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

test('S4. "Artikel maken": kostregel in een voorraadpost wordt een artikel in voorraad (factuurdatum, factuurprijs)', async () => {
  const db = getDb();
  const voor = ok(await vraag('GET', '/voorraad/startoverzicht')).controles.gekocht_niet_in_voorraad;
  const bubbel = voor.find(x => x.omschrijving === 'Bubbelfolie 10 m');
  assert.ok(bubbel, JSON.stringify(voor));
  const aankoop = db.prepare('SELECT datum FROM aankopen WHERE id = ?').get(bubbel.aankoop_id);

  // onbekende of ongeldige regels: niets gebeurt
  assert.equal((await vraag('POST', '/voorraad/startoverzicht/artikelen-maken', { regel_ids: [] })).status, 400);
  assert.equal((await vraag('POST', '/voorraad/startoverzicht/artikelen-maken', { regel_ids: [bubbel.id, 999999] })).status, 400);
  assert.equal(db.prepare('SELECT artikel_id FROM aankoop_regels WHERE id = ?').get(bubbel.id).artikel_id, null, 'alles of niets');

  const { verslag } = ok(await vraag('POST', '/voorraad/startoverzicht/artikelen-maken', { regel_ids: [bubbel.id] }));
  assert.equal(verslag.length, 1); assert.equal(verslag[0].nieuw, true);
  const artikelId = verslag[0].artikel_id;
  assert.equal(db.prepare('SELECT artikel_id FROM aankoop_regels WHERE id = ?').get(bubbel.id).artikel_id, artikelId);
  const partij = db.prepare('SELECT * FROM voorraad_partijen WHERE aankoop_regel_id = ?').get(bubbel.id);
  assert.equal(partij.artikel_id, artikelId); assert.equal(partij.aantal_resterend, 1); assert.equal(partij.prijs_per_eenheid, 7.9);
  assert.equal(partij.ontvangen_op, aankoop.datum, 'op de factuurdatum');

  const na = ok(await vraag('GET', '/voorraad/startoverzicht'));
  assert.ok(!na.controles.gekocht_niet_in_voorraad.some(x => x.id === bubbel.id), 'uit de lijst');
  const rij = na.regels.find(r => r.artikel_id === artikelId);
  assert.equal(rij?.post, 'Verpakking', 'post volgt uit de aankoopcategorie');
  assert.equal(rij.waarde, 7.9);

  // tweede keer dezelfde regel: staat niet meer in de lijst
  assert.equal((await vraag('POST', '/voorraad/startoverzicht/artikelen-maken', { regel_ids: [bubbel.id] })).status, 400);
});

test('S5. "Artikel maken" hergebruikt een bestaand artikel met dezelfde naam en rekent verpakkingen om naar stuks', async () => {
  const db = getDb();
  const lev = db.prepare("SELECT id FROM leveranciers WHERE naam = 'Winkel S'").get().id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: '  bubbelfolie   10 M ', aantal: 2, prijs_per_eenheid: 10 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  db.prepare(`UPDATE aankoop_regels SET categorie_id = (SELECT id FROM aankoop_categorieen WHERE sleutel = 'verpakking'), categorie_zelf = 1, per_verpakking = 5 WHERE aankoop_id = ?`).run(ak.id);
  const regel = db.prepare('SELECT id FROM aankoop_regels WHERE aankoop_id = ?').get(ak.id).id;
  const bestaand = db.prepare("SELECT id FROM artikelen WHERE naam = 'Bubbelfolie 10 m'").get().id;
  const { verslag } = ok(await vraag('POST', '/voorraad/startoverzicht/artikelen-maken', { regel_ids: [regel] }));
  assert.equal(verslag[0].artikel_id, bestaand); assert.equal(verslag[0].nieuw, false);
  const partij = db.prepare('SELECT * FROM voorraad_partijen WHERE aankoop_regel_id = ?').get(regel);
  assert.equal(partij.aantal_ontvangen, 10, '2 verpakkingen × 5 stuks'); assert.equal(partij.prijs_per_eenheid, 2);
  const a = ok(await vraag('GET', `/inkoop/aankopen/${ak.id}`));
  assert.equal(a.status, 'ontvangen');
});

test('S6. aangebroken bijhouden: voorstel op naam, open rollen in de telling en op de voorraadlijst', async () => {
  const db = getDb();
  const tape = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Verpakkingstape transparant S', wordt_gekocht: true }), 201).id;
  const tas = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Draagtas papier kraft S', wordt_gekocht: true }), 201).id;
  let a = ok(await vraag('GET', `/voorraad/artikelen/${tape}`));
  assert.equal(a.open_bijhouden, 1, 'tape: voorstel aan');
  assert.equal(ok(await vraag('GET', `/voorraad/artikelen/${tas}`)).open_bijhouden, 0, 'draagtas: niet');

  ok(await vraag('POST', `/voorraad/artikelen/${tape}/boeking`, { richting: 'in', aantal: 4, prijs_per_eenheid: 0.85 }));
  // telling: 3 geteld, 1 open
  ok(await vraag('POST', '/voorraad/telling', { regels: [{ artikel_id: tape, geteld: 3, rollen_open: 1 }] }));
  a = ok(await vraag('GET', `/voorraad/artikelen/${tape}`));
  assert.equal(a.voorraad, 3); assert.equal(a.rollen_open, 1);
  // niet bij een artikel zonder vinkje
  ok(await vraag('POST', `/voorraad/artikelen/${tas}/boeking`, { richting: 'in', aantal: 2, prijs_per_eenheid: 0.8 }));
  assert.equal((await vraag('POST', '/voorraad/telling', { regels: [{ artikel_id: tas, geteld: 2, rollen_open: 1 }] })).status, 400);

  // voorraadlijst: open rol aan open_pct (50 %)
  const vandaag = new Date().toISOString().slice(0, 10);
  const rij = ok(await vraag('GET', `/voorraad/voorraadlijst?datum=${vandaag}&open_pct=50`)).regels.find(r => r.artikel_id === tape);
  assert.equal(rij.open, 1); assert.equal(rij.waarde, Math.round((2 * 0.85 + 0.85 / 2) * 100) / 100);

  // opslaan zonder het veld: blijft aan; uitvinken: open rollen weg
  const { open_bijhouden, ...zonder } = a;
  ok(await vraag('PUT', `/voorraad/artikelen/${tape}`, zonder));
  assert.equal(db.prepare('SELECT open_bijhouden FROM artikelen WHERE id = ?').get(tape).open_bijhouden, 1);
  ok(await vraag('PUT', `/voorraad/artikelen/${tape}`, { ...a, open_bijhouden: false }));
  const na = db.prepare('SELECT open_bijhouden, rollen_open FROM artikelen WHERE id = ?').get(tape);
  assert.deepEqual({ ...na }, { open_bijhouden: 0, rollen_open: 0 });
  assert.ok(open_bijhouden !== undefined);
});

test('S7. bij een aankoop: elke kostregel kan een artikel worden (ook in een kost-categorie); concept = koppelen, ontvangen volgt', async () => {
  const db = getDb();
  const lev = db.prepare("SELECT id FROM leveranciers WHERE naam = 'Winkel S'").get().id;
  // ingeboekt: alleslijm in "Gereedschap & werkmateriaal"
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: 'cre-ation alleslijm 100ml S', aantal: 2, prijs_per_eenheid: 0.74 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  db.prepare(`UPDATE aankoop_regels SET categorie_id = (SELECT id FROM aankoop_categorieen WHERE sleutel = 'gereedschap'), categorie_zelf = 1 WHERE aankoop_id = ?`).run(ak.id);
  const regel = db.prepare('SELECT id FROM aankoop_regels WHERE aankoop_id = ?').get(ak.id).id;
  const { verslag, aankoop } = ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/regels/${regel}/artikel`, {}));
  assert.equal(verslag.ingeboekt, true); assert.equal(verslag.aantal, 2);
  assert.equal(aankoop.regels[0].soort, 'artikel'); assert.equal(aankoop.status, 'ontvangen');
  assert.equal(ok(await vraag('GET', `/voorraad/artikelen/${verslag.artikel_id}`)).voorraad, 2);
  // tweede keer: geen kostregel meer
  assert.equal((await vraag('POST', `/inkoop/aankopen/${ak.id}/regels/${regel}/artikel`, {})).status, 400);

  // concept: enkel koppelen, voorraad pas bij ontvangen
  const c = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: 'cre-ation tacky glue 100ml S', aantal: 1, prijs_per_eenheid: 0.74 }] }), 201);
  const cr = db.prepare('SELECT id FROM aankoop_regels WHERE aankoop_id = ?').get(c.id).id;
  const v2 = ok(await vraag('POST', `/inkoop/aankopen/${c.id}/regels/${cr}/artikel`, {})).verslag;
  assert.equal(v2.ingeboekt, false);
  assert.equal(ok(await vraag('GET', `/voorraad/artikelen/${v2.artikel_id}`)).voorraad, 0);
  ok(await vraag('POST', `/inkoop/aankopen/${c.id}/ontvangen`, { lijnen: [{ regel_id: cr, aantal: 1 }] }));
  assert.equal(ok(await vraag('GET', `/voorraad/artikelen/${v2.artikel_id}`)).voorraad, 1);
  // regel van een andere aankoop: geweigerd
  assert.equal((await vraag('POST', `/inkoop/aankopen/${ak.id}/regels/${cr}/artikel`, {})).status, 400);
});
