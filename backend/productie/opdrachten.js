// ═══════════════════════════════════════════════════════════════════════
// PRINTOPDRACHTEN + RUNS KOPPELEN (stap 6b)
// ═══════════════════════════════════════════════════════════════════════
// Domeinmodel → "Printopdrachten" (bevestigd 23-09):
// - wachtrij per printer (volgorde); een opdracht kan bij een dossierregel
//   horen, of los bestaan (eigen product, intern)
// - de printerwachter legt runs vast; KOPPELEN GEBEURT ALTIJD DOOR JOU.
//   Voorstel = de eerste geplande opdracht van die printer. Kies je een
//   opdracht uit de wachtrij van een andere printer, dan verhuist die.
// - een opdracht kan meerdere runs hebben (mislukte poging + herprint)
// - status afgeleid: gepland / bezig / te_bevestigen / voltooid / mislukt /
//   geannuleerd
// - werkbon: enkel GESLAAGDE runs (optie A, 25-09); mislukte = kost voor jou
import { filamentNodig } from '../domein/filamentnodig.js';
import { DomeinFout, getTarieven } from '../domein/hulp.js';
import { logGebeurtenis } from '../domein/historiek.js';
import { boekIn } from '../domein/voorraad.js';
import { productiekost, schatOpdracht, runKost, telOpbouw, aandeelInPlaat, vergelijkOpdracht } from './kost.js';

export const OPDRACHT_STATUS = {
  gepland: 'Gepland', bezig: 'Bezig', te_bevestigen: 'Te bevestigen', voltooid: 'Voltooid', mislukt: 'Mislukt', geannuleerd: 'Geannuleerd',
};
export const INTERN = { kalibratie: 'Kalibratie', test: 'Test', overig: 'Overig (intern)' };

const duurU = r => ((r.geeindigd_op ? Date.parse(r.geeindigd_op) : Date.now()) - Date.parse(r.gestart_op)) / 3600e3;

export function statusVan(o, runs) {
  if (o.geannuleerd_op) return 'geannuleerd';
  if (o.voltooid_op) return 'voltooid';
  if (!runs.length) return 'gepland';
  if (runs.some(r => r.uitkomst === 'bezig')) return 'bezig';
  const laatste = [...runs].sort((a, b) => a.gestart_op.localeCompare(b.gestart_op)).at(-1);
  return laatste.uitkomst === 'klaar' ? 'te_bevestigen' : 'mislukt';
}

// eindproduct: het artikel (zelf geprint) waar de goede stuks naartoe gaan —
// enkel bij een printregel van een dossier "Eigen product" (stap 6c)
const SELECT = `SELECT o.*, p.naam AS printer, r.dossier_id, r.omschrijving AS regel_omschrijving, d.nummer AS dossier_nummer, d.titel AS dossier_titel,
    d.soort AS dossier_soort, d.gestart_op AS dossier_gestart_op, r.slicer_bijlage_id, r.slicer_plaat, COALESCE(r.filament_klant, 0) AS filament_klant,
    (SELECT b.bestandsnaam FROM bijlagen b WHERE b.id = r.slicer_bijlage_id) AS slicer_bestandsnaam, CASE WHEN d.soort = 'eigen' THEN ea.id END AS eindproduct_id, CASE WHEN d.soort = 'eigen' THEN ea.naam END AS eindproduct,
    (SELECT v.id FROM verkoop_regels vr JOIN verkopen v ON v.id = vr.verkoop_id WHERE vr.printopdracht_id = o.id AND v.geannuleerd_op IS NULL) AS verkocht_verkoop_id,
    (SELECT v.nummer FROM verkoop_regels vr JOIN verkopen v ON v.id = vr.verkoop_id WHERE vr.printopdracht_id = o.id AND v.geannuleerd_op IS NULL) AS verkocht_nummer
  FROM printopdrachten o JOIN printers p ON p.id = o.printer_id
  LEFT JOIN dossier_regels r ON r.id = o.dossier_regel_id LEFT JOIN dossiers d ON d.id = r.dossier_id
  LEFT JOIN artikelen ea ON ea.id = r.artikel_id AND r.type = 'printen'`;

// Filament met leesbare naam, uit de regel van een dossier OF (26-09) uit de
// losse printopdracht zelf (printopdracht_materialen).
const MATERIAAL_SQL = (tabel, sleutel) => `SELECT m.gram, COALESCE(a.id, NULL) AS artikel_id, m.filament_type_id,
      COALESCE(fm.naam || ' ' || fmat.naam || ' · ' || k.naam, gm.naam || ' ' || gmat.naam) AS naam,
      (SELECT COALESCE(SUM(aantal_resterend), 0) FROM voorraad_partijen vp WHERE vp.artikel_id = a.id) AS voorraad
    FROM ${tabel} m
    LEFT JOIN artikelen a ON a.id = m.artikel_id
    LEFT JOIN filament_types ft ON ft.id = a.filament_type_id LEFT JOIN filament_merken fm ON fm.id = ft.merk_id
    LEFT JOIN filament_materialen fmat ON fmat.id = ft.materiaal_id LEFT JOIN filament_kleuren k ON k.id = a.kleur_id
    LEFT JOIN filament_types g ON g.id = m.filament_type_id LEFT JOIN filament_merken gm ON gm.id = g.merk_id
    LEFT JOIN filament_materialen gmat ON gmat.id = g.materiaal_id
    WHERE m.${sleutel} = ? ORDER BY m.volgorde, m.id`;

function metRuns(db, lijst) {
  const runsVan = db.prepare('SELECT * FROM printruns WHERE printopdracht_id = ? ORDER BY gestart_op');
  // 23-10: samen op één plaat → de runs van de trekker gelden voor elk lid
  const ledenVan = db.prepare(`SELECT o.id, o.naam, o.aantal, o.aantal_goed, o.voltooid_op, o.geannuleerd_op, r.dossier_id FROM printopdrachten o
    LEFT JOIN dossier_regels r ON r.id = o.dossier_regel_id WHERE o.plaat_groep = ? ORDER BY o.id`);
  const mat = db.prepare(MATERIAAL_SQL('dossier_regel_materialen', 'regel_id'));
  const matLos = db.prepare(MATERIAAL_SQL('printopdracht_materialen', 'printopdracht_id'));
  const t = getTarieven(db);
  const nodig = lijst.some(o => !o.voltooid_op && !o.geannuleerd_op) ? filamentNodig(db) : new Map();   // 24-12
  return lijst.map(o => {
    const runs = runsVan.all(o.plaat_groep ?? o.id);
    const uit = { ...o, status: statusVan(o, runs), runs: runs.map(r => ({ id: r.id, uitkomst: r.uitkomst, gestart_op: r.gestart_op, geeindigd_op: r.geeindigd_op, kwh: r.kwh, printer_id: r.printer_id, gewicht_g: r.gewicht_g ?? null, kost: runKost(db, r, t) })),
      materialen: o.dossier_regel_id ? mat.all(o.dossier_regel_id) : matLos.all(o.id) };
    // 24-12: filament dat niet volstaat voor alle open opdrachten samen
    uit.filament_tekort = o.voltooid_op || o.geannuleerd_op || o.filament_klant ? [] : uit.materialen
      .map(m => nodig.get(m.artikel_id)).filter(x => x && x.tekort_g > 0)
      .map(x => ({ artikel_id: x.artikel_id, naam: x.naam, tekort_g: x.tekort_g, nodig_g: x.nodig_g, beschikbaar_g: x.beschikbaar_g, besteld_rollen: x.besteld_rollen }));
    uit.kost_schatting = schatOpdracht(db, uit);   // 08-10: geschatte productiekost
    // 05-12: gepland (gcode/regel) ↔ gemeten (geslaagde runs)
    uit.vergelijking = uit.dossier_regel_id || uit.materialen.length ? vergelijkOpdracht(db, uit, uit.kost_schatting) : null;
    if (o.plaat_groep) {
      const leden = ledenVan.all(o.plaat_groep);
      if (leden.length > 1) uit.plaat = { groep: o.plaat_groep, trekker: o.plaat_groep === o.id, aandeel: Math.round(aandeelInPlaat(db, o) * 1000) / 1000,
        leden: leden.map(l => ({ id: l.id, naam: l.naam, aantal: l.aantal, aantal_goed: l.aantal_goed, voltooid: !!l.voltooid_op, geannuleerd: !!l.geannuleerd_op, dossier_id: l.dossier_id })) };
    }
    return uit;
  });
}

