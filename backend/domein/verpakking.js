// 31-12: aankopen per artikel (op welke facturen staat het) en de
// verpakkingsgrootte (1 doos = 100 stuks) instellen, met of zonder het
// omrekenen van de voorraad die er al is.
import { DomeinFout } from './hulp.js';
import { logGebeurtenis } from './historiek.js';

const rond4 = n => Math.round(n * 10000) / 10000;

export function aankopenVanArtikel(db, artikelId) {
  return db.prepare(`SELECT r.id AS regel_id, r.aantal, r.prijs_per_eenheid, r.per_verpakking, r.omschrijving,
      ak.id AS aankoop_id, ak.nummer, ak.datum, ak.extern_factuurnummer AS factuurnummer, ak.zonder_voorraad,
      ak.besteld_op, ak.geannuleerd_op, l.naam AS leverancier,
      COALESCE((SELECT SUM(p.aantal_ontvangen) FROM voorraad_partijen p WHERE p.aankoop_regel_id = r.id), 0) AS ontvangen_stuks
    FROM aankoop_regels r JOIN aankopen ak ON ak.id = r.aankoop_id LEFT JOIN leveranciers l ON l.id = ak.leverancier_id
    WHERE r.artikel_id = ? ORDER BY ak.datum DESC, ak.id DESC, r.volgorde`).all(artikelId).map(r => {
    const f = r.per_verpakking > 0 ? r.per_verpakking : 1;
    const status = r.geannuleerd_op ? 'geannuleerd' : !r.besteld_op ? 'concept' : r.zonder_voorraad && r.ontvangen_stuks < 1e-9 ? 'zonder_voorraad'
      : r.ontvangen_stuks >= r.aantal * f - 1e-9 ? 'ontvangen' : r.ontvangen_stuks > 1e-9 ? 'deels' : 'besteld';
    return { ...r, per_verpakking: f, stuks: rond4(r.aantal * f), ontvangen_stuks: rond4(r.ontvangen_stuks),
      subtotaal: r.prijs_per_eenheid == null ? null : Math.round(r.aantal * r.prijs_per_eenheid * 100) / 100,
      prijs_per_stuk: r.prijs_per_eenheid == null ? null : rond4(r.prijs_per_eenheid / f), status };
  });
}

// stuks: aantal stuks per verpakking (1 of leeg = per stuk). omrekenen: de voorraad die er nu
// is, telt in verpakkingen → × stuks (partijen, mutaties, prijzen per stuk). Zonder omrekenen
// blijft de voorraad zoals ze is (al in stuks geteld); enkel nog niet ontvangen regels rekenen om.
export function zetVerpakking(db, artikelId, { stuks, omrekenen = false }) {
  const a = db.prepare('SELECT id, type, naam, stuks_per_verpakking FROM artikelen WHERE id = ?').get(artikelId);
  if (!a) throw new DomeinFout('Artikel niet gevonden');
  if (a.type !== 'artikel') throw new DomeinFout('Een verpakkingsgrootte kan enkel bij een artikel (niet bij filament of een dienst)');
  const s = stuks === '' || stuks == null ? 1 : Number(String(stuks).replace(',', '.'));
  if (!Number.isFinite(s) || s <= 0) throw new DomeinFout('Stuks per verpakking: een getal groter dan 0');
  const nieuw = s === 1 ? null : s;
  const oud = a.stuks_per_verpakking > 0 ? a.stuks_per_verpakking : 1;
  db.prepare('UPDATE artikelen SET stuks_per_verpakking = ? WHERE id = ?').run(nieuw, artikelId);
  let omgerekend = 0;
  if (omrekenen && s !== oud) {
    // alles wat er ligt, was in de oude eenheid geteld → factor nieuw/oud
    const k = s / oud;
    omgerekend = db.prepare(`UPDATE voorraad_partijen SET aantal_ontvangen = aantal_ontvangen * ?, aantal_resterend = aantal_resterend * ?,
      prijs_per_eenheid = CASE WHEN prijs_per_eenheid IS NULL THEN NULL ELSE ROUND(prijs_per_eenheid / ?, 4) END WHERE artikel_id = ?`).run(k, k, k, artikelId).changes;
    db.prepare('UPDATE voorraad_mutaties SET aantal = aantal * ? WHERE artikel_id = ?').run(k, artikelId);
    for (const veld of ['min_voorraad', 'max_voorraad']) db.prepare(`UPDATE artikelen SET ${veld} = ${veld} * ? WHERE id = ? AND ${veld} IS NOT NULL`).run(k, artikelId);
    db.prepare('UPDATE artikelen SET inkoopprijs = ROUND(inkoopprijs / ?, 4) WHERE id = ? AND inkoopprijs IS NOT NULL').run(k, artikelId);
    db.prepare('UPDATE aankoop_regels SET per_verpakking = ? WHERE artikel_id = ?').run(nieuw, artikelId);
  } else {
    // regels waarvan al iets ontvangen is, houden hun omrekening (de voorraad klopt al)
    db.prepare(`UPDATE aankoop_regels SET per_verpakking = ? WHERE artikel_id = ? AND NOT EXISTS (SELECT 1 FROM voorraad_partijen p WHERE p.aankoop_regel_id = aankoop_regels.id)`).run(nieuw, artikelId);
    if (s !== oud) db.prepare('UPDATE artikelen SET inkoopprijs = ROUND(inkoopprijs * ? / ?, 4) WHERE id = ? AND inkoopprijs IS NOT NULL').run(oud, s, artikelId);
  }
  logGebeurtenis(db, 'artikel', artikelId, 'gewijzigd', `Verpakking: ${oud === 1 ? 'per stuk' : `${String(oud).replace('.', ',')} stuks`} → ${s === 1 ? 'per stuk' : `${String(s).replace('.', ',')} stuks`}${omgerekend ? '; voorraad omgerekend naar stuks' : ''}`);
  return { stuks_per_verpakking: nieuw, omgerekend };
}
