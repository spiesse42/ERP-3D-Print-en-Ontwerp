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

// 10-12: het omgekeerde — een (te korte) run samenvoegen met de volgende run
// op dezelfde printer, bv. de extra run van 0-6 min die de wachter bij de
// start van een print aanmaakte (opwarmen/filament laden). De volgende run
// blijft bestaan (kan nog lopen) en begint voortaan bij deze run.
export const SAMENVOEG_MIN = 15;
export function volgendeRun(db, run) {
  return db.prepare(`SELECT * FROM printruns WHERE printer_id = ? AND id <> ? AND (gestart_op > ? OR (gestart_op = ? AND id > ?))
    ORDER BY gestart_op, id LIMIT 1`).get(run.printer_id, run.id, run.gestart_op, run.gestart_op, run.id) || null;
}
export function voegSamen(db, run) {
  if (!run.geeindigd_op || run.uitkomst === 'bezig') throw new DomeinFout('Een lopende run kan niet samengevoegd worden.');
  const v = volgendeRun(db, run);
  if (!v || Date.parse(v.gestart_op) - Date.parse(run.geeindigd_op) > SAMENVOEG_MIN * 60000)
    throw new DomeinFout(`Er is geen volgende run op deze printer die binnen ${SAMENVOEG_MIN} min na deze run start.`);
  for (const x of [run, v]) {
    if (x.printopdracht_id && db.prepare('SELECT voltooid_op FROM printopdrachten WHERE id = ?').get(x.printopdracht_id)?.voltooid_op)
      throw new DomeinFout('Een van beide runs hoort bij een bevestigde printopdracht. Heropen die eerst.');
  }
  const sleutel = x => (x.printopdracht_id ? `o${x.printopdracht_id}` : x.intern ? `i${x.intern}` : null);
  if (sleutel(run) && sleutel(v) && sleutel(run) !== sleutel(v)) throw new DomeinFout('Beide runs zijn anders gekoppeld: ontkoppel er eerst één.');
  const koppel = sleutel(v) ? v : run;
  const loopt = v.uitkomst === 'bezig';
  const kwh = loopt ? null : (run.kwh != null && v.kwh != null ? Math.round((run.kwh + v.kwh) * 10000) / 10000 : null);
  const onvolledig = run.onvolledig || (!loopt && (v.onvolledig || kwh == null)) ? 1 : 0;
  db.prepare(`UPDATE printruns SET gestart_op = ?, kwh_start = ?, kwh = ?, onvolledig = ?, printopdracht_id = ?, intern = ?,
    bestand = COALESCE(bestand, ?), gewicht_g = COALESCE(gewicht_g, ?), foto = COALESCE(foto, ?) WHERE id = ?`)
    .run(run.gestart_op, run.kwh_start ?? null, kwh, onvolledig, koppel.printopdracht_id ?? null, koppel.intern ?? null,
      run.bestand, run.gewicht_g, run.foto, v.id);
  db.prepare('UPDATE wattmetingen SET run_id = ? WHERE run_id = ?').run(v.id, run.id);
  db.prepare('DELETE FROM printruns WHERE id = ?').run(run.id);
  return v.id;
}
