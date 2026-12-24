// 23-12: oude aankoopfacturen opnieuw inlezen — zonder voorraad, vergelijken
// met wat al bestaat (verschillen overnemen) en de wachtrij (meerdere tegelijk).
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { vervangLezer, GeminiFout } from '../integraties/gemini.js';
import { vervangKoersFetch } from '../integraties/wisselkoers.js';
import { wachtrijKlaar, startWachtrij, herkoppelOud } from '../routes/inlezen.js';
import { AC_PRODUCTS } from './fixtures/gemini-antwoorden.js';

let server, basis;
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
async function lees(antwoord) {
  vervangLezer(async () => structuredClone(antwoord));
  const fd = new FormData();
  fd.append('bestand', new Blob(['%PDF-1.4 nep'], { type: 'application/pdf' }), 'f.pdf');
  const res = await fetch(`${basis}/inkoop/inlezen`, { method: 'POST', body: fd });
  return await res.json();
}
const alsBody = (v, extra = {}) => ({
  leverancier: v.leverancier.id ? { id: v.leverancier.id } : v.leverancier, factuurnummer: v.factuurnummer, datum: v.datum,
  regels: v.regels.map(r => ({ soort: r.soort, artikel_id: r.artikel_id, nieuw_artikel: r.nieuw_artikel, filament: r.filament ? { ...r.filament, verkoopprijs_per_kg: 25 } : undefined,
    omschrijving: r.omschrijving, productcode: r.productcode, aantal: r.aantal, prijs_per_eenheid: r.prijs_per_eenheid })), ...extra,
});
const voorraad = () => getDb().prepare('SELECT COALESCE(SUM(aantal_resterend),0) n FROM voorraad_partijen').get().n;

let akId;
const anders = structuredClone(AC_PRODUCTS);
test('F1. zonder voorraad: aankoop afgesloten, geen voorraad, niet "besteld"', async () => {
  const r = await lees(AC_PRODUCTS);
  const v0 = voorraad();
  const ak = ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { zonder_voorraad: true })), 201);
  akId = ak.id;
  const a = ok(await vraag('GET', `/inkoop/aankopen/${ak.id}`));
  assert.equal(a.status, 'afgesloten');
  assert.ok(a.regels.every(x => x.openstaand === 0));
  assert.equal(voorraad(), v0, 'geen voorraad bijgeboekt');
  const arts = ok(await vraag('GET', '/voorraad/artikelen'));
  assert.ok(arts.every(x => !x.besteld), 'niets als besteld geteld');
  assert.equal((await vraag('POST', `/inkoop/aankopen/${ak.id}/ontvangen`, { lijnen: [] })).status, 400, 'niets te ontvangen');
});

test('F2. dezelfde factuur opnieuw: vergelijking; met een andere prijs → verschil overnemen', async () => {
  const zelfde = await lees(AC_PRODUCTS);
  assert.equal(zelfde.voorstel.vergelijking.klopt, true, JSON.stringify(zelfde.voorstel.vergelijking));
  anders.regels[0].prijs_per_eenheid = Number(anders.regels[0].prijs_per_eenheid) + 1;
  anders.totaal_incl_btw = Number(anders.totaal_incl_btw) + Number(anders.regels[0].aantal || 1);
  const r = await lees(anders);
  const v = r.voorstel.vergelijking;
  assert.equal(v.klopt, false);
  assert.ok(v.verschillen.some(x => x.soort === 'prijs'), JSON.stringify(v.verschillen));
  const ak = ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { aankoop_id: v.aankoop.id, overnemen: true, zonder_voorraad: true })), 201);
  assert.equal(ak.id, akId);
  const na = await lees(anders);
  assert.equal(na.voorstel.vergelijking.klopt, true, JSON.stringify(na.voorstel.vergelijking.verschillen));
  assert.equal(getDb().prepare(`SELECT COUNT(*) n FROM bijlagen WHERE entiteit = 'aankoop' AND entiteit_id = ?`).get(akId).n, 1, 'geen tweede PDF');
});

test('F3. wachtrij: meerdere bestanden, in de achtergrond gelezen, uitkomst per factuur', async () => {
  const nieuw = structuredClone(anders); nieuw.factuurnummer = 'NIEUW-1';
  let n = 0;
  vervangLezer(async () => { n += 1; if (n === 3) throw new Error('onleesbaar'); return structuredClone(n === 1 ? anders : nieuw); });
  const fd = new FormData();
  for (const x of ['a.pdf', 'b.pdf', 'c.pdf']) fd.append('bestanden', new Blob(['%PDF-1.4 nep'], { type: 'application/pdf' }), x);
  const res = await fetch(`${basis}/inkoop/inlezen/wachtrij`, { method: 'POST', body: fd });
  assert.equal(res.status, 201);
  await wachtrijKlaar();
  const l = ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst;
  const per = Object.fromEntries(l.map(j => [j.bestandsnaam, j]));
  assert.equal(per['a.pdf'].uitkomst, 'aanwezig_ok');
  assert.equal(per['b.pdf'].uitkomst, 'nieuw');
  assert.equal(per['c.pdf'].status, 'fout');
  // nieuw → nakijken en bevestigen (zonder voorraad) → afgehandeld
  const r = ok(await vraag('GET', `/inkoop/inlezen/wachtrij/${per['b.pdf'].id}`));
  ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { zonder_voorraad: true })), 201);
  // al aanwezig → afhandelen
  ok(await vraag('POST', `/inkoop/inlezen/wachtrij/${per['a.pdf'].id}/afhandelen`, { pdf: true }));
  const open = ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst;
  assert.deepEqual(open.map(j => j.bestandsnaam), ['c.pdf']);
  // opnieuw proberen
  vervangLezer(async () => structuredClone(nieuw));
  ok(await vraag('POST', `/inkoop/inlezen/wachtrij/${per['c.pdf'].id}/opnieuw`));
  await wachtrijKlaar();
  assert.equal(ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst[0].uitkomst, 'aanwezig_ok');
});

