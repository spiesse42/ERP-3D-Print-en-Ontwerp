// ═══════════════════════════════════════════════════════════════════════
// STARTOVERZICHT (24-12): de voorraad als vertrekpunt, per post, met een
// controlelijst van wat het ERP niet weet of niet vertrouwt.
// ═══════════════════════════════════════════════════════════════════════
// - Posten: Filament; de andere artikels volgens de aankoopcategorie waarin
//   ze gekocht werden (Onderdelen voor producten, Verpakking, …), anders hun
//   eigen categorie, anders "Zonder post".
// - Waarde: zoals de voorraadlijst 31/12 (FIFO-prijzen incl. btw, open rollen
//   aan een deel van de prijs).
// - Controlelijst:
//   1. geen prijs           → prijs invullen (anders telt het als € 0)
//   2. verdachte prijs/kg    → filament onder € 8 of boven € 60 per kg
//   3. zonder post           → artikel zonder categorie
//   4. prijs niet uit een factuur → enkel ter info (telling of zelf ingevuld)
//   5. gekocht, niet in voorraad → op een factuur als kost in een voorraadpost
//      (bv. "300 sleutelringen" als kost): hoort het als artikel in voorraad?
import { berekenVoorraadlijst } from './voorraadlijst.js';
import { verdachtePrijzen } from './filamentcatalogus.js';
import { DomeinFout } from './hulp.js';
import { maakArtikel, lijktOpenTeGaan } from './artikelen.js';
import { boekIn } from './voorraad.js';
import { werkPrijzenBij } from './aankopen.js';
import { logGebeurtenis } from './historiek.js';

const r2 = v => Math.round((v || 0) * 100) / 100;
const r4 = v => Math.round(v * 10000) / 10000;

// Zelfde voorwaarden als controle 5 hieronder: enkel regels die daar staan.
const KOSTREGEL_IN_VOORRAADPOST = `FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id JOIN aankoop_categorieen c ON c.id = r.categorie_id
    LEFT JOIN leveranciers l ON l.id = a.leverancier_id
    WHERE r.artikel_id IS NULL AND r.plaatshouder_materiaal_id IS NULL AND c.telt_als = 'voorraad' AND c.sleutel <> 'filament'
      AND a.geannuleerd_op IS NULL AND a.besteld_op IS NOT NULL`;

