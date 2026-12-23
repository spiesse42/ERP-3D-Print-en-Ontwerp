// 22-12: filamentcatalogus — voorstellen, hernoemen, samenvoegen (doorwerkend tot artikelen)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { voorstelKleur, voorstelMateriaal, kleurNaam } from '../domein/filamentcatalogus.js';

let server, basis;
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); sluitDb(); });
const vraag = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
const db = () => getDb();
const ins = (sql, ...a) => Number(db().prepare(sql).run(...a).lastInsertRowid);
const merk = n => db().prepare('SELECT id FROM filament_merken WHERE naam = ? COLLATE NOCASE').get(n)?.id ?? ins('INSERT INTO filament_merken (naam) VALUES (?)', n);
const mat = n => db().prepare('SELECT id FROM filament_materialen WHERE naam = ? COLLATE NOCASE').get(n)?.id ?? ins('INSERT INTO filament_materialen (naam) VALUES (?)', n);
const kleur = (n, hex = '#888888') => db().prepare('SELECT id FROM filament_kleuren WHERE naam = ? COLLATE NOCASE').get(n)?.id ?? ins('INSERT INTO filament_kleuren (naam, hex) VALUES (?, ?)', n, hex);
const groep = (m, ma) => ins('INSERT INTO filament_types (merk_id, materiaal_id, verkoopprijs_per_kg) VALUES (?,?,25)', merk(m), mat(ma));
const artikel = (t, k, rollen = 1, prijs = 10) => {
  const id = ins(`INSERT INTO artikelen (type, wordt_gekocht, filament_type_id, kleur_id, eenheid) VALUES ('filament', 1, ?, ?, 'rollen')`, t, kleur(k));
  if (rollen) ins('INSERT INTO voorraad_partijen (artikel_id, ontvangen_op, aantal_ontvangen, aantal_resterend, prijs_per_eenheid) VALUES (?, date(), ?, ?, ?)', id, rollen, rollen, prijs);
  return id;
};
const rollen = id => db().prepare('SELECT COALESCE(SUM(aantal_resterend),0) n FROM voorraad_partijen WHERE artikel_id = ?').get(id).n;

test('C1. voorstellen', () => {
  assert.deepEqual(voorstelKleur('Black'), { basis: 'Zwart', officieel: 'Black' });
  assert.deepEqual(voorstelKleur('Zwart'), { basis: 'Zwart', officieel: null });
  assert.deepEqual(voorstelKleur('Pink (roze)'), { basis: 'Roze', officieel: 'Pink' });
  assert.deepEqual(voorstelKleur('Donkergroen (Dark Green)'), { basis: 'Donkergroen', officieel: 'Dark Green' });
  assert.deepEqual(voorstelKleur('Sky Blue'), { basis: 'Lichtblauw', officieel: 'Sky Blue' });
  assert.equal(voorstelKleur(')'), null);
  assert.deepEqual(voorstelMateriaal('PLA Matte HS'), { basis: 'PLA', soort: 'Matte HS' });
  assert.deepEqual(voorstelMateriaal('ASA-FR'), { basis: 'ASA', soort: 'FR' });
  assert.deepEqual(voorstelMateriaal('PLA+'), { basis: 'PLA+', soort: null });
  assert.equal(kleurNaam('Zwart', 'zwart'), 'Zwart');
});