test('F4. kosten: licentie-factuur meteen afgesloten; printer = investering, apart in Financiën; inboeken in één klik', async () => {
  const lic = { leverancier: { naam: 'Layer & Leaf' }, factuurnummer: 'LL-1', datum: '2026-11-02', totaal_incl_btw: 12,
    regels: [{ soort: 'kost', omschrijving: 'Patreon membership november', aantal: 1, prijs_per_eenheid: 12 }] };
  const r = await lees(lic);
  assert.equal(r.voorstel.regels[0].kost_soort, 'licentie');
  const ak = ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { meteen_ontvangen: true })), 201);
  assert.equal(ok(await vraag('GET', `/inkoop/aankopen/${ak.id}`)).status, 'afgesloten');
  // printer → investering (ook als Gemini "artikel" zegt), via de wachtrij in één klik ingeboekt
  const pr = { leverancier: { naam: 'Bambu Lab' }, factuurnummer: 'BL-9', datum: '2026-11-05', totaal_incl_btw: 699,
    regels: [{ soort: 'artikel', omschrijving: 'Bambu Lab P1S 3D Printer', aantal: 1, prijs_per_eenheid: 699 }] };
  vervangLezer(async () => structuredClone(pr));
  const fd = new FormData(); fd.append('bestanden', new Blob(['%PDF-1.4 nep'], { type: 'application/pdf' }), 'printer.pdf');
  await fetch(`${basis}/inkoop/inlezen/wachtrij`, { method: 'POST', body: fd });
  await wachtrijKlaar();
  const job = ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst.find(j => j.bestandsnaam === 'printer.pdf');
  assert.equal(job.samenvatting.inboekbaar, true);
  assert.deepEqual(job.samenvatting.kosten, ['investering']);
  ok(await vraag('POST', `/inkoop/inlezen/wachtrij/${job.id}/inboeken`, { voorraad: false }), 201);
  const o = ok(await vraag('GET', '/financien/overzicht?jaar=2026'));
  assert.equal(o.totaal.investeringen, 699);
  assert.ok(o.totaal.kosten >= 12);
  assert.ok(o.maanden.find(m => m.maand === '2026-11').aankopen < 699, 'investering niet in de aankopen/winst');
});

test('F5. wachtrij: tijdelijke Gemini-fout → later automatisch opnieuw, wachtrij pauzeert', async () => {
  const db = getDb();
  db.prepare(`UPDATE inlees_wachtrij SET status = 'afgehandeld'`).run();
  const nieuw = structuredClone(anders); nieuw.factuurnummer = 'HERHAAL-1';
  let n = 0;
  vervangLezer(async () => { n += 1; if (n === 1) throw new GeminiFout('Gemini weigert tijdelijk', { status: 429, tijdelijk: true }); return structuredClone(nieuw); });
  const fd = new FormData();
  for (const x of ['p.pdf', 'q.pdf']) fd.append('bestanden', new Blob(['%PDF-1.4 nep'], { type: 'application/pdf' }), x);
  assert.equal((await fetch(`${basis}/inkoop/inlezen/wachtrij`, { method: 'POST', body: fd })).status, 201);
  await wachtrijKlaar();
  let rij = ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst;
  const p = rij.find(j => j.bestandsnaam === 'p.pdf'), q = rij.find(j => j.bestandsnaam === 'q.pdf');
  assert.equal(p.status, 'wacht'); assert.equal(p.pogingen, 1); assert.ok(p.volgende_poging); assert.match(p.fout, /tijdelijk/);
  assert.equal(q.status, 'wacht', 'tweede factuur wacht mee (pauze)'); assert.equal(n, 1);
  // tijd verstreken → beide gelezen, de uitgestelde eerst
  db.prepare(`UPDATE inlees_wachtrij SET volgende_poging = datetime('now', '-1 minute') WHERE id = ?`).run(p.id);
  startWachtrij(); await wachtrijKlaar();
  rij = ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst;
  assert.deepEqual(rij.filter(j => ['p.pdf', 'q.pdf'].includes(j.bestandsnaam)).map(j => j.status), ['klaar', 'klaar']);
  // geen tijdelijke fout (bv. onleesbaar) → meteen 'fout'
  vervangLezer(async () => { throw new GeminiFout('Gemini kon dit bestand niet verwerken (400).', { status: 400 }); });
  const fd2 = new FormData(); fd2.append('bestanden', new Blob(['%PDF-1.4 nep'], { type: 'application/pdf' }), 'r.pdf');
  await fetch(`${basis}/inkoop/inlezen/wachtrij`, { method: 'POST', body: fd2 }); await wachtrijKlaar();
  assert.equal(ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst.find(j => j.bestandsnaam === 'r.pdf').status, 'fout');
});