export function leesOpdrachten(db, { printer_id = null, dossier_id = null, open = false, id = null } = {}) {
  const waar = [], par = [];
  if (id) { waar.push('o.id = ?'); par.push(id); }
  if (printer_id) { waar.push('o.printer_id = ?'); par.push(printer_id); }
  if (dossier_id) { waar.push('r.dossier_id = ?'); par.push(dossier_id); }
  if (open) waar.push('o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL');
  const rijen = db.prepare(`${SELECT} ${waar.length ? `WHERE ${waar.join(' AND ')}` : ''} ORDER BY o.printer_id, o.volgorde, o.id`).all(...par);
  return metRuns(db, rijen);
}
export function leesOpdracht(db, id) { return leesOpdrachten(db, { id })[0] || null; }

const getal = (v, wat, { min = 0, strikt = false } = {}) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || (strikt && n <= min)) throw new DomeinFout(`${wat} moet een getal ${strikt ? 'groter dan' : 'vanaf'} ${min} zijn`);
  return n;
};
function volgendeVolgorde(db, printerId) {
  return (db.prepare('SELECT MAX(volgorde) m FROM printopdrachten WHERE printer_id = ?').get(printerId).m ?? 0) + 1;
}

// ── filament van een LOSSE printopdracht (26-09, optie A) ────────────────
// Zelfde vorm als bij een printregel: per kleur een filament (artikel) OF
// een prijsgroep, met het gewicht in gram voor de hele opdracht. Lege
// regels (niets gekozen, geen gewicht) vallen weg.
export function leesMaterialen(db, lijst) {
  if (lijst === undefined) return undefined;
  if (!Array.isArray(lijst)) throw new DomeinFout('Filament moet een lijst zijn');
  const idVan = v => (v === null || v === undefined || v === '' ? null : Number(v));
  return lijst.filter(m => m && (idVan(m.artikel_id) || idVan(m.filament_type_id))).map((m, i) => {
    const wat = lijst.length > 1 ? `Filament ${i + 1}` : 'Filament';
    const a = idVan(m.artikel_id), f = idVan(m.filament_type_id);
    if ((a && f) || (a !== null && !Number.isInteger(a)) || (f !== null && !Number.isInteger(f))) throw new DomeinFout(`${wat}: kies een filament of een prijsgroep`);
    if (a && !db.prepare(`SELECT 1 FROM artikelen WHERE id = ? AND type = 'filament'`).get(a)) throw new DomeinFout(`${wat}: onbekend filament`);
    if (f && !db.prepare('SELECT 1 FROM filament_types WHERE id = ?').get(f)) throw new DomeinFout(`${wat}: onbekende prijsgroep`);
    const gram = m.gram === null || m.gram === undefined || m.gram === '' ? 0 : getal(m.gram, `${wat}: gewicht (gram)`);
    return { artikel_id: a, filament_type_id: f, gram };
  });
}
function bewaarMaterialen(db, opdrachtId, materialen) {
  db.prepare('DELETE FROM printopdracht_materialen WHERE printopdracht_id = ?').run(opdrachtId);
  const ins = db.prepare('INSERT INTO printopdracht_materialen (printopdracht_id, volgorde, artikel_id, filament_type_id, gram) VALUES (?,?,?,?,?)');
  materialen.forEach((m, k) => ins.run(opdrachtId, k, m.artikel_id, m.filament_type_id, m.gram));
}
const OP_DE_REGEL = 'Het filament van deze printopdracht staat op de regel van het dossier. Pas het daar aan.';

// Filament van een losse opdracht wijzigen, ook NA het bevestigen: de
// productiekost wordt dan meteen herberekend (en een eigen product in
// voorraad krijgt de nieuwe kost). Geeft de nieuwe kost terug (of null).
export function zetMaterialen(db, o, lijst) {
  if (o.dossier_regel_id) throw new DomeinFout(OP_DE_REGEL);
  if (o.status === 'geannuleerd') throw new DomeinFout('Deze printopdracht is geannuleerd');
  const mat = leesMaterialen(db, lijst ?? []);
  bewaarMaterialen(db, o.id, mat);
  return o.voltooid_op ? herbereken(db, leesOpdracht(db, o.id)) : null;
}

export function maakOpdracht(db, body) {
  const printer = db.prepare('SELECT id, naam FROM printers WHERE id = ? AND actief = 1').get(Number(body?.printer_id));
  if (!printer) throw new DomeinFout('Kies een (actieve) printer');
  let regel = null;
  if (body?.dossier_regel_id) {
    regel = db.prepare(`SELECT r.*, d.soort AS dossier_soort, d.nummer, d.afgerekend_op, d.geannuleerd_op FROM dossier_regels r JOIN dossiers d ON d.id = r.dossier_id WHERE r.id = ?`).get(Number(body.dossier_regel_id));
    if (!regel || regel.type !== 'printen') throw new DomeinFout('Enkel een printregel van een dossier krijgt een printopdracht');
    if (regel.geannuleerd_op) throw new DomeinFout('Het dossier is geannuleerd');
  }
  const soort = regel ? (regel.dossier_soort === 'klant' ? 'klant' : regel.dossier_soort) : (body?.soort || 'intern');
  if (!['klant', 'eigen', 'intern'].includes(soort)) throw new DomeinFout('Onbekend soort printopdracht');
  const naam = String(body?.naam ?? regel?.omschrijving ?? '').trim() || (regel ? `Printwerk ${regel.nummer}` : '');
  if (!naam) throw new DomeinFout('Geef de printopdracht een naam');
  const aantal = getal(body?.aantal ?? regel?.aantal ?? 1, 'Aantal stuks', { strikt: true });
  const materialen = leesMaterialen(db, body?.materialen);
  if (regel && materialen?.length) throw new DomeinFout(OP_DE_REGEL);
  const id = Number(db.prepare(`INSERT INTO printopdrachten (printer_id, dossier_regel_id, soort, naam, aantal, volgorde, notities) VALUES (?,?,?,?,?,?,?)`)
    .run(printer.id, regel?.id ?? null, soort, naam, aantal, volgendeVolgorde(db, printer.id), String(body?.notities || '').trim() || null).lastInsertRowid);
  if (!regel && materialen?.length) bewaarMaterialen(db, id, materialen);
  if (regel) logGebeurtenis(db, 'dossier', regel.dossier_id, 'status', `Printopdracht "${naam}" gepland op ${printer.naam}`);
  return id;
}

export function wijzigOpdracht(db, o, body) {
  if (o.status === 'voltooid' || o.status === 'geannuleerd') throw new DomeinFout('Deze printopdracht is afgesloten');
  const naam = String(body?.naam ?? o.naam).trim();
  if (!naam) throw new DomeinFout('Geef de printopdracht een naam');
  const aantal = getal(body?.aantal ?? o.aantal, 'Aantal stuks', { strikt: true });
  let printerId = o.printer_id;
  if (body?.printer_id && Number(body.printer_id) !== o.printer_id) {
    if (o.status === 'bezig') throw new DomeinFout('Een opdracht die bezig is, kan niet naar een andere printer');
    const p = db.prepare('SELECT id FROM printers WHERE id = ? AND actief = 1').get(Number(body.printer_id));
    if (!p) throw new DomeinFout('Onbekende printer');
    printerId = p.id;
  }
  const materialen = leesMaterialen(db, body?.materialen);
  if (o.dossier_regel_id && materialen?.length) throw new DomeinFout(OP_DE_REGEL);
  db.prepare('UPDATE printopdrachten SET naam = ?, aantal = ?, printer_id = ?, volgorde = CASE WHEN printer_id = ? THEN volgorde ELSE ? END, notities = ? WHERE id = ?')
    .run(naam, aantal, printerId, printerId, volgendeVolgorde(db, printerId), body?.notities !== undefined ? (String(body.notities).trim() || null) : o.notities, o.id);
  if (!o.dossier_regel_id && materialen !== undefined) bewaarMaterialen(db, o.id, materialen);
}

