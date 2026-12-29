// Verrijken + berekenen: zet regels met id's (printer_id, filament, artikel_id)
// om naar wat de zuivere rekenmotor nodig heeft (prijzen, tarieven, printer).
// Eén plaats, gebruikt door POST /api/bereken en straks door dossiers (stap 5).
import { getTarieven } from './hulp.js';
import { bereken } from './rekenmotor.js';
import { kostPerKg, telOpbouw } from '../productie/kost.js';
import { leesOnderdelen, regelOnderdelen } from './onderdelen.js';
import { afsprakenVan } from './klantprijzen.js';

// Voorbereide opdrachten per databank hergebruiken (29-09): de dossierlijst
// rekent elk dossier door; opnieuw voorbereiden per regel kostte het meest.
const cache = new WeakMap();
function sql(db) {
  let s = cache.get(db);
  if (!s) {
    s = {
      filament: db.prepare(`SELECT ft.id, m.naam || ' ' || mat.naam || ' · ' || k.naam AS naam, ft.verkoopprijs_per_kg
        FROM artikelen a JOIN filament_types ft ON ft.id = a.filament_type_id
        JOIN filament_merken m ON m.id = ft.merk_id JOIN filament_materialen mat ON mat.id = ft.materiaal_id
        JOIN filament_kleuren k ON k.id = a.kleur_id WHERE a.id = ? AND a.type = 'filament'`),
      groep: db.prepare(`SELECT ft.id, m.naam || ' ' || mat.naam AS naam, ft.verkoopprijs_per_kg FROM filament_types ft
        JOIN filament_merken m ON m.id = ft.merk_id JOIN filament_materialen mat ON mat.id = ft.materiaal_id WHERE ft.id = ?`),
      printer: db.prepare('SELECT id, naam, machine_per_uur, verbruik_watt, slijtage_per_print, actief FROM printers WHERE id = ?'),
      artikel: db.prepare('SELECT id, type, naam, verkoopprijs, wordt_verkocht, wordt_gekocht, vaste_prijs, inkoopprijs FROM artikelen WHERE id = ?'),
      // 29-12: gekocht (niet verkocht) artikel in een dossier → inkoopprijs: gemiddelde van de voorraad, anders de laatste aankoop
      inkoopRest: db.prepare(`SELECT SUM(aantal_resterend * prijs_per_eenheid) / SUM(aantal_resterend) p FROM voorraad_partijen
        WHERE artikel_id = ? AND aantal_resterend > 0 AND prijs_per_eenheid IS NOT NULL`),
      inkoopLaatst: db.prepare(`SELECT prijs_per_eenheid p FROM voorraad_partijen WHERE artikel_id = ? AND prijs_per_eenheid IS NOT NULL ORDER BY ontvangen_op DESC, id DESC LIMIT 1`),
    };
    cache.set(db, s);
  }
  return s;
}

function prijsgroep(db, { filament_type_id, artikel_id }) {
  if (artikel_id) return sql(db).filament.get(artikel_id);
  if (filament_type_id) return sql(db).groep.get(filament_type_id);
  return null;
}