test('F6. al ingelezen als artikels (met 2 dubbele regels), nu als kosten gelezen: regels herkend op naam, overnemen zet niets dubbel en haalt de dubbels weg', async () => {
  const db = getDb();
  const lev = ok(await vraag('POST', '/leveranciers', { naam: 'Winkel F6' }), 201).id;
  const art = async naam => ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam, wordt_gekocht: true }), 201).id;
  const a1 = await art('lampjes set 3st'), a2 = await art('stekkerdoos 5-v + usb'), a3 = await art('lampjes set 3st (inclusief korting)');
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, extern_factuurnummer: 'F6-1', datum: '2026-08-18', regels: [
    { soort: 'artikel', artikel_id: a1, aantal: 1, prijs_per_eenheid: 1.88 }, { soort: 'artikel', artikel_id: a2, aantal: 1, prijs_per_eenheid: 8.88 },
    { soort: 'artikel', artikel_id: a3, aantal: 1, prijs_per_eenheid: 1.88 }, { soort: 'kost', omschrijving: 'stekkerdoos 5-v + usb (inclusief korting)', aantal: 1, prijs_per_eenheid: 8.88 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  db.prepare('UPDATE aankopen SET zonder_voorraad = 1 WHERE id = ?').run(ak.id);
  const r = await lees({ documentsoort: 'factuur', leverancier: { naam: 'Winkel F6' }, factuurnummer: 'F6-1', datum: '2026-08-18', totaal_incl_btw: 10.76,
    regels: [{ soort: 'kost', omschrijving: 'lampjes set 3st', aantal: 1, prijs_per_eenheid: 1.88 }, { soort: 'kost', omschrijving: 'stekkerdoos 5-v + usb', aantal: 1, prijs_per_eenheid: 8.88 }] });
  const v = r.voorstel.vergelijking;
  assert.equal(v.herkend, 2); assert.equal(v.factuurregels, 2); assert.equal(v.ontbrekend.length, 2);
  assert.ok(!v.verschillen.some(x => x.soort === 'extra'), JSON.stringify(v.verschillen));
  const uit = ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { aankoop_id: ak.id, overnemen: true, zonder_voorraad: true, verwijder_ontbrekend: true })), 201);
  assert.equal(uit.toegevoegd, 0); assert.equal(uit.verwijderd, 2);
  const na = ok(await vraag('GET', `/inkoop/aankopen/${ak.id}`));
  assert.equal(na.regels.length, 2); assert.equal(na.totaal, 10.76);
  assert.deepEqual(na.regels.map(x => x.artikel_id), [a1, a2], 'de artikels blijven (geen kosten erbij)');
});

test('F7. zelfde factuur: wat ooit als artikel gekoppeld werd blijft artikel (lampjes), de rest kost (verlengsnoer); Financiën volgt de categorie', async () => {
  const db = getDb();
  const lev = ok(await vraag('POST', '/leveranciers', { naam: 'Winkel F7' }), 201).id;
  const lamp = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Puck lampjes', wordt_gekocht: true }), 201).id;
  db.prepare('INSERT INTO artikel_leveranciers (artikel_id, leverancier_id, omschrijving) VALUES (?,?,?)').run(lamp, lev, 'puck verlichting 3st multicolor');
  const r = await lees({ documentsoort: 'factuur', leverancier: { naam: 'Winkel F7' }, factuurnummer: 'F7-1', datum: '2026-09-11', totaal_incl_btw: 12.95,
    regels: [{ soort: 'kost', omschrijving: 'puck verlichting 3st multicolor', aantal: 1, prijs_per_eenheid: 6.96 },
      { soort: 'kost', omschrijving: 'pro-max verlengsnoer wit 5m', aantal: 1, prijs_per_eenheid: 5.99 }] });
  const [a, b] = r.voorstel.regels;
  assert.deepEqual([a.soort, a.artikel_id, a.status], ['artikel', lamp, 'herkend']);
  assert.deepEqual([b.soort, b.artikel_id ?? null], ['kost', null]);
  assert.equal(b.categorie_id, db.prepare("SELECT id FROM aankoop_categorieen WHERE sleutel = 'bureau'").get().id);
  const ak = ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { zonder_voorraad: true })), 201);
  const regels = db.prepare(`SELECT r.artikel_id, c.telt_als FROM aankoop_regels r LEFT JOIN aankoop_categorieen c ON c.id = r.categorie_id WHERE r.aankoop_id = ? ORDER BY r.volgorde`).all(ak.id);
  assert.deepEqual(regels, [{ artikel_id: lamp, telt_als: 'voorraad' }, { artikel_id: null, telt_als: 'kost' }]);
  // een artikel met een kost-categorie (bv. gereedschap als artikel bijgehouden) telt in Financiën als kost
  const r1 = db.prepare('SELECT id FROM aankoop_regels WHERE aankoop_id = ? AND artikel_id = ?').get(ak.id, lamp).id;
  const voor = ok(await vraag('GET', '/financien/overzicht?jaar=2026')).totaal;
  ok(await vraag('POST', '/inkoop/categorieen/regels', { regel_ids: [r1], categorie_id: db.prepare("SELECT id FROM aankoop_categorieen WHERE sleutel = 'gereedschap'").get().id }));
  const na = ok(await vraag('GET', '/financien/overzicht?jaar=2026')).totaal;
  assert.equal(Math.round((na.kosten - voor.kosten) * 100) / 100, 6.96); assert.equal(Math.round((voor.materiaal - na.materiaal) * 100) / 100, 6.96);
});