// Eén plaats omhoog of omlaag in de wachtrij van dezelfde printer.
export function verschuif(db, o, richting) {
  const open = leesOpdrachten(db, { printer_id: o.printer_id, open: true });
  const i = open.findIndex(x => x.id === o.id);
  const j = richting === 'op' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= open.length) return;
  const [a, b] = [open[i], open[j]];
  const upd = db.prepare('UPDATE printopdrachten SET volgorde = ? WHERE id = ?');
  upd.run(b.volgorde, a.id); upd.run(a.volgorde === b.volgorde ? a.volgorde + (richting === 'op' ? 1 : -1) : a.volgorde, b.id);
}

// 15-10: de opbouw van de gemeten kost (zie kostenopbouw), als JSON bewaard
const DETAIL = ['filament', 'energie', 'machine', 'bmcu', 'arbeid', 'kost', 'gram', 'kwh', 'uren', 'runs', 'mislukt', 'arbeid_min', 'filamenten'];
const detailJson = pk => JSON.stringify(Object.fromEntries(DETAIL.map(k => [k, pk[k]])));

export function bevestig(db, o, aantalGoed) {
  if (!['te_bevestigen', 'mislukt'].includes(o.status)) throw new DomeinFout(o.status === 'bezig' ? 'De print loopt nog.' : 'Er is nog geen geslaagde run om te bevestigen.');
  if (!o.runs.some(r => r.uitkomst === 'klaar')) throw new DomeinFout('Er is geen geslaagde run. Koppel eerst een herprint of annuleer de opdracht.');
  const n = getal(aantalGoed, 'Aantal goede stuks');
  // productiekost per goed stuk vastleggen (stap 6c): echte kost + arbeid apart
  const pk = productiekost(db, o, n);
  db.prepare(`UPDATE printopdrachten SET aantal_goed = ?, voltooid_op = datetime('now'), productiekost_stuk = ?, arbeid_stuk = ?, kost_onvolledig = ?, kost_ontbreekt = ?, kost_detail = ? WHERE id = ?`)
    .run(n, pk.per_stuk, pk.arbeid_stuk, pk.onvolledig ? 1 : 0, pk.ontbreekt.join('; ') || null, detailJson(pk), o.id);
  const nl = v => String(v).replace('.', ',');
  let extra = '';
  // eigen product → goede stuks in voorraad (reden productie), aan de productiekost
  if (o.eindproduct_id && n > 0) {
    boekIn(db, { artikelId: o.eindproduct_id, aantal: n, prijs: pk.per_stuk != null ? Math.round(pk.per_stuk * 10000) / 10000 : null, reden: 'productie',
      bronType: 'printopdracht', bronId: o.id, notitie: `Printopdracht "${o.naam}"${o.dossier_nummer ? ` (dossier ${o.dossier_nummer})` : ''}` });
    extra = `; ${nl(n)} × ${o.eindproduct} in voorraad`;
  }
  if (o.dossier_id) logGebeurtenis(db, 'dossier', o.dossier_id, 'status', `Printopdracht "${o.naam}" voltooid: ${nl(n)} goede stuks${extra}`);
}

// 08-12: afsluiten zonder (geslaagde) run, bv. als twee prints als één run
// geregistreerd werden. Productiekost zonder metingen → onvolledig (gemeld).
export function voltooiZonderRun(db, o, aantalGoed) {
  if (o.voltooid_op || o.geannuleerd_op) throw new DomeinFout('Deze printopdracht is al afgesloten.');
  if (o.status === 'bezig') throw new DomeinFout('De print loopt nog.');
  if (o.runs.some(r => r.uitkomst === 'klaar')) throw new DomeinFout('Er is een geslaagde run: bevestig de opdracht gewoon.');
  const n = getal(aantalGoed, 'Aantal goede stuks');
  const pk = productiekost(db, o, n);
  const ontbreekt = ['geen gemeten run (met de hand afgesloten)', ...pk.ontbreekt].join('; ');
  db.prepare(`UPDATE printopdrachten SET aantal_goed = ?, voltooid_op = datetime('now'), productiekost_stuk = ?, arbeid_stuk = ?, kost_onvolledig = 1, kost_ontbreekt = ?, kost_detail = ? WHERE id = ?`)
    .run(n, pk.per_stuk, pk.arbeid_stuk, ontbreekt, detailJson(pk), o.id);
  const nl = v => String(v).replace('.', ',');
  if (o.eindproduct_id && n > 0) {
    boekIn(db, { artikelId: o.eindproduct_id, aantal: n, prijs: pk.per_stuk != null ? Math.round(pk.per_stuk * 10000) / 10000 : null, reden: 'productie',
      bronType: 'printopdracht', bronId: o.id, notitie: `Printopdracht "${o.naam}" (zonder run afgesloten)` });
  }
  if (o.dossier_id) logGebeurtenis(db, 'dossier', o.dossier_id, 'status', `Printopdracht "${o.naam}" met de hand afgesloten (zonder run): ${nl(n)} goede stuks`);
}

// Wat deze printopdracht in voorraad boekte (en nog niet teruggedraaid is).
function geboekt(db, opdrachtId) {
  return db.prepare(`SELECT COALESCE(SUM(aantal), 0) n FROM voorraad_mutaties WHERE bron_type = 'printopdracht' AND bron_id = ?`).get(opdrachtId).n;
}
// Heropenen: de geboekte eindproducten terug uit voorraad, maar enkel als
// die partij nog volledig op voorraad ligt (anders eerst corrigeren).
function draaiBoekingTerug(db, o) {
  if (geboekt(db, o.id) <= 1e-9) return;
  const partijen = db.prepare(`SELECT p.* FROM voorraad_partijen p JOIN voorraad_mutaties m ON m.partij_id = p.id
    WHERE m.bron_type = 'printopdracht' AND m.bron_id = ? AND m.reden = 'productie' AND m.aantal > 0 AND p.aantal_resterend > 0`).all(o.id);
  const nog = partijen.reduce((t, p) => t + p.aantal_resterend, 0);
  if (nog + 1e-9 < geboekt(db, o.id)) {
    throw new DomeinFout('De stuks van deze printopdracht zijn al (deels) verkocht of gebruikt. Corrigeer eerst de voorraad (Voorraad → artikel) als je ze wilt heropenen.');
  }
  const zet = db.prepare('UPDATE voorraad_partijen SET aantal_resterend = 0 WHERE id = ?');
  const mut = db.prepare(`INSERT INTO voorraad_mutaties (artikel_id, partij_id, aantal, reden, bron_type, bron_id, notitie) VALUES (?,?,?,?,?,?,?)`);
  for (const p of partijen) {
    zet.run(p.id);
    mut.run(p.artikel_id, p.id, -p.aantal_resterend, 'correctie', 'printopdracht', o.id, `Printopdracht "${o.naam}" heropend`);
  }
}
// Productiekost opnieuw berekenen voor een bevestigde opdracht (25-09): na
// het aanvullen van een inkoopprijs, tarief of kWh. Een eigen product in
// voorraad krijgt de nieuwe kost als partijprijs.
export function herbereken(db, o) {
  if (!o.voltooid_op) throw new DomeinFout('Enkel een bevestigde printopdracht heeft een productiekost.');
  const pk = productiekost(db, o, o.aantal_goed);
  db.prepare('UPDATE printopdrachten SET productiekost_stuk = ?, arbeid_stuk = ?, kost_onvolledig = ?, kost_ontbreekt = ?, kost_detail = ? WHERE id = ?')
    .run(pk.per_stuk, pk.arbeid_stuk, pk.onvolledig ? 1 : 0, pk.ontbreekt.join('; ') || null, detailJson(pk), o.id);
  if (pk.per_stuk != null) {
    db.prepare(`UPDATE voorraad_partijen SET prijs_per_eenheid = ? WHERE id IN (SELECT partij_id FROM voorraad_mutaties
      WHERE bron_type = 'printopdracht' AND bron_id = ? AND reden = 'productie' AND aantal > 0)`).run(Math.round(pk.per_stuk * 10000) / 10000, o.id);
  }
  return pk;
}
// Alle bevestigde opdrachten met een onvolledige kost (Marges → herberekenen).
export function herberekenOnvolledige(db) {
  const ids = db.prepare('SELECT id FROM printopdrachten WHERE voltooid_op IS NOT NULL AND kost_onvolledig = 1').all().map(r => r.id);
  let nuVolledig = 0;
  for (const id of ids) if (!herbereken(db, leesOpdracht(db, id)).onvolledig) nuVolledig += 1;
  return { bekeken: ids.length, volledig: nuVolledig };
}