// filamentInkoop (04-10, familie & vrienden): het filament aan de INKOOPprijs
// per kg (gemiddelde van de rollen in voorraad, anders de laatste aankoop —
// dezelfde prijs als de productiekost) i.p.v. de verkoopprijs van de prijsgroep.
// onderdelen (24-10): een printregel uit een product (artikel_id) krijgt de
// onderdelen per stuk van dat product mee (sleutelring, zakje…), aan
// inkoopprijs. Niet in een voorraaddossier: daar gaan ze pas bij de verkoop af.
// klantId (29-10): prijsafspraken van die klant → regel.afspraak (prijs per stuk)
export function verrijk(db, regels, { filamentInkoop = false, onderdelen = true, klantId = null } = {}) {
  const q = sql(db);
  const afspraken = afsprakenVan(db, klantId);
  const metAfspraak = r => (r?.artikel_id && afspraken.has(Number(r.artikel_id)) ? { afspraak: afspraken.get(Number(r.artikel_id)) } : {});
  // 30-10: printregel uit een product in een klantdossier → de verkoopprijs
  // van dat product (= webshopprijs) per stuk; de andere platen van een
  // product uit meerdere platen zitten daarin (0). Prijsafspraak en een zelf
  // ingevuld eindbedrag gaan voor.
  const productPrijs = r => {
    const a = r.artikel_id || r.plaat_van ? q.artikel.get(r.artikel_id || r.plaat_van) : null;
    if (!a || a.type !== 'artikel' || !a.wordt_verkocht || !(Number(a.verkoopprijs) > 0)) return {};
    return { productprijs: r.artikel_id ? Number(a.verkoopprijs) : 0 };
  };
  return (Array.isArray(regels) ? regels : []).map(r => {
    if (r?.type === 'printen') {
      const printer = r.printer_id ? q.printer.get(r.printer_id) ?? null : null;
      const materialen = (Array.isArray(r.materialen) ? r.materialen : []).map(m => {
        const pg = prijsgroep(db, m);
        // 01-12: filament van de klant: naam en gram blijven, prijs 0
        if (r.filament_klant) return { ...m, naam: pg?.naam ?? m.naam ?? null, prijs_per_kg: 0, inkoop_per_kg: 0, klant: true };
        if (filamentInkoop) {
          const kg = pg ? kostPerKg(db, m) : null;
          return { ...m, naam: pg?.naam ?? m.naam ?? null, prijs_per_kg: kg == null ? null : Math.round(kg * 100) / 100, prijs_bron: 'inkoop' };
        }
        const ink = pg ? kostPerKg(db, m) : null;   // 08-10: voor "inkoop × opslag"
        return { ...m, naam: pg?.naam ?? m.naam ?? null, prijs_per_kg: pg ? pg.verkoopprijs_per_kg : null, inkoop_per_kg: ink == null ? null : Math.round(ink * 100) / 100 };
      });
      const delen = onderdelen ? [...(r.artikel_id ? leesOnderdelen(db, r.artikel_id).map(o => ({ naam: o.naam, aantal: o.aantal, prijs: o.prijs })) : []),
        // 21-11: onderdelen op de regel zelf (sleutelring…)
        ...regelOnderdelen(db, r.onderdelen).map(o => ({ naam: o.naam, aantal: o.aantal, prijs: o.prijs }))] : [];
      return { ...r, printer, materialen, onderdelen: delen, ...metAfspraak(r), ...(onderdelen ? productPrijs(r) : {}) };
    }
    if (r?.type === 'artikel') {
      const a = r.artikel_id ? q.artikel.get(r.artikel_id) : null;
      // 29-12: een gekocht onderdeel (uit een factuur, niet als verkoopartikel aangeduid) aan inkoopprijs, zonder marge
      if (a && a.type === 'artikel' && !a.wordt_verkocht && a.wordt_gekocht) {
        const ink = q.inkoopRest.get(a.id)?.p ?? q.inkoopLaatst.get(a.id)?.p ?? a.inkoopprijs ?? null;
        return { ...r, naam: a.naam, prijs: ink == null ? null : Math.round(ink * 100) / 100, vaste_prijs: false, prijs_bron: 'inkoop', ...metAfspraak(r) };
      }
      if (!a || a.type === 'filament' || !a.wordt_verkocht) return { ...r, naam: a?.naam ?? r.naam, prijs: null, vaste_prijs: false };
      return { ...r, naam: a.naam, prijs: a.verkoopprijs, vaste_prijs: !!a.vaste_prijs, ...metAfspraak(r) };
    }
    return r;
  });
}