test('F8. oud resultaat in de wachtrij (vóór de update): opnieuw gekoppeld zonder Gemini — categorieën en de veilige vergelijking', async () => {
  const db = getDb();
  db.prepare(`UPDATE inlees_wachtrij SET status = 'afgehandeld'`).run();
  let n = 0;
  vervangLezer(async () => { n += 1; return { documentsoort: 'factuur', leverancier: { naam: 'Winkel F6' }, factuurnummer: 'F6-1', datum: '2026-08-18', totaal_incl_btw: 10.76,
    regels: [{ soort: 'kost', omschrijving: 'lampjes set 3st', aantal: 1, prijs_per_eenheid: 1.88 }, { soort: 'kost', omschrijving: 'stekkerdoos 5-v + usb', aantal: 1, prijs_per_eenheid: 8.88 }] }; });
  const fd = new FormData(); fd.append('bestanden', new Blob(['%PDF-1.4 oud'], { type: 'application/pdf' }), 'oud.pdf');
  await fetch(`${basis}/inkoop/inlezen/wachtrij`, { method: 'POST', body: fd }); await wachtrijKlaar();
  const j = db.prepare(`SELECT * FROM inlees_wachtrij WHERE bestandsnaam = 'oud.pdf'`).get();
  // zoals een resultaat van vóór de update: geen "gelezen", geen versie, geen categorieën, oude vergelijking
  const { bijlagenMap } = await import('../db/index.js');
  const fs = await import('node:fs'); const path = await import('node:path');
  const f = path.join(bijlagenMap(), 'tmp', `${j.token}.res.json`);
  const oud = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete oud.gelezen; delete oud.versie;
  oud.voorstel.regels.forEach(r => { delete r.categorie_id; });
  delete oud.voorstel.vergelijking.herkend; delete oud.voorstel.vergelijking.ontbrekend;
  fs.writeFileSync(f, JSON.stringify(oud));
  db.prepare(`UPDATE inlees_wachtrij SET uitkomst = 'nieuw', samenvatting = '{}' WHERE id = ?`).run(j.id);
  herkoppelOud(db);
  const rij = db.prepare('SELECT uitkomst, samenvatting FROM inlees_wachtrij WHERE id = ?').get(j.id);
  assert.equal(rij.uitkomst, 'aanwezig_ok', 'F6-1 klopt intussen');
  const r = ok(await vraag('GET', `/inkoop/inlezen/wachtrij/${j.id}`));
  assert.ok(r.voorstel.regels.some(x => x.categorie_id), 'categorieën opnieuw bepaald');
  assert.equal(r.voorstel.vergelijking.herkend, 2);
  assert.equal(r.gelezen, undefined, 'ruwe lezing niet naar de browser');
  assert.equal(n, 1, 'Gemini niet opnieuw gebruikt');
});

test('F9. btw: prijzen excl. btw gelezen → 21% bijgerekend (totaal klopt); geen btw op de factuur → melding; juiste prijzen blijven ongemoeid', async () => {
  const basisG = { documentsoort: 'factuur', leverancier: { naam: 'Verpakking F9' }, factuurnummer: 'VF9', datum: '2026-11-03' };
  // zoals de factuur van een verpakkingsleverancier: eenheidsprijzen excl. btw, btw apart onderaan
  let r = await lees({ ...basisG, totaal_incl_btw: 100.91, regels: [
    { soort: 'kost', omschrijving: 'Postdoos 35x22x13', aantal: 50, prijs_per_eenheid: 1.16 },
    { soort: 'kost', omschrijving: 'Postdoos 12x7x4', aantal: 50, prijs_per_eenheid: 0.31 },
    { soort: 'kost', omschrijving: 'Aangerekende transportkosten', aantal: 1, prijs_per_eenheid: 9.9 }] });
  assert.deepEqual(r.voorstel.btw, { geen_btw: false, bijgerekend: [21] });
  assert.deepEqual(r.voorstel.regels.map(x => x.prijs_per_eenheid), [1.4036, 0.3751, 11.979]);
  assert.equal(r.voorstel.klopt, true);
  // al incl. btw: niets veranderen
  r = await lees({ ...basisG, factuurnummer: 'VF9b', totaal_incl_btw: 12.1, regels: [{ soort: 'kost', omschrijving: 'Tape', aantal: 1, prijs_per_eenheid: 12.1 }] });
  assert.deepEqual(r.voorstel.btw, { geen_btw: false, bijgerekend: null });
  assert.equal(r.voorstel.regels[0].prijs_per_eenheid, 12.1);
  // geen btw (0%, intracommunautair): melding, niets bijrekenen
  r = await lees({ ...basisG, factuurnummer: 'VF9c', totaal_incl_btw: 15.86, btw_vermeld: false, btw_bedrag: 0, regels: [{ soort: 'kost', omschrijving: 'Rol tape', aantal: 1, prijs_per_eenheid: 15.86, btw_pct: 0 }] });
  assert.deepEqual(r.voorstel.btw, { geen_btw: true, bijgerekend: null });
  assert.equal(r.voorstel.regels[0].prijs_per_eenheid, 15.86);
  // klopt niet, ook niet met btw (bv. een regel ontbreekt): niets omrekenen
  r = await lees({ ...basisG, factuurnummer: 'VF9d', totaal_incl_btw: 50, regels: [{ soort: 'kost', omschrijving: 'Doos', aantal: 1, prijs_per_eenheid: 10 }] });
  assert.deepEqual(r.voorstel.btw, { geen_btw: false, bijgerekend: null }); assert.equal(r.voorstel.klopt, false);
});