export function heropen(db, o) {
  if (o.status !== 'voltooid' && o.status !== 'geannuleerd') throw new DomeinFout('Deze printopdracht is niet afgesloten');
  if (o.verkocht_nummer) throw new DomeinFout(`Deze printopdracht is verkocht via ${o.verkocht_nummer}. Maak eerst die verkoop ongedaan.`);
  draaiBoekingTerug(db, o);
  db.prepare('UPDATE printopdrachten SET aantal_goed = NULL, voltooid_op = NULL, geannuleerd_op = NULL, productiekost_stuk = NULL, arbeid_stuk = NULL, kost_onvolledig = 0, kost_ontbreekt = NULL, kost_detail = NULL, volgorde = ? WHERE id = ?')
    .run(volgendeVolgorde(db, o.printer_id), o.id);
}
// Een geplande opdracht (nog niets geprint) van een gestart dossier volgt de
// regel: annuleren of verwijderen zou ze meteen terug laten komen.
function volgtRegel(db, o) {
  if (!o.dossier_id || o.runs.length || o.voltooid_op) return;
  const d = db.prepare('SELECT gestart_op FROM dossiers WHERE id = ?').get(o.dossier_id);
  if (d?.gestart_op) {
    throw new DomeinFout(`Deze printopdracht volgt de regel van dossier ${o.dossier_nummer}. Verlaag het aantal op die regel of verwijder de regel; de printopdracht past zich dan aan.`);
  }
}
export function annuleer(db, o) {
  if (o.status === 'voltooid' || o.status === 'geannuleerd') throw new DomeinFout('Deze printopdracht is al afgesloten');
  volgtRegel(db, o);
  if (o.status === 'bezig') throw new DomeinFout('De print loopt nog. Annuleer eerst de print op de printer.');
  db.prepare(`UPDATE printopdrachten SET geannuleerd_op = datetime('now') WHERE id = ?`).run(o.id);
  if (o.dossier_id) logGebeurtenis(db, 'dossier', o.dossier_id, 'status', `Printopdracht "${o.naam}" geannuleerd`);
}
export function verwijder(db, o) {
  volgtRegel(db, o);
  if (o.runs.length) throw new DomeinFout('Er zijn al runs aan gekoppeld: annuleer de opdracht in plaats van ze te verwijderen.');
  db.prepare('DELETE FROM printopdrachten WHERE id = ?').run(o.id);
  if (o.plaat_groep) herstelGroepen(db);
}

// 13-10: een GEPLANDE opdracht van een gestart dossier weghalen = de regel
// heeft zoveel stuks minder nodig: het aantal op de regel zakt met het aantal
// van de opdracht (bij "per stuk" ook tijd, gram en nabewerking naar rato),
// daarna volgt de rest van de productie. Niet bij een afgerekend dossier.
export function verwijderMetRegel(db, o) {
  if (!o.dossier_regel_id) return verwijder(db, o);
  if (o.runs.length || o.voltooid_op || o.geannuleerd_op) throw new DomeinFout('Enkel een geplande printopdracht (nog niets geprint) kan weg.');
  const r = db.prepare('SELECT * FROM dossier_regels WHERE id = ?').get(o.dossier_regel_id);
  const d = db.prepare('SELECT id, nummer, afgerekend_op, gratis_op FROM dossiers WHERE id = ?').get(r.dossier_id);
  if (d.afgerekend_op || d.gratis_op) throw new DomeinFout('Dit dossier is al afgerekend: maak eerst de afrekening ongedaan.');
  const oud = Number(r.aantal ?? 1), nieuw = Math.round((oud - Number(o.aantal)) * 1000) / 1000;
  if (nieuw <= EPS) throw new DomeinFout('Dan blijft er niets over op de regel: verwijder de regel zelf (tab Regels).');
  const f = nieuw / oud;
  const sc = v => (v == null ? null : Math.round(v * f * 100) / 100);
  db.prepare('DELETE FROM printopdrachten WHERE id = ?').run(o.id);
  if (o.plaat_groep) herstelGroepen(db);
  if (r.per_stuk) {
    const platen = n => (r.per_plaat > 0 ? Math.max(1, Math.ceil(n / r.per_plaat - 1e-9)) : 1);
    const voorb = r.voorbereiding_min == null ? null : Math.round(r.voorbereiding_min * platen(nieuw) / platen(oud) * 100) / 100;
    db.prepare('UPDATE dossier_regels SET aantal = ?, tijd_min = ?, nabewerking_min = ?, voorbereiding_min = ? WHERE id = ?')
      .run(nieuw, sc(r.tijd_min), sc(r.nabewerking_min), voorb, r.id);
    db.prepare('UPDATE dossier_regel_materialen SET gram = ROUND(gram * ?, 2) WHERE regel_id = ?').run(f, r.id);
  } else {
    db.prepare('UPDATE dossier_regels SET aantal = ? WHERE id = ?').run(nieuw, r.id);
  }
  logGebeurtenis(db, 'dossier', d.id, 'gewijzigd', `Printopdracht "${o.naam}" verwijderd: regel "${r.omschrijving || 'Printwerk'}" van ${nlAantal(oud)} naar ${nlAantal(nieuw)} stuks`);
  synchroniseer(db, d.id);
  return { regel_aantal: nieuw };
}
const nlAantal = v => String(Math.round(v * 1000) / 1000).replace('.', ',');

// ── runs koppelen ───────────────────────────────────────────────────────
// Een opdracht die op "te bevestigen" staat (laatste run geslaagd) is klaar
// om te bevestigen, niet om opnieuw te printen: geen voorstel en geen
// "volgende" (25-09). Na een MISLUKTE poging blijft ze wel voorgesteld.
export const NIET_TE_BEVESTIGEN = `COALESCE((SELECT x.uitkomst FROM printruns x WHERE x.printopdracht_id = COALESCE(o.plaat_groep, o.id) ORDER BY x.gestart_op DESC, x.id DESC LIMIT 1), '') <> 'klaar'`;
export function volgendeOpdracht(db, printerId) {
  return db.prepare(`SELECT o.id, o.naam FROM printopdrachten o WHERE o.printer_id = ? AND o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL
    AND ${NIET_TE_BEVESTIGEN} ORDER BY o.volgorde, o.id LIMIT 1`).get(printerId) || null;
}
export function voorstelVoorRun(db, run) {
  return db.prepare(`SELECT o.id, o.naam FROM printopdrachten o WHERE o.printer_id = ? AND o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL
    AND NOT EXISTS (SELECT 1 FROM printruns r WHERE r.printopdracht_id = COALESCE(o.plaat_groep, o.id) AND r.uitkomst = 'bezig' AND r.id <> ?)
    AND ${NIET_TE_BEVESTIGEN} ORDER BY o.volgorde, o.id LIMIT 1`).get(run.printer_id, run.id) || null;
}