// opties.tarieven: al opgehaald (de dossierlijst haalt ze één keer op)
export function berekenMetDb(db, regels, { tarieven = null, filamentInkoop = false, onderdelen = true, klantId = null, ...opties } = {}) {
  const t = tarieven || getTarieven(db);
  const verrijkt = verrijk(db, regels, { filamentInkoop, onderdelen, klantId });
  const uit = bereken(verrijkt, t, opties);
  voegKostToe(db, uit, regels, t);
  // 08-10: ter vergelijking wat de OUDE berekening (getrapte marge) gaf
  if (uit.model === 'printuur' && opties.vergelijk !== false) {
    const oud = bereken(verrijkt, t, { ...opties, model: 'oud' });
    uit.oud = { totaal: oud.totaal, regels: oud.regels.map(r => r._berekend?.eindbedrag ?? null) };
    uit.regels.forEach((r, i) => { if (r._berekend && !r._berekend.fout) r._berekend.oud = uit.oud.regels[i]; });
  }
  return uit;
}

// ── PRODUCTIEKOST per printregel (08-10, intern) ─────────────────────────
// Wat de print JOU kost: filament aan inkoopprijs (zonder faalfactor, zoals
// de gemeten productiekost), energie, machine en BMCU uit de rekenmotor
// (die rekenen zonder marge). Arbeid apart. Winst = eindbedrag − kost.
function voegKostToe(db, uit, regels, t) {
  const r4 = v => Math.round(v * 10000) / 10000;
  const kwhPrijs = Number(t?.kwh_prijs) || 0;
  const delen = [];
  let kost = 0, arbeid = 0, bedrag = 0, delenTot = 0, onvolledig = false, n = 0;
  uit.regels.forEach((r, i) => {
    const b = r._berekend;
    if (r.type !== 'printen' || !b || b.fout || !b.detail) return;
    const ontbreekt = [];
    let filament = 0, gramTot = 0;
    const filamenten = [];
    (regels[i]?.materialen || []).forEach((m, j) => {
      const gram = Number(String(m.gram ?? '').replace(',', '.')) || 0;
      if (!gram || !(m.artikel_id || m.filament_type_id)) return;
      const kg = regels[i]?.filament_klant ? 0 : kostPerKg(db, m);   // 01-12: filament van de klant
      const f = kg == null ? 0 : gram / 1000 * kg;
      gramTot += gram;
      if (kg == null) ontbreekt.push('inkoopprijs filament'); else filament += f;
      filamenten.push({ naam: r.materialen?.[j]?.naam || '(onbekend)', gram, kost: r4(f) });
    });
    const d = b.detail;
    const k = filament + d.energie + d.machine + d.bmcu;
    const a = Number(String(r.aantal ?? 1).replace(',', '.')) || 1;
    // onderdelen (24-10): kost voor jou, maar geen printkost (apart, zoals arbeid)
    const ond = d.onderdelen || 0;
    b.kost = { filament: r4(filament), energie: r4(d.energie), machine: r4(d.machine), bmcu: r4(d.bmcu), kost: r4(k), arbeid: r4(d.arbeid), onderdelen: r4(ond),
      per_stuk: r4(k / a), winst: r4(b.eindbedrag - k - ond), winst_na_arbeid: r4(b.eindbedrag - k - ond - d.arbeid),
      gram: r4(gramTot), kwh: kwhPrijs > 0 ? r4(d.energie / kwhPrijs) : null, uren: r4(d.uren), runs: d.platen || 1,
      arbeid_min: r4((d.voorbereiding_min || 0) + (d.nabewerking_min || 0)), filamenten,
      onvolledig: ontbreekt.length > 0, ontbreekt };
    delen.push(b.kost);
    kost += k; arbeid += d.arbeid; bedrag += b.eindbedrag; delenTot += ond; onvolledig ||= ontbreekt.length > 0; n++;
  });
  // 15-10: kostenopbouw over alle printregels samen (filament per soort,
  // stroom in kWh, machine, BMCU, arbeid), zoals per regel
  uit.productiekost = n ? { kost: r4(kost), arbeid: r4(arbeid), onderdelen: r4(delenTot), bedrag: r4(bedrag), winst: r4(bedrag - kost - delenTot), winst_na_arbeid: r4(bedrag - kost - delenTot - arbeid), onvolledig,
    opbouw: telOpbouw(delen) } : null;
}