test('F10. één factuurregel in twee gelezen (code zonder prijs + prijs zonder code) → één regel; kleur via de officiële naam; klopt met de aankoop', async () => {
  const db = getDb();
  const merk = db.prepare("SELECT id FROM filament_merken WHERE naam = 'Azurefilm'").get().id;
  const mat = db.prepare("SELECT id FROM filament_materialen WHERE naam = 'PLA Matte HS'").get().id;
  const kleur = { id: Number(db.prepare("INSERT INTO filament_kleuren (naam, hex, basis, officieel) VALUES ('Sali groen (Sage)', '#9caf88', 'Sali groen', 'Sage')").run().lastInsertRowid) };
  const pg = ok(await vraag('POST', '/filament/types', { merk_id: merk, materiaal_id: mat, verkoopprijs_per_kg: 30 }), 201).id;
  const fil = ok(await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: pg, kleur_id: kleur.id }), 201).id;
  const lev = ok(await vraag('POST', '/leveranciers', { naam: '3D Winkel F10' }), 201).id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, extern_factuurnummer: 'R-F10', datum: '2026-08-19', regels: [
    { soort: 'artikel', artikel_id: fil, aantal: 1, prijs_per_eenheid: 21.49 }, { soort: 'kost', omschrijving: 'Verpakking en verzending', aantal: 1, prijs_per_eenheid: 6.9 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  db.prepare('UPDATE aankopen SET zonder_voorraad = 1 WHERE id = ?').run(ak.id);
  const r = await lees({ documentsoort: 'factuur', leverancier: { naam: '3D Winkel F10' }, factuurnummer: 'R-F10', datum: '2026-08-19', totaal_incl_btw: 28.39, regels: [
    { soort: 'filament', productcode: 'AZU-FM171-6021', omschrijving: 'AzureFilm PLA Matte HS Sage 1,75 mm / 1000 g', aantal: 1 },
    { soort: 'filament', omschrijving: 'AzureFilm PLA Matte HS Sage', aantal: 1, prijs_per_eenheid: 21.49, merk: 'AzureFilm', materiaal: 'PLA Matte HS' },
    { soort: 'kost', omschrijving: 'Verpakking en verzending', aantal: 1, prijs_per_eenheid: 6.9 }] });
  const v = r.voorstel;
  assert.equal(v.regels.length, 2, JSON.stringify(v.regels.map(x => x.omschrijving)));
  assert.deepEqual([v.regels[0].artikel_id, v.regels[0].prijs_per_eenheid, v.regels[0].productcode], [fil, 21.49, 'AZU-FM171-6021']);
  assert.equal(v.vergelijking.klopt, true, JSON.stringify(v.vergelijking.verschillen));
});

test('F11. factuur in dollar: omgerekend aan de ECB-koers (bewaard), regeltotaal wint bij tegenspraak, categorie via de leveranciersnaam, niet in één klik inboeken', async () => {
  let vragen = 0;
  vervangKoersFetch(async url => { vragen += 1; assert.match(url, /2026-10-12\?from=USD&to=EUR/); return new Response(JSON.stringify({ date: '2026-10-12', rates: { EUR: 0.9 } }), { status: 200 }); });
  const g = { documentsoort: 'factuur', leverancier: { naam: 'Netlify, Inc.' }, factuurnummer: 'SAX-6', datum: '2026-10-12', munt: 'USD', totaal_incl_btw: 9,
    regels: [{ soort: 'kost', omschrijving: 'Concurrent Builds - Tier: 1 - ∞', aantal: 1, prijs_per_eenheid: 40, regeltotaal: 0, categorie: 'Filament' },
      { soort: 'kost', omschrijving: 'Members - Oct 12 – Nov 11, 2026', aantal: 1, prijs_per_eenheid: 9, regeltotaal: 9, categorie: 'Filament' }] };
  const r = await lees(g);
  const v = r.voorstel;
  assert.deepEqual(v.munt, { munt: 'USD', koers: 0.9, koersdatum: '2026-10-12', origineel_totaal: 9 });
  assert.deepEqual(v.regels.map(x => x.prijs_per_eenheid), [0, 8.1]);
  assert.equal(v.totaal_factuur, 8.1); assert.equal(v.klopt, true);
  const web = getDb().prepare("SELECT id FROM aankoop_categorieen WHERE sleutel = 'website'").get().id;
  assert.deepEqual(v.regels.map(x => x.categorie_id), [web, web], 'Netlify → Website & domein, niet "Filament" van het reservemodel');
  await lees({ ...g, factuurnummer: 'SAX-7' });
  assert.equal(vragen, 1, 'koers één keer opgehaald en bewaard');
  const k = ok(await vraag('GET', '/inkoop/inlezen/koers?munt=usd&datum=2026-10-12'));
  assert.equal(k.koers, 0.9);
  vervangKoersFetch(async () => { throw new Error('offline'); });
  const r2 = await lees({ ...g, factuurnummer: 'SAX-8', datum: '2026-10-13' });
  assert.equal(r2.voorstel.munt.koers, null); assert.equal(r2.voorstel.totaal_factuur, 9, 'niet omgerekend zonder koers');
  vervangKoersFetch(null);
});