// keuze: { printopdracht_id } | { nieuw: { naam, aantal, soort } } | { intern: 'kalibratie'|'test'|'overig' }
export function koppelRun(db, run, keuze) {
  if (run.printopdracht_id && leesOpdracht(db, run.printopdracht_id)?.status === 'voltooid') {
    throw new DomeinFout('Deze run hoort bij een bevestigde printopdracht. Heropen die eerst.');
  }
  if (keuze?.intern) {
    if (!INTERN[keuze.intern]) throw new DomeinFout('Onbekende interne soort');
    db.prepare('UPDATE printruns SET printopdracht_id = NULL, intern = ? WHERE id = ?').run(keuze.intern, run.id);
    return;
  }
  let opdrachtId = keuze?.printopdracht_id ? Number(keuze.printopdracht_id) : null;
  if (!opdrachtId && keuze?.nieuw) opdrachtId = maakOpdracht(db, { ...keuze.nieuw, printer_id: run.printer_id });
  const o = opdrachtId ? leesOpdracht(db, opdrachtId) : null;
  if (!o) throw new DomeinFout('Kies een printopdracht, maak een nieuwe of markeer de run als intern');
  if (o.status === 'voltooid' || o.status === 'geannuleerd') throw new DomeinFout('Deze printopdracht is afgesloten');
  if (o.runs.some(r => r.uitkomst === 'bezig' && r.id !== run.id)) throw new DomeinFout('Aan deze printopdracht hangt al een lopende print');
  // opdracht uit de wachtrij van een andere printer → verhuist naar deze printer (23-10: met de hele plaat)
  if (o.printer_id !== run.printer_id) {
    const v = volgendeVolgorde(db, run.printer_id);
    if (o.plaat_groep) db.prepare('UPDATE printopdrachten SET printer_id = ?, volgorde = ? WHERE plaat_groep = ? AND voltooid_op IS NULL AND geannuleerd_op IS NULL').run(run.printer_id, v, o.plaat_groep);
    else db.prepare('UPDATE printopdrachten SET printer_id = ?, volgorde = ? WHERE id = ?').run(run.printer_id, v, o.id);
  }
  db.prepare('UPDATE printruns SET printopdracht_id = ?, intern = NULL WHERE id = ?').run(o.plaat_groep ?? o.id, run.id);
  if (o.dossier_id) logGebeurtenis(db, 'dossier', o.dossier_id, 'status', `Run gekoppeld aan printopdracht "${o.naam}"${run.bestand ? ` (${run.bestand})` : ''}`);
}
export function ontkoppelRun(db, run) {
  if (run.printopdracht_id) {
    const o = leesOpdracht(db, run.printopdracht_id);
    if (o?.status === 'voltooid') throw new DomeinFout('De printopdracht is al bevestigd. Heropen ze eerst.');
  }
  db.prepare('UPDATE printruns SET printopdracht_id = NULL, intern = NULL WHERE id = ?').run(run.id);
}

// ── werkelijke tijd en kWh per dossierregel (werkbon) ────────────────────
// Geslaagd = runs met uitkomst "klaar"; mislukt/geannuleerd = kost voor jou.
// Kost van een mislukte poging = elektriciteit + machinetarief van de printer
// waarop ze liep (verloren filament is niet gekend en telt niet mee).
export function metingenPerRegel(db, dossierId) {
  // 23-10: een run van een gedeelde plaat telt per lid naar rato (aandeel)
  const runs = db.prepare(`SELECT r.*, o.id AS opdracht_id, o.plaat_groep, o.dossier_regel_id, o.aantal AS opdracht_aantal, p.machine_per_uur FROM printruns r
    JOIN printopdrachten o ON COALESCE(o.plaat_groep, o.id) = r.printopdracht_id
    JOIN dossier_regels dr ON dr.id = o.dossier_regel_id JOIN printers p ON p.id = r.printer_id
    WHERE dr.dossier_id = ? AND r.uitkomst <> 'bezig' AND o.geannuleerd_op IS NULL`).all(dossierId);
  const kwhPrijs = db.prepare(`SELECT waarde FROM tarieven WHERE sleutel = 'kwh_prijs'`).get()?.waarde ?? null;
  const leeg = () => ({ runs: 0, uren: 0, kwh: 0, kwh_onbekend: false, kost: 0, kost_onvolledig: false });
  const per = new Map();
  for (const r of runs) {
    const x = per.get(r.dossier_regel_id) || { geslaagd: leeg(), mislukt: leeg() };
    const doel = r.uitkomst === 'klaar' ? x.geslaagd : x.mislukt;
    const a = r.plaat_groep ? aandeelInPlaat(db, { id: r.opdracht_id, plaat_groep: r.plaat_groep, dossier_regel_id: r.dossier_regel_id, aantal: r.opdracht_aantal }) : 1;
    const u = duurU(r) * a;
    doel.runs += 1; doel.uren += u;
    if (r.kwh == null) doel.kwh_onbekend = true; else doel.kwh += r.kwh * a;
    if (r.kwh == null || kwhPrijs == null || r.machine_per_uur == null) doel.kost_onvolledig = true;
    doel.kost += (r.kwh ?? 0) * a * (kwhPrijs ?? 0) + u * (r.machine_per_uur ?? 0);
    per.set(r.dossier_regel_id, x);
  }
  const rond = (v, n) => Math.round(v * 10 ** n) / 10 ** n;
  for (const x of per.values()) for (const k of ['geslaagd', 'mislukt']) {
    x[k].uren = rond(x[k].uren, 4); x[k].kwh = rond(x[k].kwh, 4); x[k].kost = rond(x[k].kost, 2);
  }
  return per;
}

// ── productie van een dossier ────────────────────────────────────────────
// 'geen' (nog geen printopdracht) | 'productie' | 'klaar' | null (geen printregels).
// Klaar = elke printregel heeft genoeg goede stuks uit voltooide opdrachten.
function goedPerRegel(ops) {
  const m = new Map();
  for (const o of ops) if (o.voltooid_op) m.set(o.dossier_regel_id, (m.get(o.dossier_regel_id) || 0) + (o.aantal_goed || 0));
  return m;
}
function statusUit(printregels, ops) {
  if (!printregels.length) return null;
  if (!ops.some(o => !o.geannuleerd_op)) return 'geen';
  const goed = goedPerRegel(ops);
  if (printregels.every(r => (goed.get(r.id) || 0) >= Number(r.aantal ?? 1) - 1e-9)) return 'klaar';
  // 13-10: pas "in productie" als er effectief geprint wordt (een run gekoppeld of iets voltooid)
  const begonnen = ops.some(o => !o.geannuleerd_op && (o.voltooid_op || (o.aantal_runs ?? o.runs?.length ?? 0) > 0));
  return begonnen ? 'productie' : 'gepland';
}
export function productieVan(db, dossierId) {
  const printregels = db.prepare(`SELECT id, aantal FROM dossier_regels WHERE dossier_id = ? AND type = 'printen'`).all(dossierId);
  if (!printregels.length) return null;
  const ops = db.prepare(`SELECT o.dossier_regel_id, o.aantal_goed, o.voltooid_op, o.geannuleerd_op,
    (SELECT COUNT(*) FROM printruns x WHERE x.printopdracht_id = COALESCE(o.plaat_groep, o.id)) AS aantal_runs FROM printopdrachten o
    JOIN dossier_regels r ON r.id = o.dossier_regel_id WHERE r.dossier_id = ?`).all(dossierId);
  return statusUit(printregels, ops);
}