test('C2. kleur samenvoegen: artikel met dezelfde prijsgroep wordt samengevoegd (voorraad + gebruik mee)', async () => {
  const t = groep('eSUN', 'PLA Basic');
  const wit = artikel(t, 'Wit', 11), white = artikel(t, 'White', 3);
  const dr = ins(`INSERT INTO dossiers (nummer, soort, titel) VALUES ('D-T-1', 'eigen', 'x')`);
  const regel = ins(`INSERT INTO dossier_regels (dossier_id, volgorde, type, omschrijving, aantal) VALUES (?, 0, 'printen', 'x', 1)`, dr);
  ins('INSERT INTO dossier_regel_materialen (regel_id, volgorde, artikel_id, gram) VALUES (?, 0, ?, 50)', regel, white);
  const c = (await vraag('GET', '/filament/catalogus')).data;
  assert.ok(c.dubbels.some(g => g.some(a => a.id === wit) && g.some(a => a.id === white)), 'Wit/White als dubbel gemeld');
  const proef = await vraag('POST', `/filament/kleuren/${kleur('White')}/samenvoegen`, { naar: kleur('Wit'), proef: true });
  assert.equal(proef.data.samengevoegd.length, 1);
  assert.ok(db().prepare('SELECT id FROM artikelen WHERE id = ?').get(white), 'proef verandert niets');
  const r = await vraag('POST', `/filament/kleuren/${kleur('White')}/samenvoegen`, { naar: kleur('Wit') });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(rollen(wit), 14);
  assert.equal(db().prepare('SELECT artikel_id FROM dossier_regel_materialen WHERE regel_id = ?').get(regel).artikel_id, wit);
  assert.equal(db().prepare(`SELECT COUNT(*) n FROM filament_kleuren WHERE naam = 'White'`).get().n, 0);
});

test('C3. prijsgroep samenvoegen (eSUN PLA → eSUN PLA Basic) en merk hernoemen/samenvoegen', async () => {
  const oud = groep('eSUN', 'PLA');
  const zw = artikel(oud, 'Zwart', 0);
  const nieuw = db().prepare(`SELECT t.id FROM filament_types t JOIN filament_materialen m ON m.id = t.materiaal_id WHERE m.naam = 'PLA Basic'`).get().id;
  const zwB = artikel(nieuw, 'Zwart', 3);
  ins(`UPDATE artikelen SET printprofiel = ? WHERE id = ?`, JSON.stringify({ platen: [{ materialen: [{ artikel_id: zw, gram: 5 }, { filament_type_id: oud, gram: 2 }] }] }), zwB);
  const r = await vraag('POST', `/filament/prijsgroepen/${oud}/samenvoegen`, { naar: nieuw });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(db().prepare('SELECT COUNT(*) n FROM filament_types WHERE id = ?').get(oud).n, 0);
  const pp = JSON.parse(db().prepare('SELECT printprofiel FROM artikelen WHERE id = ?').get(zwB).printprofiel);
  assert.equal(pp.platen[0].materialen[0].artikel_id, zwB);
  assert.equal(pp.platen[0].materialen[1].filament_type_id, nieuw);
  // merk hernoemen; botsing → melding
  const ac = merk('AnyCubic'); merk('Anycubik');
  assert.equal((await vraag('PUT', `/filament/merken/${ac}`, { naam: 'Anycubic' })).status, 200);
  assert.equal((await vraag('PUT', `/filament/merken/${merk('Anycubik')}`, { naam: 'anycubic' })).status, 400);
  const s = await vraag('POST', `/filament/merken/${merk('Anycubik')}/samenvoegen`, { naar: ac });
  assert.equal(s.status, 200);
});

test('C4. materiaal en kleur bewerken, voorstellen toepassen, ongebruikt wissen', async () => {
  const m = mat('Polilyte PLA');
  assert.equal((await vraag('PUT', `/filament/materialen/${m}`, { basis: 'PLA', soort: 'PolyLite' })).status, 200);
  assert.equal(db().prepare('SELECT naam FROM filament_materialen WHERE id = ?').get(m).naam, 'PLA PolyLite');
  const k = kleur('Pink'); kleur('Pink (roze)');
  const t = groep('Polymaker', 'PETG'); artikel(t, 'Pink (roze)', 1);
  const v = await vraag('POST', '/filament/catalogus/voorstellen', { lijst: 'kleuren' });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.ok(v.data.samengevoegd.some(x => x.startsWith('Pink (roze) → Roze (Pink)')) || v.data.samengevoegd.some(x => x.startsWith('Pink → Roze (Pink)')));
  assert.equal(db().prepare(`SELECT COUNT(*) n FROM filament_kleuren WHERE naam LIKE 'Pink%'`).get().n, 0);
  assert.equal((await vraag('PUT', `/filament/kleuren/${kleur('Roze (Pink)')}`, { basis: 'Roze', officieel: 'Pink', hex: '#ff8fb1' })).status, 200);
  const los = kleur(')');
  assert.equal((await vraag('DELETE', `/filament/kleuren/${los}`)).status, 200);
  assert.equal((await vraag('DELETE', `/filament/kleuren/${kleur('Roze (Pink)')}`)).status, 400, 'gebruikt → niet wissen');
  assert.ok(k);
});