test('F12. korting op het totaal → aparte negatieve regel (categorie van de producten); korting onder een artikel → in die prijs; € 0 verzending is geen verschil', async () => {
  const db = getDb();
  const lev = ok(await vraag('POST', '/leveranciers', { naam: 'Winkel F12' }), 201).id;
  const a1 = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Rol F12 A', wordt_gekocht: true }), 201).id;
  const a2 = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Rol F12 B', wordt_gekocht: true }), 201).id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, extern_factuurnummer: 'K-12', datum: '2026-08-26', regels: [
    { soort: 'artikel', artikel_id: a1, aantal: 1, prijs_per_eenheid: 20 }, { soort: 'artikel', artikel_id: a2, aantal: 2, prijs_per_eenheid: 15 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  db.prepare('UPDATE aankopen SET zonder_voorraad = 1 WHERE id = ?').run(ak.id);
  db.prepare("INSERT INTO artikel_leveranciers (artikel_id, leverancier_id, omschrijving) VALUES (?, ?, 'Rol F12 A'), (?, ?, 'Rol F12 B')").run(a1, lev, a2, lev);
  db.prepare("UPDATE aankoop_regels SET categorie_id = (SELECT id FROM aankoop_categorieen WHERE sleutel = 'onderdelen'), categorie_zelf = 1 WHERE aankoop_id = ?").run(ak.id);
  const g = { documentsoort: 'factuur', leverancier: { naam: 'Winkel F12' }, factuurnummer: 'K-12', datum: '2026-08-26', totaal_incl_btw: 49.95, regels: [
    { soort: 'artikel', omschrijving: 'Rol F12 A', aantal: 1, prijs_per_eenheid: 20 }, { soort: 'artikel', omschrijving: 'Rol F12 B', aantal: 2, prijs_per_eenheid: 15 },
    { soort: 'kost', omschrijving: '10% korting', aantal: 1, prijs_per_eenheid: -5 }, { soort: 'kost', omschrijving: 'Verzendkosten', aantal: 1, prijs_per_eenheid: 4.95 },
    { soort: 'kost', omschrijving: 'Verpakking en verzending', aantal: 1, prijs_per_eenheid: 0 }] };
  const r = await lees(g);
  const v = r.voorstel;
  assert.deepEqual(v.korting, { op_artikels: 0, op_totaal: { bedrag: -5, omschrijving: '10% korting' } });
  assert.deepEqual(v.regels.filter(x => x.artikel_id).map(x => x.prijs_per_eenheid), [20, 15], 'artikels houden hun prijs');
  const k = v.regels.find(x => x.korting);
  assert.deepEqual([k.prijs_per_eenheid, k.aantal, k.categorie_id], [-5, 1, db.prepare("SELECT id FROM aankoop_categorieen WHERE sleutel = 'onderdelen'").get().id]);
  assert.equal(v.klopt, true);
  // ook als Gemini het kortingsbedrag positief gaf
  const r2 = await lees({ ...g, factuurnummer: 'K-12b', regels: g.regels.map(x => (x.omschrijving === '10% korting' ? { ...x, prijs_per_eenheid: 5 } : x)) });
  assert.equal(r2.voorstel.korting?.op_totaal?.bedrag, -5); assert.equal(r2.voorstel.klopt, true);
  // overnemen: de korting komt erbij als aparte regel, € 0 niet
  assert.ok(!v.vergelijking.verschillen.some(x => /€ 0,00\)/.test(x.tekst)), JSON.stringify(v.vergelijking.verschillen));
  ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(v, { aankoop_id: ak.id, overnemen: true, zonder_voorraad: true })), 201);
  const na = ok(await vraag('GET', `/inkoop/aankopen/${ak.id}`));
  assert.deepEqual(na.regels.map(x => [x.weergave, x.prijs_per_eenheid]), [['Rol F12 A', 20], ['Rol F12 B', 15], ['10% korting', -5], ['Verzendkosten', 4.95]]);
  assert.equal(na.totaal, 49.95);
  // korting net onder een artikel (zonder %/code) → in de prijs van dat artikel
  const r3 = await lees({ ...g, factuurnummer: 'K-12c', totaal_incl_btw: 40.95, regels: [
    { soort: 'artikel', omschrijving: 'Rol F12 A', aantal: 1, prijs_per_eenheid: 20 }, { soort: 'kost', omschrijving: '↳ Discount (Value)', aantal: 1, prijs_per_eenheid: -4 },
    { soort: 'artikel', omschrijving: 'Rol F12 B', aantal: 2, prijs_per_eenheid: 10 }, { soort: 'kost', omschrijving: 'Verzendkosten', aantal: 1, prijs_per_eenheid: 4.95 }] });
  const a = r3.voorstel.regels.find(x => x.artikel_id === a1);
  assert.deepEqual([a.prijs_per_eenheid, a.korting_regel, r3.voorstel.regels.length], [16, -4, 3]);
  assert.equal(r3.voorstel.korting.op_artikels, 1); assert.equal(r3.voorstel.korting.op_totaal, null); assert.equal(r3.voorstel.klopt, true);
});