// Voor het Productie-tabblad van een dossier: per printregel besteld, gepland,
// goed en de opdrachten zelf.
// 08-10: gemeten productiekost van de voltooide opdrachten (kost per goed stuk × goede stuks)
// 15-10: + de opbouw (kostenopbouw) en, om te vergelijken, de SCHATTING van
// precies die voltooide opdrachten: zo zie je waar meting en schatting verschillen.
function gemetenKost(db, ops) {
  const actief = ops.filter(o => !o.geannuleerd_op);
  const klaar = actief.filter(o => o.voltooid_op && o.productiekost_stuk != null);
  if (!klaar.length) return null;
  const r2 = v => Math.round(v * 100) / 100;
  return { kost: r2(klaar.reduce((t, o) => t + o.productiekost_stuk * (o.aantal_goed || 0), 0)),
    arbeid: r2(klaar.reduce((t, o) => t + (o.arbeid_stuk || 0) * (o.aantal_goed || 0), 0)),
    voltooid: klaar.length, totaal: actief.length, onvolledig: klaar.some(o => o.kost_onvolledig),
    opbouw: telOpbouw(klaar.map(o => kostDetail(db, o))), schatting_voltooid: telOpbouw(klaar.map(o => o.kost_schatting).filter(Boolean)) };
}
// Bewaarde opbouw van een voltooide opdracht; oudere (vóór 15-10): live.
export function kostDetail(db, o) {
  if (o.kost_detail) { try { return JSON.parse(o.kost_detail); } catch { /* opnieuw berekenen */ } }
  return productiekost(db, o, o.aantal_goed);
}
export function productieOverzicht(db, dossierId, regels) {
  const printregels = regels.filter(r => r.type === 'printen');
  const ops = leesOpdrachten(db, { dossier_id: dossierId });
  const goed = goedPerRegel(ops);
  // 24-10: enkel een voorraaddossier boekt het product in (klant: product voor de onderdelen)
  const voorraadDossier = db.prepare('SELECT soort FROM dossiers WHERE id = ?').get(dossierId)?.soort === 'eigen';
  return {
    status: statusUit(printregels, ops),
    aantal_opdrachten: ops.length,
    gemeten: gemetenKost(db, ops),
    te_koppelen_runs: teKoppelenVoorDossier(db, dossierId, ops),
    regels: printregels.map(r => {
      const eigen = ops.filter(o => o.dossier_regel_id === r.id);
      const open = eigen.filter(o => !o.voltooid_op && !o.geannuleerd_op);
      const eindproduct = voorraadDossier && r.artikel_id ? db.prepare('SELECT id, naam FROM artikelen WHERE id = ?').get(r.artikel_id) : null;
      // automatische flow: nog te plannen (regel zonder printer) of te veel geprint
      const v = verdeling(r, ops);
      const teVeel = Math.max(0, v.bijdrage - v.besteld);
      return { regel_id: r.id, omschrijving: r.omschrijving, printer_id: r.printer_id, besteld: Number(r.aantal ?? 1), eindproduct,
        goed: goed.get(r.id) || 0, gepland: open.reduce((t, o) => t + o.aantal, 0), opdrachten: eigen,
        te_plannen: v.tekort > EPS ? Math.round(v.tekort * 1000) / 1000 : 0, te_veel: teVeel > EPS ? Math.round(teVeel * 1000) / 1000 : 0 };
    }),
  };
}

// Runs die nog niet gekoppeld zijn, op de printers van de OPEN
// printopdrachten van dit dossier, van de laatste 48 u (25-09: koppelen
// vanuit het dossier). Voorstel = de opdracht van dit dossier op die printer
// waar nog geen andere print op loopt. Koppelen blijft altijd jouw keuze.
export function teKoppelenVoorDossier(db, dossierId, ops) {
  const open = ops.filter(o => !o.voltooid_op && !o.geannuleerd_op);
  if (!open.length) return [];
  const printers = new Set(open.map(o => o.printer_id));
  const grens = new Date(Date.now() - 48 * 3600e3).toISOString();
  // 28-09: ook een run op een ANDERE printer als de bestandsnaam de naam van
  // een open opdracht bevat (bv. "Heksenbenen.gcode.3mf" → "Heksenbenen"):
  // je printte op een andere printer dan gepland; koppelen verhuist de opdracht.
  const norm = t => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const opNaam = r => open.find(o => norm(o.naam).length >= 3 && norm(r.bestand).includes(norm(o.naam))
    && !o.runs.some(x => x.uitkomst === 'bezig') && o.status !== 'te_bevestigen');
  const runs = db.prepare(`SELECT r.*, p.naam AS printer FROM printruns r JOIN printers p ON p.id = r.printer_id
    WHERE r.printopdracht_id IS NULL AND r.intern IS NULL AND r.gestart_op >= ? ORDER BY r.gestart_op`).all(grens)
    .filter(r => printers.has(r.printer_id) || opNaam(r));
  return runs.map(r => {
    const opPrinter = open.find(o => o.printer_id === r.printer_id && !o.runs.some(x => x.uitkomst === 'bezig') && o.status !== 'te_bevestigen');
    const opBestand = opNaam(r);
    const kandidaat = opBestand && (!opPrinter || opBestand.printer_id !== r.printer_id) ? opBestand : opPrinter;
    const uitleg = kandidaat?.printer_id === r.printer_id ? 'opdracht van dit dossier op deze printer'
      : 'bestandsnaam komt overeen (de opdracht verhuist naar deze printer)';
    const einde = r.geeindigd_op ? Date.parse(r.geeindigd_op) : Date.now();
    return { id: r.id, printer_id: r.printer_id, printer: r.printer, bestand: r.bestand, foto: !!r.foto, gestart_op: r.gestart_op, geeindigd_op: r.geeindigd_op,
      uitkomst: r.uitkomst, duur_min: Math.round((einde - Date.parse(r.gestart_op)) / 60000),
      voorstel: kandidaat ? { id: kandidaat.id, naam: kandidaat.naam, uitleg } : null };
  });
}

// Een printregel met printopdrachten: weg of van soort wisselen kan enkel
// als er op geen enkele opdracht al geprint is (runs) en geen voltooid is;
// die opdrachten verdwijnen dan mee (automatische flow, 25-09). Geeft de
// regel-id's terug waarvan de opdrachten gewist moeten worden.
// (gebruikt door bewaarRegels, zoals controleerGeleverd)
export function controleerPrintopdrachten(db, dossierId, nieuweRegels) {
  const rijen = db.prepare(`SELECT r.id, r.omschrijving, COUNT(o.id) n,
      SUM(CASE WHEN o.voltooid_op IS NOT NULL OR EXISTS (SELECT 1 FROM printruns x WHERE x.printopdracht_id = COALESCE(o.plaat_groep, o.id)) THEN 1 ELSE 0 END) AS geprint
    FROM dossier_regels r JOIN printopdrachten o ON o.dossier_regel_id = r.id
    WHERE r.dossier_id = ? GROUP BY r.id`).all(dossierId);
  const wissen = [];
  for (const x of rijen) {
    const nieuw = nieuweRegels.find(r => r.id === x.id);
    const naam = `"${x.omschrijving || 'Printwerk'}"`;
    if (!nieuw || nieuw.type !== 'printen') {
      if (x.geprint) throw new DomeinFout(!nieuw
        ? `Regel ${naam} is al (deels) geprint en kan niet weg. Annuleer eerst de printopdrachten (Productie).`
        : `Regel ${naam} is al (deels) geprint: het blijft een printregel.`);
      wissen.push(x.id);
      continue;
    }
    const oud = db.prepare('SELECT artikel_id FROM dossier_regels WHERE id = ?').get(x.id).artikel_id;
    const geboektIets = db.prepare(`SELECT 1 FROM voorraad_mutaties m JOIN printopdrachten o ON o.id = m.bron_id
      WHERE m.bron_type = 'printopdracht' AND o.dossier_regel_id = ? GROUP BY m.bron_id HAVING SUM(m.aantal) > 0`).get(x.id);
    if (geboektIets && (nieuw.artikel_id ?? null) !== (oud ?? null)) {
      throw new DomeinFout(`Regel ${naam}: er staan al stuks in voorraad van dit eindproduct. Het artikel kan niet meer wijzigen (heropen eerst de printopdracht).`);
    }
  }
  return wissen;
}