test('C5. voorstellen toepassen geeft grijze kleuren een standaardkleurcode', async () => {
  const k = kleur('Fire Engine Red');
  await vraag('POST', '/filament/catalogus/voorstellen', { lijst: 'kleuren' });
  const r = db().prepare('SELECT naam, hex FROM filament_kleuren WHERE id = ?').get(k);
  assert.equal(r.naam, 'Rood (Fire Engine Red)');
  assert.equal(r.hex, '#d32f2f');
});

test('C6. geen dubbel bevestigen en rol open aanvinken', async () => {
  const t = groep('CaiLab', 'PLA+');
  const a = artikel(t, 'Rood'), b = artikel(t, 'Robijnrood');
  const voor = (await vraag('GET', '/filament/catalogus')).data;
  assert.ok(voor.dubbels.some(g => g.some(x => x.id === a) && g.some(x => x.id === b)));
  assert.equal((await vraag('POST', '/filament/catalogus/geen-dubbel', { ids: [a, b] })).status, 200);
  const na = (await vraag('GET', '/filament/catalogus')).data;
  assert.ok(!na.dubbels.some(g => g.some(x => x.id === a) && g.some(x => x.id === b)), 'niet meer gemeld');
  db().prepare('UPDATE voorraad_partijen SET aantal_resterend = 5, aantal_ontvangen = 5 WHERE artikel_id = ?').run(a);
  const o = await vraag('PUT', `/voorraad/artikelen/${a}/rol-open`, { aantal: '2' });
  assert.equal(o.status, 200, JSON.stringify(o.data));
  assert.equal(o.data.rollen_open, 2);
  assert.ok(o.data.rol_open_op);
  const l = (await vraag('GET', '/voorraad/artikelen')).data.find(x => x.id === a);
  assert.equal(l.rollen_open, 2);
  assert.equal(l.kleur_basis, 'Rood');
  assert.equal((await vraag('PUT', `/voorraad/artikelen/${a}/rol-open`, { aantal: 6 })).status, 400, 'meer open dan in voorraad');
  assert.equal((await vraag('PUT', `/voorraad/artikelen/${a}/rol-open`, { aantal: '1,5' })).status, 400);
  const nul = (await vraag('PUT', `/voorraad/artikelen/${a}/rol-open`, { aantal: '' })).data;
  assert.equal(nul.rollen_open, 0); assert.equal(nul.rol_open_op, null);
});