export function startoverzicht(db, { datum = null, open_pct = 50 } = {}) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(datum || '') ? datum : new Date().toISOString().slice(0, 10);
  const l = berekenVoorraadlijst(db, { datum: d, open_pct });
  const uitFactuur = db.prepare(`SELECT COUNT(*) n FROM voorraad_partijen WHERE artikel_id = ? AND aantal_resterend > 0 AND aankoop_regel_id IS NULL`);
  // post en inventaris komen uit de voorraadlijst (zelfde regels als voor de boekhouder)
  const regels = l.regels.map(r => ({ ...r, post: r.categorie === 'geen' ? 'Zonder post' : r.categorie_naam, zonder_post: r.categorie === 'geen', niet_uit_factuur: uitFactuur.get(r.artikel_id).n > 0 }));
  const posten = new Map();
  for (const r of regels) {
    const p = posten.get(r.post) || { naam: r.post, artikelen: 0, waarde: 0, zonder_prijs: 0, inventaris: true, op_lijst: false };
    p.inventaris = p.inventaris && !!r.inventaris; p.op_lijst = p.op_lijst || r.meegeteld;
    p.artikelen += 1; p.waarde = r2(p.waarde + r.waarde); if (r.prijs == null || r.zonder_prijs) p.zonder_prijs += 1;
    posten.set(r.post, p);
  }

  // verdachte prijs per kg (filament in voorraad)
  const filament = db.prepare(`SELECT a.id, a.rol_g, COALESCE(a.rol_g, t.rolgewicht_g) rolgewicht FROM artikelen a JOIN filament_types t ON t.id = a.filament_type_id WHERE a.type = 'filament'`).all();
  const inVoorraad = new Map(regels.filter(r => r.type === 'filament').map(r => [r.artikel_id, r.omschrijving]));
  const verdacht = verdachtePrijzen(db, filament.filter(a => inVoorraad.has(a.id)).map(a => ({ ...a, weergave: inVoorraad.get(a.id) })));

  // gekocht als kost in een voorraadpost, zonder artikel
  const gekochtNiet = db.prepare(`SELECT r.id, r.aankoop_id, a.nummer, a.datum, l.naam AS leverancier, r.omschrijving, r.aantal,
      ROUND(r.aantal * COALESCE(r.prijs_per_eenheid, 0), 2) AS bedrag, r.prijs_per_eenheid, c.naam AS post
    ${KOSTREGEL_IN_VOORRAADPOST}
    ORDER BY a.datum DESC, r.id`).all();

  const controles = {
    geen_prijs: regels.filter(r => r.prijs == null || r.zonder_prijs).map(r => ({ artikel_id: r.artikel_id, omschrijving: r.omschrijving, post: r.post, aantal: r.zonder_prijs || r.aantal, eenheid: r.eenheid })),
    verdachte_prijs: verdacht.map(v => ({ artikel_id: v.id, omschrijving: v.weergave, te_laag: v.te_laag, per_kg: v.partijen.map(p => p.per_kg), partijen: v.partijen.map(p => p.id) })),
    zonder_post: regels.filter(r => r.zonder_post).map(r => ({ artikel_id: r.artikel_id, omschrijving: r.omschrijving })),
    niet_uit_factuur: regels.filter(r => r.niet_uit_factuur && r.prijs != null).map(r => ({ artikel_id: r.artikel_id, omschrijving: r.omschrijving, post: r.post, prijs: r.prijs })),
    gekocht_niet_in_voorraad: gekochtNiet,
  };
  const open = controles.geen_prijs.length + controles.verdachte_prijs.length + controles.zonder_post.length;
  return {
    datum: d, open_pct: l.open_pct, totaal: r2(regels.reduce((t, r) => t + r.waarde, 0)),
    // 24-12: voorraad voor de boekhouder (op de voorraadlijst) ↔ inventaris (gereedschap, bureau, …: enkel voor jezelf)
    totaal_lijst: l.totaal, totaal_inventaris: r2(regels.filter(r => !r.meegeteld).reduce((t, r) => t + r.waarde, 0)),
    posten: [...posten.values()].sort((a, b) => (a.naam === 'Filament' ? -1 : b.naam === 'Filament' ? 1 : a.naam === 'Zonder post' ? 1 : b.naam === 'Zonder post' ? -1 : b.waarde - a.waarde)),
    regels, controles, nog_te_doen: open, klaar: open === 0,
  };
}

// 31-12: een kostregel omzetten naar een artikel (startoverzicht, controle 5,
// én bij elke kostregel van een aankoop). Per regel:
// - een artikel met de omschrijving van de factuur (bestaat er al een artikel
//   met die naam, dan dat), zonder eigen categorie: de post volgt uit de
//   aankoopcategorie van de regel;
// - de regel aan dat artikel koppelen (van kost naar artikel);
// - is de aankoop besteld/ingeboekt: het gekochte aantal als partij inboeken op
//   de factuurdatum, aan de prijs van de factuur (per stuk bij verpakkingen),
//   zodat het meteen meetelt. Bij een concept gebeurt dat bij het ontvangen.
// Wat er intussen verbruikt is, zet de voorraadtelling recht.
// De oproeper zet er een transactie rond (alles of niets).
const KOSTREGEL = `FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id
    WHERE r.artikel_id IS NULL AND r.plaatshouder_materiaal_id IS NULL AND a.geannuleerd_op IS NULL`;

