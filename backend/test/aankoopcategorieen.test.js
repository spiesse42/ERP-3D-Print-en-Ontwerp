// 24-12: categorieën per aankoopregel — raden, leren, nieuwe categorie uit een
// import, Financiën (privé telt niet), Accountable-zip en dubbels in de wachtrij.
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { vervangLezer } from '../integraties/gemini.js';
import { wachtrijKlaar } from '../routes/inlezen.js';
import { leesAccountablePreview } from '../integraties/pdftekst.js';

let server, basis, lev;
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { vervangLezer(null); server.close(); sluitDb(); });
async function vraag(methode, pad, body) {
  const res = await fetch(basis + pad, { method: methode, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch { /* leeg */ }
  return { status: res.status, data };
}
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.data)); return r.data; };
const catId = naam => getDb().prepare('SELECT id FROM aankoop_categorieen WHERE naam = ?').get(naam)?.id;
const regelsVan = id => getDb().prepare('SELECT r.omschrijving, c.naam AS cat, r.categorie_zelf, r.kost_soort FROM aankoop_regels r LEFT JOIN aankoop_categorieen c ON c.id = r.categorie_id WHERE r.aankoop_id = ? ORDER BY r.volgorde').all(id);

test('K1. standaardcategorieën; raden op trefwoord, filament, onbekend = niet ingedeeld', async () => {
  const { categorieen } = ok(await vraag('GET', '/inkoop/categorieen'));
  assert.equal(categorieen.length, 16);
  assert.ok(categorieen.find(c => c.naam === 'Investeringen' && c.telt_als === 'investering'));
  lev = ok(await vraag('POST', '/leveranciers', { naam: 'Winkel Test' }), 201).id;
  const a = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [
    { soort: 'kost', omschrijving: 'pincet set 10-delig', aantal: 1, prijs_per_eenheid: 2.96 },
    { soort: 'kost', omschrijving: 'Verzendkosten', aantal: 1, prijs_per_eenheid: 4.95 },
    { soort: 'kost', omschrijving: 'verpakkingstape bruin', aantal: 4, prijs_per_eenheid: 0.85 },
    { soort: 'kost', omschrijving: '3D printer combo', aantal: 1, prijs_per_eenheid: 749 },
    { soort: 'kost', omschrijving: 'Decoratief beeldje', aantal: 1, prijs_per_eenheid: 56.41 }] }), 201);
  assert.deepEqual(regelsVan(a.id).map(r => [r.cat, r.kost_soort]), [['Gereedschap & werkmateriaal', 'overige'], ['Verzending', 'verzending'],
    ['Verpakking', 'overige'], ['Investeringen', 'investering'], [null, 'overige']]);
  const lijst = ok(await vraag('GET', '/inkoop/aankopen/' + a.id));
  assert.equal(lijst.regels[0].categorie, 'Gereedschap & werkmateriaal');
});

test('K2. zelf kiezen wordt onthouden: volgende keer dezelfde omschrijving → zelfde categorie', async () => {
  const db = getDb();
  const regel = db.prepare("SELECT id FROM aankoop_regels WHERE omschrijving = 'Decoratief beeldje'").get().id;
  ok(await vraag('POST', '/inkoop/categorieen/regels', { regel_ids: [regel], categorie_id: catId('Aangekochte producten') }));
  const b = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: 'DECORATIEF beeldje', aantal: 1, prijs_per_eenheid: 50 }] }), 201);
  assert.equal(regelsVan(b.id)[0].cat, 'Aangekochte producten');
  // in het formulier wijzigen → zelf gekozen; ongewijzigd opslaan behoudt het
  const ak = ok(await vraag('GET', '/inkoop/aankopen/' + b.id));
  const body = r => ({ leverancier_id: lev, regels: [{ id: ak.regels[0].id, soort: 'kost', omschrijving: 'DECORATIEF beeldje', aantal: 1, prijs_per_eenheid: 50, ...r }] });
  ok(await vraag('PUT', '/inkoop/aankopen/' + b.id, body({ categorie_id: catId('Privé / niet zakelijk') })));
  assert.deepEqual([regelsVan(b.id)[0].cat, regelsVan(b.id)[0].categorie_zelf], ['Privé / niet zakelijk', 1]);
  ok(await vraag('PUT', '/inkoop/aankopen/' + b.id, body({ categorie_id: catId('Privé / niet zakelijk') })));
  assert.equal(regelsVan(b.id)[0].categorie_zelf, 1);
});

