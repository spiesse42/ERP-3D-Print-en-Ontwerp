// ═══════════════════════════════════════════════════════════════════════
// VOORRAADLIJST 31/12 (23-12) — voorraad grondstoffen tegen aankoopprijs
// incl. btw, op een datum (standaard 31/12), voor de boekhouder.
// ═══════════════════════════════════════════════════════════════════════
// - Terugrekenen naar de datum: per partij de huidige rest min alle mutaties
//   van na die datum (verbruik, correcties). Partijen die pas na de datum
//   binnenkwamen, tellen niet; de boeking die een partij aanmaakte, telt op
//   haar ontvangstdatum.
// - Prijs per artikel = gewogen gemiddelde van de partijen die er op die datum
//   nog liggen (FIFO: elke partij aan haar eigen aankoopprijs).
// - Open / begonnen rollen (filament): een aparte regel aan een deel van de
//   prijs (standaard 50 %), want een begonnen rol is minder waard.
// - Grondstoffen: filament + gekochte artikels (niet zelf geprint), per
//   categorie uit te sluiten. Diensten en eindproducten nooit.
// - Vastleggen per jaar: de lijst wordt bewaard zoals ze was (Financiën
//   rekent er de voorraadwijziging mee: eindvoorraad − beginvoorraad).
import ExcelJS from 'exceljs';
import { DomeinFout, getBedrijfsgegevens } from './hulp.js';
import { categoriePaden, weergaveNaam } from './artikelen.js';

const r2 = v => Math.round((v || 0) * 100) / 100;
const r4 = v => Math.round((v || 0) * 10000) / 10000;
const geldigeDatum = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

// einde van de dag (lokale tijd, TZ van de add-on) als UTC "JJJJ-MM-DD UU:MM:SS" zoals datetime('now')
function eindeVanDag(datum) {
  const [j, m, d] = datum.split('-').map(Number);
  return new Date(j, m - 1, d, 23, 59, 59).toISOString().replace('T', ' ').slice(0, 19);
}