test('C7. nieuw artikel: telling (4) en rollen open (1) samen verwerken', async () => {
  const t = groep('CaiLab', 'PETG');
  const a = artikel(t, 'Zwart', 0);
  const r = await vraag('POST', '/voorraad/telling', { regels: [{ artikel_id: a, geteld: 4, rollen_open: '1' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.open, 1);
  assert.equal(rollen(a), 4);
  assert.equal(db().prepare('SELECT rollen_open FROM artikelen WHERE id = ?').get(a).rollen_open, 1);
  // enkel rollen open (zonder telling)
  const r2 = await vraag('POST', '/voorraad/telling', { regels: [{ artikel_id: a, geteld: '', rollen_open: 2 }] });
  assert.equal(r2.data.open, 1);
  // te veel open → fout, niets gewijzigd
  const r3 = await vraag('POST', '/voorraad/telling', { regels: [{ artikel_id: a, geteld: 1, rollen_open: 3 }] });
  assert.equal(r3.status, 400);
  assert.equal(rollen(a), 4);
});

test('C8. rolgewicht per artikel: 1 kg en 200 g van dezelfde kleur, naam, kostprijs, factuur "200g"', async () => {
  const t = groep('CaiLab', 'PLA Silk');
  const k = kleur('Koper (Brown copper)', '#b87333');
  const groot = await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: t, kleur_id: k });
  const klein = await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: t, kleur_id: k, rol_g: '200' });
  assert.equal(klein.status, 201, JSON.stringify(klein.data));
  assert.equal((await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: t, kleur_id: k, rol_g: '200' })).status, 400, 'dubbel 200 g');
  // 1000 = het rolgewicht van de prijsgroep → zelfde als leeg → dubbel
  assert.equal((await vraag('POST', '/voorraad/artikelen', { type: 'filament', filament_type_id: t, kleur_id: k, rol_g: 1000 })).status, 400);
  ins('INSERT INTO voorraad_partijen (artikel_id, ontvangen_op, aantal_ontvangen, aantal_resterend, prijs_per_eenheid) VALUES (?, date(), 1, 1, 2.8)', klein.data.id);
  const a = (await vraag('GET', `/voorraad/artikelen/${klein.data.id}`)).data;
  assert.match(a.weergave, /\(200 g\)$/);
  assert.equal(a.kost_per_kg, 14);
  const { koppel } = await import('../domein/factuurherkenning.js');
  const v = koppel(db(), { leverancier: { naam: 'CaiLab' }, regels: [
    { soort: 'filament', omschrijving: 'CaiLab Silk PLA 200g Brown copper', merk: 'CaiLab', materiaal: 'PLA Silk', kleur: 'Koper (Brown copper)', aantal: 1, prijs_per_eenheid: 2.8 },
    { soort: 'filament', omschrijving: 'CaiLab Silk PLA 1kg Brown copper', merk: 'CaiLab', materiaal: 'PLA Silk', kleur: 'Koper (Brown copper)', aantal: 1, prijs_per_eenheid: 14 }] });
  assert.equal(v.regels[0].artikel_id, klein.data.id);
  assert.equal(v.regels[1].artikel_id, groot.data.id);
  // rolgewicht achteraf aanpassen (de fout van een 200 g-rol als 1 kg ingeboekt)
  const put = await vraag('PUT', `/voorraad/artikelen/${groot.data.id}`, { type: 'filament', filament_type_id: t, kleur_id: k, rol_g: '250' });
  assert.equal(put.status, 200, JSON.stringify(put.data));
});

test('C9. verdachte prijs per kg (200 g-rol als 1 kg): melden, rolgewicht zetten, of bevestigen', async () => {
  const t = groep('Sunlu', 'PLA+');
  const a = artikel(t, 'Olijfgroen', 2, 2.62);
  const b = artikel(t, 'Geel', 1, 3);
  let n = (await vraag('GET', '/filament/catalogus')).data.nazicht.verdachte_prijs;
  assert.ok(n.some(x => x.id === a && x.te_laag));
  assert.equal((await vraag('PUT', `/voorraad/artikelen/${a}/rolgewicht`, { rol_g: 200 })).status, 200);
  const pid = db().prepare('SELECT id FROM voorraad_partijen WHERE artikel_id = ?').get(b).id;
  assert.equal((await vraag('POST', '/filament/catalogus/prijs-ok', { partijen: [pid] })).status, 200);
  n = (await vraag('GET', '/filament/catalogus')).data.nazicht.verdachte_prijs;
  assert.ok(!n.some(x => x.id === a || x.id === b), JSON.stringify(n));
});