test('F13. dubbele regels mét ontvangen voorraad weghalen bij overnemen: regel weg, voorraad blijft zoals geteld', async () => {
  const db = getDb();
  const lev = ok(await vraag('POST', '/leveranciers', { naam: 'Winkel F13' }), 201).id;
  const a1 = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Lampje F13', wordt_gekocht: true }), 201).id;
  const a2 = ok(await vraag('POST', '/voorraad/artikelen', { type: 'artikel', naam: 'Lampje F13 (inclusief korting)', wordt_gekocht: true }), 201).id;
  const ak = ok(await vraag('POST', '/inkoop/aankopen', { leverancier_id: lev, extern_factuurnummer: 'F13-1', datum: '2026-08-18', regels: [
    { soort: 'artikel', artikel_id: a1, aantal: 1, prijs_per_eenheid: 1.88 }, { soort: 'artikel', artikel_id: a2, aantal: 1, prijs_per_eenheid: 1.88 }] }), 201);
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/bestellen`, {}));
  const regels = ok(await vraag('GET', `/inkoop/aankopen/${ak.id}`)).regels;
  ok(await vraag('POST', `/inkoop/aankopen/${ak.id}/ontvangen`, { lijnen: regels.map(x => ({ regel_id: x.id, aantal: 1 })) }));
  const voor = db.prepare('SELECT COALESCE(SUM(aantal_resterend), 0) n FROM voorraad_partijen WHERE artikel_id = ?').get(a2).n;
  const r = await lees({ documentsoort: 'factuur', leverancier: { naam: 'Winkel F13' }, factuurnummer: 'F13-1', datum: '2026-08-18', totaal_incl_btw: 1.88,
    regels: [{ soort: 'kost', omschrijving: 'Lampje F13', aantal: 1, prijs_per_eenheid: 1.88 }] });
  assert.equal(r.voorstel.vergelijking.herkend, 1);
  assert.equal(r.voorstel.vergelijking.ontbrekend[0].ontvangen, 1);
  const uit = ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { aankoop_id: ak.id, overnemen: true, zonder_voorraad: true, verwijder_ontbrekend: true })), 201);
  assert.equal(uit.verwijderd, 1); assert.deepEqual(uit.behouden, ['Lampje F13 (inclusief korting)']);
  const na = ok(await vraag('GET', `/inkoop/aankopen/${ak.id}`));
  assert.equal(na.regels.length, 1); assert.equal(na.totaal, 1.88);
  assert.equal(db.prepare('SELECT COALESCE(SUM(aantal_resterend), 0) n FROM voorraad_partijen WHERE artikel_id = ?').get(a2).n, voor, 'voorraad onveranderd');
  // opnieuw inlezen → klopt
  const r2 = await lees({ documentsoort: 'factuur', leverancier: { naam: 'Winkel F13' }, factuurnummer: 'F13-1', datum: '2026-08-18', totaal_incl_btw: 1.88,
    regels: [{ soort: 'kost', omschrijving: 'Lampje F13', aantal: 1, prijs_per_eenheid: 1.88 }] });
  assert.equal(r2.voorstel.vergelijking.klopt, true, JSON.stringify(r2.voorstel.vergelijking.verschillen));
});

test('F14. creditnota en retourregel → negatieve kostregels, niet in één klik; categorie van Gemini blijft bij de juiste regel na een artikelkorting', async () => {
  const db = getDb();
  // retour (negatief aantal) + tegoedbon: netto 0
  let r = await lees({ documentsoort: 'factuur', leverancier: { naam: 'Bouwmarkt F14' }, factuurnummer: 'CB-1', datum: '2026-10-27', totaal_incl_btw: 0, regels: [
    { soort: 'artikel', omschrijving: 'Opbergrek met werkbank', aantal: -1, prijs_per_eenheid: 58.31 }, { soort: 'kost', omschrijving: 'Geldterugbon', aantal: 1, prijs_per_eenheid: 58.31 }] });
  assert.deepEqual(r.voorstel.regels.map(x => [x.soort, x.aantal, x.prijs_per_eenheid]), [['kost', 1, -58.31], ['kost', 1, 58.31]]);
  assert.match(r.voorstel.regels[0].omschrijving, /\(retour\)/); assert.equal(r.voorstel.klopt, true);
  // creditnota: alles negatief, totaal negatief, niet in één klik
  r = await lees({ documentsoort: 'creditnota', leverancier: { naam: 'Bouwmarkt F14' }, factuurnummer: 'CN-1', datum: '2026-10-28', totaal_incl_btw: 12.1, regels: [
    { soort: 'artikel', omschrijving: 'Schroeven', aantal: 1, prijs_per_eenheid: 12.1 }] });
  assert.equal(r.voorstel.creditnota, true); assert.equal(r.voorstel.totaal_factuur, -12.1);
  assert.deepEqual(r.voorstel.regels.map(x => [x.soort, x.prijs_per_eenheid]), [['kost', -12.1]]);
  const { inboekbaar } = await import('../routes/inlezen.js');
  assert.equal(inboekbaar(r.voorstel), false);
  // bewaren kan (negatieve kostregel)
  ok(await vraag('POST', `/inkoop/inlezen/${r.token}/bevestig`, alsBody(r.voorstel, { zonder_voorraad: true })), 201);
  // artikelkorting tussen regels: de Gemini-categorie van de regel erna verschuift niet
  r = await lees({ documentsoort: 'factuur', leverancier: { naam: 'Bouwmarkt F14' }, factuurnummer: 'CB-2', datum: '2026-10-29', totaal_incl_btw: 15, regels: [
    { soort: 'kost', omschrijving: 'Item een', aantal: 1, prijs_per_eenheid: 10, categorie: 'Gereedschap & werkmateriaal' },
    { soort: 'kost', omschrijving: 'Discount (Value)', aantal: 1, prijs_per_eenheid: -2 },
    { soort: 'kost', omschrijving: 'Item twee', aantal: 1, prijs_per_eenheid: 7, categorie: 'Bureau & IT' }] });
  const cat = n => db.prepare('SELECT id FROM aankoop_categorieen WHERE naam = ?').get(n).id;
  assert.deepEqual(r.voorstel.regels.map(x => [x.omschrijving, x.prijs_per_eenheid, x.categorie_id]), [['Item een', 8, cat('Gereedschap & werkmateriaal')], ['Item twee', 7, cat('Bureau & IT')]]);
});

test('F15. zelfde factuurnummer en totaal onder twee leveranciersnamen → dubbel in de wachtrij', async () => {
  getDb().prepare(`UPDATE inlees_wachtrij SET status = 'afgehandeld'`).run();
  vervangLezer(async ({ bestandsnaam }) => ({ documentsoort: 'factuur', leverancier: { naam: bestandsnaam.startsWith('a') ? 'Betaalplatform X' : 'Verkoper Y Inc.' }, factuurnummer: '2816-0244', datum: '2026-11-12', totaal_incl_btw: 29.04,
    regels: [{ soort: 'kost', omschrijving: 'MakerLab', aantal: 1, prijs_per_eenheid: 29.04 }] }));
  const fd = new FormData();
  for (const x of ['a.pdf', 'b.pdf']) fd.append('bestanden', new Blob([`%PDF-1.4 ${x}`], { type: 'application/pdf' }), x);
  await fetch(`${basis}/inkoop/inlezen/wachtrij`, { method: 'POST', body: fd }); await wachtrijKlaar();
  const lijst = ok(await vraag('GET', '/inkoop/inlezen/wachtrij')).lijst.sort((x, y) => x.id - y.id);
  assert.deepEqual(lijst.map(j => j.uitkomst), ['nieuw', 'dubbel_wachtrij']);
});

test('F16. dagelijkse Gemini-limiet: wachten tot de reset (± 9 u), telt niet als poging, niet "niet gelukt"', async () => {
  const { vertaalFout } = await import('../integraties/gemini.js');
  const dag = vertaalFout(429, '{"error":{"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]},{"retryDelay":"43s"}]}}');
  assert.equal(dag.limiet, 'dag'); assert.match(dag.message, /dagelijkse gratis limiet/);
  assert.equal(vertaalFout(429, '"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier","retryDelay":"34s"').wachtSeconden, 34);
  const db = getDb();
  db.prepare(`UPDATE inlees_wachtrij SET status = 'afgehandeld'`).run();
  vervangLezer(async () => { throw dag; });
  const fd = new FormData(); fd.append('bestanden', new Blob(['%PDF-1.4 dag'], { type: 'application/pdf' }), 'dag.pdf');
  await fetch(`${basis}/inkoop/inlezen/wachtrij`, { method: 'POST', body: fd }); await wachtrijKlaar();
  const j = db.prepare(`SELECT * FROM inlees_wachtrij WHERE bestandsnaam = 'dag.pdf'`).get();
  const { volgendeDagReset } = await import('../routes/inlezen.js');
  assert.equal(j.status, 'wacht'); assert.equal(j.pogingen, 0); assert.equal(j.volgende_poging, volgendeDagReset());
});

test('F17. al betaald: saldo € 0 gelezen → totaal = factuurbedrag; betaalregel weg; "Bancontact payments" (kost) blijft', async () => {
  const g = { documentsoort: 'factuur', leverancier: { naam: 'Ondernemingsloket F17' }, factuurnummer: 'FA-17', datum: '2026-08-13', totaal_incl_btw: 0, btw_vermeld: false, regels: [
    { soort: 'kost', omschrijving: 'Inschrijving KBO natuurlijke persoon', aantal: 1, prijs_per_eenheid: 111.5, btw_pct: 0 },
    { soort: 'kost', omschrijving: 'BTW - Inschrijving (gratis)', aantal: 1, prijs_per_eenheid: 0, btw_pct: 0 }] };
  let r = await lees(g);
  assert.equal(r.voorstel.totaal_factuur, 111.5); assert.equal(r.voorstel.klopt, true); assert.deepEqual(r.voorstel.al_betaald, { totaal: 111.5, betaald: 111.5 });
  // met de betaling als regel
  r = await lees({ ...g, factuurnummer: 'FA-17b', regels: [...g.regels, { soort: 'kost', omschrijving: 'Bancontact', aantal: 1, prijs_per_eenheid: -111.5 }] });
  assert.equal(r.voorstel.regels.length, 2); assert.equal(r.voorstel.totaal_factuur, 111.5); assert.equal(r.voorstel.klopt, true);
  // transactiekost "Bancontact payments" (positief) is een kost en blijft
  r = await lees({ documentsoort: 'factuur', leverancier: { naam: 'Betaaldienst F17' }, factuurnummer: 'M-17', datum: '2026-09-30', totaal_incl_btw: 0.78,
    regels: [{ soort: 'kost', omschrijving: 'Bancontact payments', aantal: 2, prijs_per_eenheid: 0.39 }] });
  assert.equal(r.voorstel.regels.length, 1); assert.equal(r.voorstel.al_betaald, null); assert.equal(r.voorstel.klopt, true);
});