function zetOm(db, r, bron) {
  const naam = String(r.omschrijving || '').replace(/\s+/g, ' ').trim();
  if (!naam) throw new DomeinFout(`Een regel van ${r.nummer} heeft geen omschrijving`);
  const bestaand = db.prepare(`SELECT id, type FROM artikelen WHERE naam = ? COLLATE NOCASE AND type <> 'filament'`).get(naam);
  if (bestaand && bestaand.type !== 'artikel') throw new DomeinFout(`"${naam}" bestaat al als dienst. Hernoem die of de regel eerst.`);
  const artikelId = bestaand ? bestaand.id : maakArtikel(db, {
    type: 'artikel', wordt_gekocht: 1, wordt_verkocht: 0, zelf_geprint: 0, categorie_id: null, naam,
    filament_type_id: null, kleur_id: null, rol_g: null, eenheid: 'stuks',
    verkoopprijs: null, inkoopprijs: null, marge_pct: null, productieprijs: null, vaste_prijs: 0,
    min_voorraad: null, max_voorraad: null, locatie: null, notities: null, boekhouding: null,
    open_bijhouden: lijktOpenTeGaan(naam) ? 1 : 0,
  }, `Aangemaakt uit een kostregel van ${r.nummer} (${bron})`);
  db.prepare('UPDATE aankoop_regels SET artikel_id = ?, kost_soort = NULL WHERE id = ?').run(artikelId, r.id);
  const f = r.per_verpakking > 0 ? r.per_verpakking : 1;
  const aantal = r4(r.aantal * f);
  const ingeboekt = !!r.besteld_op;
  if (ingeboekt) {
    const prijs = r.prijs_per_eenheid == null ? null : r4(r.prijs_per_eenheid / f);
    boekIn(db, { artikelId, aantal, prijs, datum: /^\d{4}-\d{2}-\d{2}$/.test(r.datum || '') ? r.datum : null,
      reden: 'ontvangst', aankoopRegelId: r.id, bronType: 'aankoop', bronId: r.aankoop_id, notitie: `${r.nummer} (van kost naar voorraad)` });
    if (r.leverancier_id) werkPrijzenBij(db, artikelId, r.leverancier_id, r.prijs_per_eenheid, f);
    logGebeurtenis(db, 'artikel', artikelId, 'voorraad', `+${String(aantal).replace('.', ',')} uit ${r.nummer}: kostregel omgezet naar artikel`);
  }
  logGebeurtenis(db, 'aankoop', r.aankoop_id, 'gewijzigd', `Kostregel "${naam}" omgezet naar artikel${ingeboekt ? ' en in voorraad geboekt' : ''}`);
  return { regel_id: r.id, artikel_id: artikelId, naam, nieuw: !bestaand, aantal, ingeboekt };
}

// Startoverzicht: enkel regels die in controle 5 staan (voorraadpost, besteld).
export function artikelenUitKostregels(db, regelIds) {
  const ids = [...new Set((Array.isArray(regelIds) ? regelIds : []).map(Number))];
  if (!ids.length || ids.some(i => !Number.isInteger(i) || i <= 0)) throw new DomeinFout('Kies minstens één regel');
  const lees = db.prepare(`SELECT r.*, a.nummer, a.datum, a.leverancier_id, a.besteld_op ${KOSTREGEL_IN_VOORRAADPOST} AND r.id = ?`);
  return ids.map(id => {
    const r = lees.get(id);
    if (!r) throw new DomeinFout('Een gekozen regel staat niet (meer) in de lijst. Vernieuw de pagina en probeer opnieuw.');
    return zetOm(db, r, 'startoverzicht');
  });
}

// Aankoop: om het even welke kostregel van die aankoop (elke categorie).
export function kostregelNaarArtikel(db, aankoopId, regelId) {
  const r = db.prepare(`SELECT r.*, a.nummer, a.datum, a.leverancier_id, a.besteld_op ${KOSTREGEL} AND r.id = ? AND r.aankoop_id = ?`).get(Number(regelId), Number(aankoopId));
  if (!r) throw new DomeinFout('Deze regel is geen kostregel (meer) van deze aankoop, of de aankoop is geannuleerd.');
  return zetOm(db, r, 'aankoop');
}
