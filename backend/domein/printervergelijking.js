// ═══════════════════════════════════════════════════════════════════════
// GEPLAND ↔ GEMETEN PER PRINTER (05-12) — Financiën → Printers
// ═══════════════════════════════════════════════════════════════════════
// Over de voltooide printopdrachten van een jaar: wat de schatting vooraf
// zei (printtijd en gram uit de gcode, kWh = ingesteld verbruik × tijd) en
// wat de printer echt deed. Elke grootheid enkel over de opdrachten waar
// zowel schatting als meting gekend zijn (anders vergelijk je appels met
// peren). Daaruit: het gemiddeld gemeten verbruik (watt) tegenover het
// ingestelde, als voorstel om Instellingen → Printers bij te stellen.
import { leesOpdrachten } from '../productie/opdrachten.js';

const r2 = x => Math.round(x * 100) / 100;
const pct = (g, s) => (s > 0 ? Math.round((g - s) / s * 1000) / 10 : null);

export function printerVergelijking(db, jaar) {
  const ops = leesOpdrachten(db, {}).filter(o => o.voltooid_op && String(o.voltooid_op).slice(0, 4) === String(jaar) && o.vergelijking);
  const per = new Map();
  for (const o of ops) {
    if (!per.has(o.printer_id)) per.set(o.printer_id, { printer_id: o.printer_id, printer: o.printer, opdrachten: 0,
      uren: { geschat: 0, gemeten: 0, n: 0 }, kwh: { geschat: 0, gemeten: 0, n: 0, gemeten_uren: 0 }, gram: { geschat: 0, gemeten: 0, n: 0 }, kost: { geschat: 0, gemeten: 0, n: 0 },
      mislukt: { runs: 0, kost: 0 } });
    const x = per.get(o.printer_id), v = o.vergelijking;
    x.opdrachten++;
    if (v.geschat.uren > 0) { x.uren.geschat += v.geschat.uren; x.uren.gemeten += v.gemeten.uren; x.uren.n++; }
    if (v.geschat.kwh > 0 && v.gemeten.kwh != null) { x.kwh.geschat += v.geschat.kwh; x.kwh.gemeten += v.gemeten.kwh; x.kwh.gemeten_uren += v.gemeten.uren; x.kwh.n++; }
    if (v.geschat.gram > 0 && v.gemeten.gram != null) { x.gram.geschat += v.geschat.gram; x.gram.gemeten += v.gemeten.gram; x.gram.n++; }
    if (v.geschat.kost > 0 && v.gemeten.kost != null) { x.kost.geschat += v.geschat.kost; x.kost.gemeten += v.gemeten.kost; x.kost.n++; }
    if (v.mislukt) { x.mislukt.runs += v.mislukt.runs; x.mislukt.kost += v.mislukt.kost; }
  }
  const watt = db.prepare('SELECT verbruik_watt FROM printers WHERE id = ?');
  const rijen = [...per.values()].map(x => {
    const ingesteld = watt.get(x.printer_id)?.verbruik_watt ?? null;
    const gemetenW = x.kwh.gemeten_uren > 0 ? Math.round(x.kwh.gemeten / x.kwh.gemeten_uren * 1000) : null;
    const maak = (g, d = 2) => ({ geschat: Math.round(g.geschat * 10 ** d) / 10 ** d, gemeten: Math.round(g.gemeten * 10 ** d) / 10 ** d, opdrachten: g.n, verschil_pct: g.n ? pct(g.gemeten, g.geschat) : null });
    return {
      printer_id: x.printer_id, printer: x.printer, opdrachten: x.opdrachten,
      uren: maak(x.uren), kwh: maak(x.kwh, 3), gram: maak(x.gram, 1), kost: maak(x.kost),
      watt: { ingesteld, gemeten: gemetenW, voorstel: gemetenW != null && ingesteld != null && Math.abs(gemetenW - ingesteld) / ingesteld > 0.1 ? gemetenW : null },
      mislukt: { runs: x.mislukt.runs, kost: r2(x.mislukt.kost) },
    };
  }).sort((a, b) => String(a.printer).localeCompare(String(b.printer), 'nl'));
  return { jaar: Number(jaar), opdrachten: ops.length, rijen };
}