test('K3. nieuwe categorie vanuit het indelen; Financiën per categorie, privé telt niet mee', async () => {
  const db = getDb();
  const c = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: 'Flyers A6 500 stuks', aantal: 1, prijs_per_eenheid: 30 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${c.id}/bestellen`, {}));
  const regel = db.prepare('SELECT id FROM aankoop_regels WHERE aankoop_id = ?').get(c.id).id;
  const r = ok(await vraag('POST', '/inkoop/categorieen/regels', { regel_ids: [regel], nieuwe_categorie: { naam: 'Marketing & drukwerk', telt_als: 'kost', trefwoord: 'flyers' } }));
  assert.equal(r.categorie.naam, 'Marketing & drukwerk');
  // trefwoord werkt voor een andere omschrijving
  const d = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: 'Flyers A5', aantal: 1, prijs_per_eenheid: 10 }] }), 201);
  assert.equal(regelsVan(d.id)[0].cat, 'Marketing & drukwerk');
  // privé (K2) + investering tellen niet als kost
  for (const a of db.prepare('SELECT id FROM aankopen WHERE besteld_op IS NULL').all()) await vraag('POST', `/inkoop/aankopen/${a.id}/bestellen`, {});
  const jaar = db.prepare('SELECT substr(datum,1,4) j FROM aankopen LIMIT 1').get().j;
  const o = ok(await vraag('GET', `/financien/overzicht?jaar=${jaar}`));
  const per = Object.fromEntries(o.per_categorie.map(x => [x.naam, x.bedrag]));
  assert.equal(per['Privé / niet zakelijk'], 50); assert.equal(per['Marketing & drukwerk'], 40); assert.equal(per.Investeringen, 749);
  assert.equal(o.totaal.investeringen, 749);
  // kosten: pincet 2,96 + verzending 4,95 + flyers 40 = 47,91; materiaal (telt als voorraad): verpakking 3,40 + beeldje 56,41
  assert.equal(o.totaal.kosten, 47.91); assert.equal(o.totaal.materiaal, 59.81);
});

test('K4. factuur inlezen: categorie per regel, nieuwe categorie voorgesteld door Gemini en aangemaakt bij bevestigen', async () => {
  vervangLezer(async () => ({ documentsoort: 'factuur', leverancier: { naam: 'Drukkerij Test' }, factuurnummer: 'DT-1', datum: '2026-12-01', totaal_incl_btw: 25,
    regels: [{ soort: 'kost', omschrijving: 'Visitekaartjes 250 st', aantal: 1, prijs_per_eenheid: 20, categorie: 'Drukwerk' },
      { soort: 'kost', omschrijving: 'Shipping', aantal: 1, prijs_per_eenheid: 5, categorie: 'Verzending' }] }));
  const fd = new FormData(); fd.append('bestand', new Blob(['%PDF-1.4 nep'], { type: 'application/pdf' }), 'dt.pdf');
  const r = await (await fetch(`${basis}/inkoop/inlezen`, { method: 'POST', body: fd })).json();
  const [a, b] = r.voorstel.regels;
  assert.equal(a.categorie_id, null); assert.equal(a.nieuwe_categorie, 'Drukwerk');
  assert.equal(b.categorie_id, catId('Verzending')); assert.equal(b.nieuwe_categorie, null);
  assert.deepEqual(r.voorstel.nieuwe_categorieen, ['Drukwerk']);
  const ak = ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, { leverancier: { naam: 'Drukkerij Test' }, factuurnummer: 'DT-1', datum: '2026-12-01', documentsoort: 'factuur', zonder_voorraad: true,
    regels: [{ soort: 'kost', omschrijving: a.omschrijving, aantal: 1, prijs_per_eenheid: 20, nieuwe_categorie: { naam: 'Drukwerk', telt_als: 'kost' } },
      { soort: 'kost', omschrijving: b.omschrijving, aantal: 1, prijs_per_eenheid: 5, categorie_id: b.categorie_id }] }), 201);
  assert.deepEqual(regelsVan(ak.id).map(x => [x.cat, x.categorie_zelf]), [['Drukwerk', 1], ['Verzending', 0]]);
});

test('K5. PDF-preview van Accountable lezen zonder Gemini', () => {
  const t = `Factuur van leverancier 1\nFactuurnummer: 1234567890 Factuurdatum: 12/10/2026\nVan\nWinkel Test BV\nTeststraat 1\nVAT: BE0123456749\nAan\nX\nOmschrijving Aantal Prijs BTW % Bedrag\n`
    + `verpakkingstape transparant 50m\nverpakkingstape transparant 50m\n4 €0.70 21% €2.81\nusb-c hub 4-poort\n1 €3.30 21% €3.30\n`
    + `Totaalbedrag excl. BTW € 6.11\nTotaal BTW € 1.28\nTotaalbedrag incl. BTW € 7.39\nDeze PDF-preview werd door Accountable gegenereerd.`;
  const g = leesAccountablePreview(t);
  assert.equal(g.leverancier.naam, 'Winkel Test BV'); assert.equal(g.factuurnummer, '1234567890'); assert.equal(g.datum, '2026-10-12');
  assert.equal(g.totaal_incl_btw, 7.39);
  assert.deepEqual(g.regels.map(r => [r.omschrijving, r.aantal, r.regeltotaal]), [['verpakkingstape transparant 50m', 4, 3.4], ['usb-c hub 4-poort', 1, 3.99]]);
  assert.equal(leesAccountablePreview('gewone factuur'), null);
});

test('K6. Accountable-zip: enkel Aankopen, zelfde bestand niet twee keer, dezelfde factuur twee keer = dubbel in de wachtrij', async () => {
  getDb().prepare(`UPDATE inlees_wachtrij SET status = 'afgehandeld'`).run();
  vervangLezer(async ({ bestandsnaam }) => ({ documentsoort: 'factuur', leverancier: { naam: 'Webshop Test GmbH' }, factuurnummer: 'F-1001', datum: '2026-08-26', totaal_incl_btw: 10,
    regels: [{ soort: 'kost', omschrijving: `Polymaker tas ${bestandsnaam}`, aantal: 1, prijs_per_eenheid: 10 }] }));
  const zip = new JSZip();
  zip.file('Originele documenten/Aankopen/20260801_Webshop_A.pdf', '%PDF-1.4 een');
  zip.file('Originele documenten/Aankopen/20260803_Webshop GmbH_B.pdf', '%PDF-1.4 twee');
  zip.file('Originele documenten/Aankopen/kopie.pdf', '%PDF-1.4 een');
  zip.file('Originele documenten/Verkopen/V1.pdf', '%PDF-1.4 verkoop');
  const fd = new FormData(); fd.append('bestand', new Blob([await zip.generateAsync({ type: 'uint8array' })], { type: 'application/zip' }), 'export.zip');
  const res = await fetch(`${basis}/inkoop/inlezen/wachtrij/zip`, { method: 'POST', body: fd });
  assert.deepEqual(await res.json(), { toegevoegd: 2, overgeslagen_verkopen: 1, al_in_wachtrij: 1, ander_type: 0 });
  await wachtrijKlaar();
  const lijst = ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst.sort((a, b) => a.id - b.id);
  assert.deepEqual(lijst.map(j => j.uitkomst), ['nieuw', 'dubbel_wachtrij']);
  assert.equal(lijst[1].samenvatting.dubbel_van, '20260801_Webshop_A.pdf');
});

test('K7. een los cijfer is geen trefwoord ("Tier: 1" is geen filament); migratie 061 herstelt het trefwoord', async () => {
  const db = getDb();
  const a = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'kost', omschrijving: 'Concurrent Builds - Tier: 1 - ∞', aantal: 1, prijs_per_eenheid: 0 }] }), 201);
  assert.notEqual(regelsVan(a.id)[0].cat, 'Filament');
  assert.doesNotMatch(db.prepare("SELECT trefwoorden FROM aankoop_categorieen WHERE sleutel = 'filament'").get().trefwoorden, /1,75/);
});

test('K8. artikelregel zonder omschrijving: categorie op de naam van het artikel', async () => {
  const a = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Ferm soldeerbout', wordt_gekocht: true }), 201).id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, regels: [{ soort: 'artikel', artikel_id: a, aantal: 1, prijs_per_eenheid: 12.95 }] }), 201);
  assert.equal(regelsVan(ak.id)[0].cat, 'Gereedschap & werkmateriaal');
});
