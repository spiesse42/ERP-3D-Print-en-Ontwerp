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
import { categoriePaden } from './artikelen.js';

const r2 = v => Math.round((v || 0) * 100) / 100;

export function startoverzicht(db, { datum = null, open_pct = 50 } = {}) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(datum || '') ? datum : new Date().toISOString().slice(0, 10);
  const l = berekenVoorraadlijst(db, { datum: d, open_pct });
  const paden = categoriePaden(db);
  const aankoopPost = db.prepare(`SELECT c.id, c.naam, COUNT(*) n FROM aankoop_regels r JOIN aankoop_categorieen c ON c.id = r.categorie_id
    WHERE r.artikel_id = ? GROUP BY c.id ORDER BY n DESC LIMIT 1`);
  const artikel = db.prepare('SELECT categorie_id FROM artikelen WHERE id = ?');
  const uitFactuur = db.prepare(`SELECT COUNT(*) n FROM voorraad_partijen WHERE artikel_id = ? AND aantal_resterend > 0 AND aankoop_regel_id IS NULL`);

  const regels = l.regels.map(r => {
    let post = 'Filament', zonderPost = false;
    if (r.type !== 'filament') {
      const ap = aankoopPost.get(r.artikel_id);
      const cat = artikel.get(r.artikel_id)?.categorie_id;
      post = ap?.naam || (cat ? paden.get(cat) : null) || 'Zonder post';
      zonderPost = !ap && !cat;
    }
    return { ...r, post, zonder_post: zonderPost, niet_uit_factuur: uitFactuur.get(r.artikel_id).n > 0 };
  });
  const posten = new Map();
  for (const r of regels) {
    const p = posten.get(r.post) || { naam: r.post, artikelen: 0, waarde: 0, zonder_prijs: 0 };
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
    FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id JOIN aankoop_categorieen c ON c.id = r.categorie_id
    LEFT JOIN leveranciers l ON l.id = a.leverancier_id
    WHERE r.artikel_id IS NULL AND r.plaatshouder_materiaal_id IS NULL AND c.telt_als = 'voorraad' AND c.sleutel <> 'filament'
      AND a.geannuleerd_op IS NULL AND a.besteld_op IS NOT NULL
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
    posten: [...posten.values()].sort((a, b) => (a.naam === 'Filament' ? -1 : b.naam === 'Filament' ? 1 : a.naam === 'Zonder post' ? 1 : b.naam === 'Zonder post' ? -1 : b.waarde - a.waarde)),
    regels, controles, nog_te_doen: open, klaar: open === 0,
  };
}