// Dossier geannuleerd → open printopdrachten mee annuleren (niet als er een
// print loopt: die moet eerst stoppen).
export function annuleerVoorDossier(db, dossierId) {
  const open = leesOpdrachten(db, { dossier_id: dossierId, open: true });
  const bezig = open.find(o => o.status === 'bezig');
  if (bezig) throw new DomeinFout(`Printopdracht "${bezig.naam}" is nog aan het printen. Wacht tot de print klaar is of stop ze eerst.`);
  const upd = db.prepare(`UPDATE printopdrachten SET geannuleerd_op = datetime('now') WHERE id = ?`);
  for (const o of open) upd.run(o.id);
  return open.length;
}

// ═══════════════════════════════════════════════════════════════════════
// AUTOMATISCHE FLOW (25-09): printopdrachten volgen de regels
// ═══════════════════════════════════════════════════════════════════════
// Enkel voor een GESTART dossier (knop Starten of offerte aanvaard). Per
// printregel:
// - "vast" = opdrachten waar al op geprint is (runs) of die voltooid zijn:
//   die raakt de flow nooit aan. Ze tellen mee voor hun aantal (voltooid:
//   het aantal goede stuks).
// - "gepland" = open opdrachten zonder runs: die volgen de regel (aantal;
//   printer en naam enkel als jij ze niet zelf veranderd hebt).
// - te weinig → de eerste geplande opdracht wordt groter, of er komt een
//   extra opdracht voor het verschil (op de printer van de regel)
// - te veel → geplande opdrachten worden kleiner of verdwijnen; is er al
//   meer geprint dan nodig, dan enkel een melding (productieOverzicht)
// - printregel zonder printer → geen nieuwe opdracht (melding)
// - 06-10: "stuks per plaat" op de regel → één geplande opdracht per plaat
//   (nooit meer stuks dan op een plaat passen; een te grote wordt gesplitst)
const EPS = 1e-9;
const naamVanRegel = (r, nummer) => String(r.omschrijving || '').trim() || `Printwerk ${nummer}`;

// Verdeling van de opdrachten van één printregel (ook voor het overzicht).
export function verdeling(r, ops) {
  const eigen = ops.filter(o => o.dossier_regel_id === r.id);
  const heeftRuns = o => (o.aantal_runs ?? o.runs?.length ?? 0) > 0;
  const vast = eigen.filter(o => !o.geannuleerd_op && (o.voltooid_op || heeftRuns(o)));
  const gepland = eigen.filter(o => !o.geannuleerd_op && !o.voltooid_op && !heeftRuns(o));
  const bijdrage = vast.reduce((t, o) => t + (o.voltooid_op ? Number(o.aantal_goed || 0) : Number(o.aantal)), 0);
  const inGepland = gepland.reduce((t, o) => t + Number(o.aantal), 0);
  const besteld = Number(r.aantal ?? 1);
  return { vast, gepland, bijdrage, inGepland, besteld, tekort: besteld - bijdrage - inGepland };
}

// behoud = een opdracht die je net zelf maakte of wijzigde: die blijft zoals
// ze is zolang het kan (de andere geplande opdrachten passen zich aan).
export function synchroniseer(db, dossierId, { oudeRegels = null, behoud = null } = {}) {
  const d = db.prepare('SELECT id, nummer, gestart_op, geannuleerd_op FROM dossiers WHERE id = ?').get(dossierId);
  if (!d?.gestart_op || d.geannuleerd_op) return;
  const regels = db.prepare(`SELECT id, omschrijving, aantal, printer_id, per_plaat FROM dossier_regels WHERE dossier_id = ? AND type = 'printen' ORDER BY volgorde, id`).all(dossierId);
  const ops = db.prepare(`SELECT o.*, (SELECT COUNT(*) FROM printruns x WHERE x.printopdracht_id = COALESCE(o.plaat_groep, o.id)) AS aantal_runs
    FROM printopdrachten o JOIN dossier_regels r ON r.id = o.dossier_regel_id WHERE r.dossier_id = ? ORDER BY o.volgorde, o.id`).all(dossierId);
  const oud = new Map((oudeRegels || []).map(r => [r.id, r]));
  const zetAantal = db.prepare('UPDATE printopdrachten SET aantal = ? WHERE id = ?');
  const wis = db.prepare('DELETE FROM printopdrachten WHERE id = ?');
  const nl = v => String(Math.round(v * 1000) / 1000).replace('.', ',');
  const logboek = [];
  for (const r of regels) {
    const cap = r.per_plaat > 0 ? Number(r.per_plaat) : Infinity;
    // te grote geplande opdrachten (meer dan één plaat) inkorten; de rest wordt tekort
    for (const o of ops) {
      if (o.dossier_regel_id !== r.id || o.geannuleerd_op || o.voltooid_op || o.aantal_runs > 0 || o.id === behoud) continue;
      if (Number(o.aantal) > cap + EPS) { zetAantal.run(cap, o.id); o.aantal = cap; }
    }
    const v = verdeling(r, ops);
    // 07-10: al geleverd (pakbon) telt als gemaakt — wat al bij de klant is,
    // hoeft niet meer geprint te worden (geplande opdrachten vervallen)
    const geleverd = db.prepare('SELECT COALESCE(SUM(aantal), 0) n FROM levering_regels WHERE dossier_regel_id = ?').get(r.id).n;
    if (geleverd > v.bijdrage + EPS) v.tekort -= geleverd - v.bijdrage;
    const o0 = oud.get(r.id);
    // printer / naam van geplande opdrachten volgen een wijziging op de regel,
    // tenzij je die opdracht zelf anders zette
    for (const o of v.gepland) {
      if (o0 && r.printer_id && o0.printer_id !== r.printer_id && o.printer_id === o0.printer_id
        && db.prepare('SELECT 1 FROM printers WHERE id = ? AND actief = 1').get(r.printer_id)) {
        db.prepare('UPDATE printopdrachten SET printer_id = ?, volgorde = ? WHERE id = ?').run(r.printer_id, volgendeVolgorde(db, r.printer_id), o.id);
      }
      if (o0 && naamVanRegel(o0, d.nummer) !== naamVanRegel(r, d.nummer) && o.naam === naamVanRegel(o0, d.nummer)) {
        db.prepare('UPDATE printopdrachten SET naam = ? WHERE id = ?').run(naamVanRegel(r, d.nummer), o.id);
      }
    }
    if (v.tekort > EPS) {
      // eerst geplande opdrachten aanvullen (tot de plaat vol is), dan nieuwe
      let rest = v.tekort;
      for (const o of v.gepland.filter(x => x.id !== behoud)) {
        if (rest <= EPS) break;
        const bij = Math.min(cap - Number(o.aantal), rest);
        if (bij <= EPS) continue;
        zetAantal.run(Number(o.aantal) + bij, o.id);
        rest -= bij;
      }
      if (rest > EPS && r.printer_id && db.prepare('SELECT 1 FROM printers WHERE id = ? AND actief = 1').get(r.printer_id)) {
        const extra = v.vast.length > 0;
        const nieuw = rest;
        while (rest > EPS) {
          const n = Math.min(cap, rest);
          maakOpdracht(db, { printer_id: r.printer_id, dossier_regel_id: r.id, aantal: n, naam: naamVanRegel(r, d.nummer) });
          rest -= n;
        }
        if (extra) logboek.push(`extra printopdracht voor ${nl(nieuw)} stuk${nieuw === 1 ? '' : 's'} van "${naamVanRegel(r, d.nummer)}"`);
      }
    } else if (v.tekort < -EPS) {
      let teVeel = -v.tekort;
      const volgorde = [...v.gepland.filter(o => o.id !== behoud).reverse(), ...v.gepland.filter(o => o.id === behoud)];
      for (const o of volgorde) {
        if (teVeel <= EPS) break;
        const af = Math.min(teVeel, Number(o.aantal));
        if (Number(o.aantal) - af <= EPS) { wis.run(o.id); logboek.push(`printopdracht "${o.naam}" vervallen`); }
        else zetAantal.run(Number(o.aantal) - af, o.id);
        teVeel -= af;
      }
    }
  }
  if (logboek.length) logGebeurtenis(db, 'dossier', dossierId, 'status', `Automatisch: ${logboek.join('; ')}`);
  herstelGroepen(db);
}

