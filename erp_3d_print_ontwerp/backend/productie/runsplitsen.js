// ═══════════════════════════════════════════════════════════════════════
// RUN SPLITSEN (08-12) — twee prints die als één run geregistreerd werden
// ═══════════════════════════════════════════════════════════════════════
// Gebeurt als de volgende print binnen het einde-uitstel (2 min) gestart
// werd. De run wordt gesplitst op het moment tussen de twee prints: deel 1
// = de bestaande run (blijft gekoppeld), deel 2 = een nieuwe run (manueel,
// te koppelen aan de juiste printopdracht). Wattmetingen gaan mee naar hun
// deel, kWh wordt verdeeld volgens die metingen (anders volgens de duur).
import { DomeinFout } from '../domein/hulp.js';
import { kwhUitMetingen } from './wachter.js';

const metingenVan = (db, id) => db.prepare('SELECT tijdstip, watt FROM wattmetingen WHERE run_id = ? ORDER BY tijdstip').all(id);

// Voorstel: de langste periode met laag verbruik (printer stil tussen twee
// prints) in het midden van de run; anders het midden.
export function splitsVoorstel(db, run) {
  if (!run.geeindigd_op) throw new DomeinFout('Een lopende run kan niet gesplitst worden.');
  const a = Date.parse(run.gestart_op), b = Date.parse(run.geeindigd_op);
  const m = metingenVan(db, run.id).map(x => ({ t: Date.parse(x.tijdstip), w: x.watt })).filter(x => x.t > a + (b - a) * 0.1 && x.t < b - (b - a) * 0.1);
  if (m.length >= 10) {
    const gesorteerd = m.map(x => x.w).sort((x, y) => x - y);
    const mediaan = gesorteerd[Math.floor(gesorteerd.length / 2)];
    const drempel = Math.max(15, mediaan * 0.25);
    let best = null, begin = null;
    m.forEach((x, i) => {
      const laag = x.w < drempel;
      if (laag && begin == null) begin = i;
      if ((!laag || i === m.length - 1) && begin != null) {
        const eind = laag ? i : i - 1;
        const duur = m[eind].t - m[begin].t;
        if (!best || duur > best.duur) best = { van: m[begin].t, tot: m[eind].t, duur };
        begin = null;
      }
    });
    if (best && best.duur >= 60e3) {
      return { eind1: new Date(best.van).toISOString(), start2: new Date(best.tot).toISOString(), bron: 'verbruik',
        uitleg: `De printer verbruikte ${Math.round(best.duur / 60000)} min weinig stroom (onder ${Math.round(drempel)} W): daar zat de wissel tussen de twee prints.` };
    }
  }
  const midden = new Date((a + b) / 2).toISOString();
  return { eind1: midden, start2: midden, bron: 'midden', uitleg: 'Geen duidelijke pauze in het verbruik gevonden: voorstel = het midden van de run. Pas het tijdstip aan als je het beter weet.' };
}

export function splitsRun(db, run, { eind1, start2 }) {
  if (!run.geeindigd_op || run.uitkomst === 'bezig') throw new DomeinFout('Een lopende run kan niet gesplitst worden.');
  if (run.printopdracht_id && db.prepare('SELECT voltooid_op FROM printopdrachten WHERE id = ?').get(run.printopdracht_id)?.voltooid_op)
    throw new DomeinFout('Deze run hoort bij een bevestigde printopdracht. Heropen die eerst.');
  const a = Date.parse(run.gestart_op), b = Date.parse(run.geeindigd_op);
  const e1 = Date.parse(eind1 || ''), s2 = Date.parse(start2 || eind1 || '');
  if (!Number.isFinite(e1) || !Number.isFinite(s2)) throw new DomeinFout('Vul het tijdstip in waarop de eerste print eindigde.');
  if (!(e1 > a && s2 >= e1 && s2 < b)) throw new DomeinFout('Het tijdstip moet tussen de start en het einde van de run liggen.');
  const E1 = new Date(e1).toISOString(), S2 = new Date(s2).toISOString();
  const totaal = run.kwh;
  // nieuwe run (deel 2)
  const id = Number(db.prepare(`INSERT INTO printruns (printer_id, gestart_op, geeindigd_op, uitkomst, bestand, kwh, gewicht_g, bron, onvolledig)
    VALUES (?,?,?,?,?,?,?, 'manueel', ?)`).run(run.printer_id, S2, run.geeindigd_op, run.uitkomst, run.bestand, null, run.gewicht_g, run.onvolledig || 0).lastInsertRowid);
  db.prepare('UPDATE wattmetingen SET run_id = ? WHERE run_id = ? AND tijdstip >= ?').run(id, run.id, S2);
  const pauze = db.prepare('SELECT tijdstip, watt FROM wattmetingen WHERE run_id = ? AND tijdstip > ? ORDER BY tijdstip').all(run.id, E1);
  db.prepare('DELETE FROM wattmetingen WHERE run_id = ? AND tijdstip > ?').run(run.id, E1);
  db.prepare('UPDATE printruns SET geeindigd_op = ?, kwh_eind = NULL WHERE id = ?').run(E1, run.id);
  // kWh verdelen
  let k1 = kwhUitMetingen(db, run.id), k2 = kwhUitMetingen(db, id);
  let kp = 0;
  for (let i = 1; i < pauze.length; i++) kp += (pauze[i].watt + pauze[i - 1].watt) / 2 * Math.min((Date.parse(pauze[i].tijdstip) - Date.parse(pauze[i - 1].tijdstip)) / 1000, 120) / 3.6e6;
  if (totaal != null) {
    if (k1 + k2 > 0) { const f = totaal / (k1 + k2 + kp); k1 *= f; k2 *= f; }
    else { const d1 = e1 - a, d2 = b - s2; k1 = totaal * d1 / (d1 + d2); k2 = totaal * d2 / (d1 + d2); }
  } else if (!(k1 + k2 > 0)) { k1 = null; k2 = null; }
  const r4 = x => (x == null ? null : Math.round(x * 10000) / 10000);
  db.prepare('UPDATE printruns SET kwh = ? WHERE id = ?').run(r4(k1), run.id);
  db.prepare('UPDATE printruns SET kwh = ? WHERE id = ?').run(r4(k2), id);
  return id;
}
