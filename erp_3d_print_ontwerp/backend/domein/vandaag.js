// ═══════════════════════════════════════════════════════════════════════
// VANDAAG (24-12): wat er nu te doen is, op één plek (startscherm)
// ═══════════════════════════════════════════════════════════════════════
// Bundelt wat al elders berekend wordt; niets nieuws om bij te houden.
// - printen: open printopdrachten per printer (+ filamenttekort)
// - runs te koppelen
// - offertes zonder antwoord (≥ 7 dagen = opvolgen), nieuwe dossiers
// - klaar om te leveren / af te rekenen, afgerekend maar niet geleverd
// - onbetaalde facturen (vervallen apart)
// - webshopbestellingen en facturen in de inleeswachtrij
import { leesDossiers } from './dossiers.js';
import { opvolging } from './financien.js';
import { leesBestellingen } from './webshopbestellingen.js';
import { filamentTekorten } from './filamentnodig.js';

export const OFFERTE_OPVOLGEN_DAGEN = 7;
const tijd = t => Date.parse(String(t).length > 10 ? `${String(t).replace(' ', 'T')}Z` : String(t));
const dagenSinds = t => (t ? Math.max(0, Math.floor((Date.now() - tijd(t)) / 864e5)) : null);
const kort = d => ({ id: d.id, nummer: d.nummer, titel: d.titel, klant: d.klant, klant_id: d.klant_id, fase: d.fase });

export function vandaag(db) {
  const dossiers = leesDossiers(db);
  const klant = dossiers.filter(d => d.soort === 'klant');
  const offerteOp = db.prepare('SELECT MAX(verstuurd_op) t FROM offertes WHERE dossier_id = ? AND verstuurd_op IS NOT NULL');
  const offertes = klant.filter(d => d.fase === 'offerte')
    .map(d => { const t = offerteOp.get(d.id).t; return { ...kort(d), verstuurd_op: t, dagen: dagenSinds(t) }; })
    .sort((a, b) => (b.dagen ?? 0) - (a.dagen ?? 0));
  const nieuw = klant.filter(d => d.fase === 'nieuw').map(d => ({ ...kort(d), dagen: dagenSinds(d.aangemaakt_op) }));
  const opv = opvolging(db, () => leesDossiers(db, { archief: 'alle' }));

  const printers = db.prepare(`SELECT p.id, p.naam,
      (SELECT COUNT(*) FROM printopdrachten o WHERE o.printer_id = p.id AND o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL) AS open,
      (SELECT o.naam FROM printopdrachten o WHERE o.printer_id = p.id AND o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL ORDER BY o.volgorde, o.id LIMIT 1) AS eerste,
      (SELECT COUNT(*) FROM printruns r WHERE r.printer_id = p.id AND r.printopdracht_id IS NULL AND r.intern IS NULL) AS te_koppelen
    FROM printers p WHERE COALESCE(p.actief, 1) = 1 ORDER BY p.id`).all().filter(p => p.open || p.te_koppelen);

  let webshop = 0;
  try { webshop = leesBestellingen(db).filter(b => !b.afgehandeld_op && !b.verkoop_id).length; } catch { /* geen webshop */ }
  const wachtrij = db.prepare(`SELECT
      SUM(status = 'klaar') AS te_bekijken, SUM(status = 'fout') AS mislukt,
      SUM(status IN ('wacht', 'bezig')) AS bezig, SUM(status = 'wacht' AND volgende_poging IS NOT NULL) AS gepauzeerd
    FROM inlees_wachtrij WHERE status <> 'afgehandeld'`).get();

  return {
    printers,
    filament_tekort: filamentTekorten(db).map(x => ({ artikel_id: x.artikel_id, naam: x.naam, tekort_g: x.tekort_g, rollen_bij: x.rollen_bij, besteld_rollen: x.besteld_rollen })),
    offertes, offerte_opvolgen_dagen: OFFERTE_OPVOLGEN_DAGEN, nieuw,
    te_afrekenen: opv.te_afrekenen, te_leveren: opv.te_leveren.map(d => ({ id: d.id, nummer: d.nummer, titel: d.titel, klant: d.klant, klant_id: d.klant_id, dagen: d.dagen })),
    onbetaald: opv.onbetaald.map(d => ({ id: d.id, verkoop_id: d.verkoop_id ?? null, nummer: d.afgerekend_nummer || d.nummer, titel: d.titel, klant: d.klant, klant_id: d.klant_id, bedrag: d.afgerekend_bedrag, dagen: d.dagen_open, vervallen: d.vervallen })),
    webshop,
    facturen: { te_bekijken: wachtrij.te_bekijken || 0, mislukt: wachtrij.mislukt || 0, bezig: wachtrij.bezig || 0, gepauzeerd: wachtrij.gepauzeerd || 0 },
  };
}
