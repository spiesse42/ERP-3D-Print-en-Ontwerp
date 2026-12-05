// ═══════════════════════════════════════════════════════════════════════
// WINST PER FILAMENT (05-12) — Financiën → Filament
// ═══════════════════════════════════════════════════════════════════════
// Per filament (artikel) of prijsgroep: hoeveel kg er in de afgerekende
// klantopdrachten van dat jaar zat (gram van de printregels), wat de klant
// daarvoor betaalde (materiaal volgens de rekenmotor: verkoopprijs/kg of
// inkoop × opslag, plus faalfactor) en wat het jou kostte (inkoopprijs/kg).
// Prijzen en tarieven zoals ze NU staan: zo zie je waar je vandaag het meest
// verdient. Niet mee: filament van de klant, en regels met een vaste prijs
// (product, prijsafspraak, zelf ingevuld eindbedrag): daar wordt filament
// niet apart aangerekend.
import { leesRegelsVan, berekenDossier } from './dossiers.js';
import { kostPerKg } from '../productie/kost.js';

const r2 = x => Math.round(x * 100) / 100;
const r4 = x => Math.round(x * 10000) / 10000;

export function winstPerFilament(db, jaar) {
  const dossiers = db.prepare(`SELECT id, filament_inkoop, soort, klant_id FROM dossiers
    WHERE afgerekend_op IS NOT NULL AND soort = 'klant' AND substr(afgerekend_op, 1, 4) = ?`).all(String(jaar));
  const per = new Map();
  const overgeslagen = { klant: 0, vast: 0, fout: 0 };
  let dossiersMee = 0;
  for (const d of dossiers) {
    const regels = leesRegelsVan(db, d.id);
    if (!regels.some(r => r.type === 'printen')) continue;
    const b = berekenDossier(db, regels, 'schatting', null, d.filament_inkoop, d.soort, d.klant_id);
    let mee = false;
    regels.forEach((r, i) => {
      if (r.type !== 'printen' || !(r.materialen || []).length) return;
      if (r.filament_klant) { overgeslagen.klant++; return; }
      const rb = b.regels?.[i]?._berekend;
      if (!rb || rb.fout || !rb.detail) { overgeslagen.fout++; return; }
      if (rb.handmatig) { overgeslagen.vast++; return; }
      r.materialen.forEach((m, j) => {
        const det = rb.detail.materialen?.[j];
        const gram = Number(m.gram) || 0;
        if (!det || gram <= 0) return;
        const sleutel = m.artikel_id ? `a:${m.artikel_id}` : `p:${m.filament_type_id}`;
        if (!per.has(sleutel)) {
          const kg = kostPerKg(db, m);
          const hex = m.artikel_id ? db.prepare('SELECT k.hex FROM artikelen a LEFT JOIN filament_kleuren k ON k.id = a.kleur_id WHERE a.id = ?').get(m.artikel_id)?.hex : null;
          per.set(sleutel, { sleutel, naam: det.naam || '(onbekend)', kleur_hex: hex || null, prijsgroep: !m.artikel_id, inkoop_per_kg: kg, gram: 0, aangerekend: 0, dossiers: new Set() });
        }
        const x = per.get(sleutel);
        x.gram += gram; x.aangerekend += Number(det.kost) || 0; x.dossiers.add(d.id);
        mee = true;
      });
    });
    if (mee) dossiersMee++;
  }
  const rijen = [...per.values()].map(x => {
    const kg = x.gram / 1000;
    const inkoop = x.inkoop_per_kg == null ? null : kg * x.inkoop_per_kg;
    const winst = inkoop == null ? null : x.aangerekend - inkoop;
    return { sleutel: x.sleutel, naam: x.naam, kleur_hex: x.kleur_hex, prijsgroep: x.prijsgroep, dossiers: x.dossiers.size,
      kg: r4(kg), inkoop_per_kg: x.inkoop_per_kg == null ? null : r2(x.inkoop_per_kg), aangerekend_per_kg: kg > 0 ? r2(x.aangerekend / kg) : null,
      winst_per_kg: winst == null || kg <= 0 ? null : r2(winst / kg), aangerekend: r2(x.aangerekend), inkoop: inkoop == null ? null : r2(inkoop),
      winst: winst == null ? null : r2(winst), marge_pct: winst == null || !inkoop ? null : Math.round(winst / inkoop * 1000) / 10 };
  }).sort((a, b) => (b.winst ?? -1e9) - (a.winst ?? -1e9));
  const met = rijen.filter(x => x.winst != null);
  return {
    jaar: Number(jaar), dossiers: dossiersMee, rijen, overgeslagen,
    totaal: { kg: r4(rijen.reduce((t, x) => t + x.kg, 0)), aangerekend: r2(rijen.reduce((t, x) => t + x.aangerekend, 0)),
      inkoop: r2(met.reduce((t, x) => t + x.inkoop, 0)), winst: r2(met.reduce((t, x) => t + x.winst, 0)), zonder_inkoop: rijen.length - met.length },
  };
}