// Opdrachten die bij een regel horen die weg gaat (of geen printregel meer
// is): enkel toegelaten als er nog niets op geprint is — die verdwijnen mee.
export function wisOpdrachtenVanRegels(db, regelIds) {
  const del = db.prepare('DELETE FROM printopdrachten WHERE dossier_regel_id = ?');
  for (const id of regelIds) del.run(id);
  herstelGroepen(db);
}

// ═══════════════════════════════════════════════════════════════════════
// SAMEN OP ÉÉN PLAAT (23-10)
// ═══════════════════════════════════════════════════════════════════════
// Meerdere printopdrachten (bv. 8 verschillende producten) liggen samen op
// één plaat: één run voor allemaal. Elke opdracht blijft bij haar eigen
// regel (aantal, goede stuks, voorraad); enkel de runs zijn gedeeld. Ze
// hangen aan de trekker (plaat_groep = id van de trekker). Bevestigen kan
// per lid of voor de hele plaat in één keer (aantal goed per product); wat
// mislukte, plant de automatische flow opnieuw in — op wens weer samen.
const runsVanSleutel = (db, k) => db.prepare('SELECT COUNT(*) n FROM printruns WHERE printopdracht_id = ?').get(k).n;

export function zetOpEenPlaat(db, ids, { printer_id = null } = {}) {
  const uniek = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger))];
  if (uniek.length < 2) throw new DomeinFout('Kies minstens twee printopdrachten om samen op één plaat te zetten.');
  // bestaande groepen van de gekozen opdrachten worden mee samengevoegd
  const leden = new Map();
  for (const id of uniek) {
    const o = db.prepare('SELECT * FROM printopdrachten WHERE id = ?').get(id);
    if (!o) throw new DomeinFout('Onbekende printopdracht');
    const groep = o.plaat_groep ? db.prepare('SELECT * FROM printopdrachten WHERE plaat_groep = ?').all(o.plaat_groep) : [o];
    for (const x of groep) leden.set(x.id, x);
  }
  const lijst = [...leden.values()];
  const dicht = lijst.find(o => o.voltooid_op || o.geannuleerd_op);
  if (dicht) throw new DomeinFout(`Printopdracht "${dicht.naam}" is al afgesloten.`);
  // wie al runs heeft (een opdracht of een bestaande groep), wordt de trekker
  const sleutels = [...new Set(lijst.map(o => o.plaat_groep ?? o.id))].filter(k => runsVanSleutel(db, k) > 0);
  if (sleutels.length > 1) throw new DomeinFout('Meer dan één van deze printopdrachten heeft al een eigen run: die kunnen niet meer samen op één plaat.');
  const trekker = sleutels[0] ?? Math.min(...lijst.map(o => o.id));
  const t = lijst.find(o => o.id === trekker);
  const printer = db.prepare('SELECT id FROM printers WHERE id = ? AND actief = 1').get(Number(printer_id || t.printer_id));
  if (!printer) throw new DomeinFout('Kies een (actieve) printer');
  const zet = db.prepare('UPDATE printopdrachten SET plaat_groep = ?, printer_id = ?, volgorde = ? WHERE id = ?');
  const volgorde = printer.id === t.printer_id ? t.volgorde : volgendeVolgorde(db, printer.id);
  for (const o of lijst) zet.run(trekker, printer.id, volgorde, o.id);
  for (const d of new Set(lijst.map(o => db.prepare('SELECT dossier_id FROM dossier_regels WHERE id = ?').get(o.dossier_regel_id)?.dossier_id).filter(Boolean))) {
    logGebeurtenis(db, 'dossier', d, 'status', `Samen op één plaat: ${lijst.map(o => `"${o.naam}"`).join(', ')}`);
  }
  return trekker;
}

export function haalVanPlaat(db, o) {
  if (!o.plaat_groep) throw new DomeinFout('Deze printopdracht ligt niet samen met andere op een plaat.');
  if (runsVanSleutel(db, o.plaat_groep) > 0) throw new DomeinFout('Op deze plaat is al geprint: de printopdrachten blijven samen (bevestig of annuleer ze).');
  db.prepare('UPDATE printopdrachten SET plaat_groep = NULL WHERE id = ?').run(o.id);
  herstelGroepen(db);
}

// Na verwijderen of losmaken: een groep zonder trekker krijgt een nieuwe
// (de kleinste id), een groep van één wordt gewoon een losse opdracht.
export function herstelGroepen(db) {
  for (const { g } of db.prepare('SELECT DISTINCT plaat_groep g FROM printopdrachten WHERE plaat_groep IS NOT NULL').all()) {
    const ids = db.prepare('SELECT id FROM printopdrachten WHERE plaat_groep = ? ORDER BY id').all(g).map(x => x.id);
    let k = g;
    if (!ids.includes(g) && !runsVanSleutel(db, g)) { k = ids[0]; db.prepare('UPDATE printopdrachten SET plaat_groep = ? WHERE plaat_groep = ?').run(k, g); }
    if (ids.length === 1 && ids[0] === k) db.prepare('UPDATE printopdrachten SET plaat_groep = NULL WHERE id = ?').run(k);
  }
}

// De hele plaat bevestigen: aantallen = { opdrachtId: aantal goed }. Geeft de
// dossiers terug (om te synchroniseren) en de regels waar stuks tekort zijn.
export function bevestigPlaat(db, groep, aantallen) {
  const open = db.prepare('SELECT id FROM printopdrachten WHERE plaat_groep = ? AND voltooid_op IS NULL AND geannuleerd_op IS NULL ORDER BY id').all(Number(groep));
  if (!open.length) throw new DomeinFout('Er is niets meer te bevestigen op deze plaat.');
  const dossiers = new Set(), tekort = [];
  for (const { id } of open) {
    const v = aantallen?.[id] ?? aantallen?.[String(id)];
    if (v === undefined || v === null || v === '') throw new DomeinFout('Vul voor elk product het aantal goede stuks in.');
    const o = leesOpdracht(db, id);
    bevestig(db, o, v);
    if (o.dossier_id) dossiers.add(o.dossier_id);
    if (Number(String(v).replace(',', '.')) < Number(o.aantal) - EPS && o.dossier_regel_id) tekort.push(o.dossier_regel_id);
  }
  return { dossiers: [...dossiers], tekort };
}

// Herprinten samen: de nieuwe geplande opdrachten (zonder runs, nog niet op
// een plaat) van deze regels samen op één plaat zetten.
export function herprintSamen(db, regelIds) {
  if (!regelIds.length) return null;
  const ids = db.prepare(`SELECT o.id FROM printopdrachten o WHERE o.dossier_regel_id IN (${regelIds.map(() => '?').join(',')})
    AND o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL AND o.plaat_groep IS NULL
    AND NOT EXISTS (SELECT 1 FROM printruns x WHERE x.printopdracht_id = o.id) ORDER BY o.id`).all(...regelIds).map(x => x.id);
  return ids.length >= 2 ? zetOpEenPlaat(db, ids) : null;
}