export function berekenVoorraadlijst(db, { datum, open_pct = 50, uitgesloten = null, open = {} } = {}) {
  if (!geldigeDatum(datum)) throw new DomeinFout('Kies een datum (JJJJ-MM-DD).');
  const pct = Number(open_pct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new DomeinFout('Waarde van een open rol: een percentage tussen 0 en 100.');
  const grens = eindeVanDag(datum);
  // 24-12: sleutels: 'filament', 'geen', 'ac<id>' (aankoopcategorie) of een getal (categorie van het artikel)
  const sleutelVan = x => (x === null || x === 'geen' ? 'geen' : /^(filament|ac\d+)$/.test(String(x)) ? String(x) : Number(x));
  // uitgesloten niet meegegeven → standaard: de inventaris (posten die als kost tellen) niet
  const standaardUit = uitgesloten === null || uitgesloten === undefined;
  const uit = new Set((uitgesloten || []).map(sleutelVan));
  // 24-12: post van een artikel = de aankoopcategorie waarin het (meestal) gekocht werd; telt die
  // als kost (gereedschap, bureau, inrichting) → inventaris: niet op de voorraadlijst van de boekhouder
  const aankoopPost = db.prepare(`SELECT c.id, c.naam, c.telt_als, COUNT(*) n FROM aankoop_regels r JOIN aankoop_categorieen c ON c.id = r.categorie_id
    WHERE r.artikel_id = ? GROUP BY c.id ORDER BY n DESC LIMIT 1`);
  const paden = categoriePaden(db);
  const artikelen = db.prepare(`SELECT a.*, m.naam AS merk, mat.naam AS materiaal, k.naam AS kleur FROM artikelen a
    LEFT JOIN filament_types ft ON ft.id = a.filament_type_id LEFT JOIN filament_merken m ON m.id = ft.merk_id
    LEFT JOIN filament_materialen mat ON mat.id = ft.materiaal_id LEFT JOIN filament_kleuren k ON k.id = a.kleur_id
    WHERE a.type = 'filament' OR (a.type = 'artikel' AND a.wordt_gekocht = 1 AND a.zelf_geprint = 0)`).all();
  // 24-12: de boeking die de partij aanmaakte (ontvangst, correctie, productie) telt op de
  // ontvangstdatum van de partij, niet op het tijdstip van inboeken (bv. factuur van 28/12
  // pas op 5/1 ingelezen met "meteen ontvangen")
  const partijen = db.prepare(`SELECT p.id, p.prijs_per_eenheid, p.aantal_resterend - COALESCE((SELECT SUM(m.aantal) FROM voorraad_mutaties m
      WHERE m.partij_id = p.id AND m.tijdstip > ? AND m.id <> COALESCE((SELECT MIN(m2.id) FROM voorraad_mutaties m2 WHERE m2.partij_id = p.id), -1)), 0) AS rest
    FROM voorraad_partijen p WHERE p.artikel_id = ? AND p.ontvangen_op <= ?`);
  const regels = [];
  const categorieen = new Map();
  for (const a of artikelen) {
    const ap = a.type === 'filament' ? null : aankoopPost.get(a.id);
    const catSleutel = a.type === 'filament' ? 'filament' : ap ? `ac${ap.id}` : (a.categorie_id ?? 'geen');
    const catNaam = a.type === 'filament' ? 'Filament' : ap ? ap.naam : a.categorie_id ? paden.get(a.categorie_id) || 'Zonder categorie' : 'Zonder categorie';
    // zelf gekozen per artikel (Grondstof / Inventaris) wint van de aankoopcategorie
    const inventaris = a.type !== 'filament' && (a.boekhouding ? a.boekhouding === 'inventaris' : (!!ap && ap.telt_als !== 'voorraad'));
    if (standaardUit && inventaris && !a.boekhouding) uit.add(catSleutel);
    const p = partijen.all(grens, a.id, datum).filter(x => x.rest > 1e-9);
    const aantal = r4(p.reduce((s, x) => s + x.rest, 0));
    if (aantal <= 1e-9) continue;
    const c = categorieen.get(catSleutel) || { sleutel: catSleutel, naam: catNaam, artikelen: 0, waarde: 0, inventaris };
    const metPrijs = p.filter(x => x.prijs_per_eenheid != null);
    const nMet = metPrijs.reduce((s, x) => s + x.rest, 0);
    const prijs = nMet > 1e-9 ? r4(metPrijs.reduce((s, x) => s + x.rest * x.prijs_per_eenheid, 0) / nMet) : null;
    const zonderPrijs = r4(aantal - nMet);
    const isFil = a.type === 'filament';
    // 31-12: ook artikels met "aangebroken bijhouden" (tape, folie, …): open = aan een deel van de prijs
    const openN = isFil || a.open_bijhouden ? Math.min(Math.max(0, Math.floor(Number(open[a.id] ?? a.rollen_open ?? 0)) || 0), Math.ceil(aantal - 1e-9)) : 0;
    const vol = r4(Math.max(0, aantal - openN));
    const waarde = prijs == null ? 0 : r2(vol * prijs + openN * prijs * pct / 100);
    // zelf gekozen: grondstof altijd mee, inventaris nooit (los van het vinkje van de post)
    const uitgeslotenCat = a.boekhouding === 'grondstof' ? false : a.boekhouding === 'inventaris' ? true : uit.has(catSleutel);
    regels.push({ artikel_id: a.id, omschrijving: weergaveNaam(a), type: a.type, categorie: catSleutel, categorie_naam: catNaam, inventaris, eenheid: a.eenheid,
      aantal, open: openN, vol, prijs, zonder_prijs: zonderPrijs > 1e-9 ? zonderPrijs : 0, waarde, meegeteld: !uitgeslotenCat });
    c.artikelen += 1; c.waarde = r2(c.waarde + waarde); c.meegeteld = !uitgeslotenCat;
    categorieen.set(catSleutel, c);
  }
  regels.sort((x, y) => (x.type === y.type ? 0 : x.type === 'filament' ? -1 : 1) || x.categorie_naam.localeCompare(y.categorie_naam, 'nl') || x.omschrijving.localeCompare(y.omschrijving, 'nl'));
  const mee = regels.filter(r => r.meegeteld);
  return {
    datum, open_pct: pct, uitgesloten: [...uit], regels,
    categorieen: [...categorieen.values()].sort((x, y) => (x.sleutel === 'filament' ? -1 : y.sleutel === 'filament' ? 1 : x.naam.localeCompare(y.naam, 'nl'))),
    totaal: r2(mee.reduce((s, r) => s + r.waarde, 0)),
    waarschuwingen: {
      zonder_prijs: mee.filter(r => r.zonder_prijs || r.prijs == null).map(r => ({ artikel_id: r.artikel_id, omschrijving: r.omschrijving, aantal: r.zonder_prijs || r.aantal })),
      later_gemaakt: Date.now() > Date.parse(`${datum}T23:59:59`) + 3 * 864e5,   // open rollen = de stand van vandaag
    },
  };
}

// ── vastleggen per jaar ─────────────────────────────────────────────────
export function vastleggen(db, invoer) {
  const l = berekenVoorraadlijst(db, invoer);
  const jaar = Number(l.datum.slice(0, 4));
  const regels = l.regels.filter(r => r.meegeteld).map(({ meegeteld: _m, ...r }) => r);
  db.prepare(`INSERT INTO voorraadlijsten (jaar, datum, open_pct, totaal, uitgesloten, regels) VALUES (?,?,?,?,?,?)
    ON CONFLICT(jaar) DO UPDATE SET datum = excluded.datum, open_pct = excluded.open_pct, totaal = excluded.totaal, uitgesloten = excluded.uitgesloten,
      regels = excluded.regels, aangemaakt_op = datetime('now')`)
    .run(jaar, l.datum, l.open_pct, l.totaal, JSON.stringify(l.uitgesloten), JSON.stringify(regels));
  return leesVastgelegd(db, jaar);
}
export function leesVastgelegd(db, jaar) {
  const r = db.prepare('SELECT * FROM voorraadlijsten WHERE jaar = ?').get(Number(jaar));
  return r ? { ...r, uitgesloten: JSON.parse(r.uitgesloten || '[]'), regels: JSON.parse(r.regels || '[]') } : null;
}
export const lijstVastgelegd = db => db.prepare('SELECT jaar, datum, totaal, open_pct, aangemaakt_op FROM voorraadlijsten ORDER BY jaar DESC').all();
export function wisVastgelegd(db, jaar) { db.prepare('DELETE FROM voorraadlijsten WHERE jaar = ?').run(Number(jaar)); }

// Financiën: voorraad grondstoffen begin en einde van het jaar (vastgelegde lijsten)
export function voorraadwijziging(db, jaar) {
  const eind = db.prepare('SELECT totaal, datum FROM voorraadlijsten WHERE jaar = ?').get(Number(jaar));
  const begin = db.prepare('SELECT totaal, datum FROM voorraadlijsten WHERE jaar = ?').get(Number(jaar) - 1);
  if (!eind) return null;
  return { begin: begin?.totaal ?? 0, begin_datum: begin?.datum ?? null, eind: eind.totaal, eind_datum: eind.datum, wijziging: r2(eind.totaal - (begin?.totaal ?? 0)) };
}

// ── Excel in het formaat van de boekhouder ──────────────────────────────
// Naam: … / Opname voorraad dd 31/12/JJJJ / Omschrijving · aantal ·
// eenheidsprijs incl BTW · totaal incl BTW (formule) / TOTAAL: SUM
export async function voorraadlijstExcel(db, l) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ERP 3D Print & Ontwerp';
  const ws = wb.addWorksheet('Blad1', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const b = getBedrijfsgegevens(db);
  const datum = l.datum.split('-').reverse().join('/');
  ws.getCell('A1').value = `Naam: ${b.rekeninghouder || b.naam || ''}`.trim();
  ws.getCell('A2').value = `Opname voorraad dd ${datum}`;
  ws.getRow(4).values = ['Omschrijving', 'aantal', 'eenheidsprijs incl BTW', 'totaal incl BTW'];
  ws.getRow(4).font = { bold: true };
  [42.125, 10, 19.75, 14].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const lijnen = [];
  const pct = l.open_pct ?? 50;
  for (const r of l.regels.filter(x => x.meegeteld !== false)) {
    const eh = r.eenheid && !['stuks', 'rollen', 'rol'].includes(r.eenheid) ? ` (${r.eenheid})` : '';
    if (r.vol > 1e-9 || !r.open) lijnen.push([`${r.omschrijving}${eh}`, r.vol, r.prijs]);
    if (r.open) lijnen.push([`${r.omschrijving} — open/begonnen rol (${pct} %)`, r.open, r.prijs == null ? null : r4(r.prijs * pct / 100)]);
  }
  let rij = 5;
  for (const [o, n, p] of lijnen) {
    ws.getCell(`A${rij}`).value = o;
    ws.getCell(`B${rij}`).value = n;
    ws.getCell(`C${rij}`).value = p;
    ws.getCell(`C${rij}`).numFmt = '#,##0.00';
    ws.getCell(`D${rij}`).value = { formula: `+B${rij}*C${rij}`, result: p == null ? 0 : r2(n * p) };
    ws.getCell(`D${rij}`).numFmt = '#,##0.00';
    rij += 1;
  }
  const tot = Math.max(rij + 1, 60);
  ws.getCell(`C${tot}`).value = 'TOTAAL:';
  ws.getCell(`C${tot}`).font = { bold: true };
  ws.getCell(`D${tot}`).value = { formula: `SUM(D5:D${tot - 1})`, result: l.totaal };
  ws.getCell(`D${tot}`).numFmt = '#,##0.00';
  ws.getCell(`D${tot}`).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
