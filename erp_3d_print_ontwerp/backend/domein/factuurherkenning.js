// ═══════════════════════════════════════════════════════════════════════
// FACTUURHERKENNING — wat Gemini las koppelen aan wat het ERP kent (stap 3c)
// ═══════════════════════════════════════════════════════════════════════
// 1. koppel(): uitgelezen factuur → voorstel voor het nakijkscherm
//    - leverancier: op btw-nummer, anders op naam
//    - per regel, in volgorde van zekerheid:
//        a. leverancier + productcode   (onthouden in artikel_leveranciers) → "herkend"
//        b. leverancier + omschrijving  (idem)                              → "herkend"
//        c. filament: merk + type + kleur bestaat als artikel               → "voorstel"
//        d. artikel met dezelfde naam                                      → "voorstel"
//        e. anders een nieuw artikel/filament met het voorstel van Gemini  → "nieuw"
//        kost (verzending, …)                                              → "kost"
// 25-09: ook een BESTELBON (bestelbevestiging van een webshop): aankoop
//    "besteld" met het bestelnummer, prijzen volgen met de factuur. Een
//    factuur met hetzelfde bestelnummer wordt aan die aankoop GEKOPPELD:
//    prijzen per regel (ook van wat al ontvangen is), factuurnummer, bijlage.
// 2. bevestig(): alles in één transactie — leverancier, nieuwe artikelen,
//    aankoop (bron OCR), bijlage, productcodes onthouden, en (standaard)
//    meteen ontvangen in voorraad.

import { raadKostSoort, geldigeKostSoort } from './kostsoort.js';
import { deelVoorstelIn, categorieUitInvoer, deelAankoopIn, onthoud as onthoudCategorie } from './aankoopcategorieen.js';
import { maakKleur, maakMateriaal, canoniekMerk } from './filamentcatalogus.js';
import { DomeinFout, optioneelGetal, rond } from './hulp.js';
import { leesArtikelInvoer, maakArtikel, weergaveNaam, zoekFilamentArtikel, gewichtUitTekst } from './artikelen.js';
import { maakAankoop, bestel, ontvang, leesAankoop, werkPrijzenBij } from './aankopen.js';
import { logGebeurtenis } from './historiek.js';

const norm = s => String(s ?? '').trim().toLowerCase();
const btwNorm = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const tekst = w => (w === undefined || w === null || String(w).trim() === '' ? null : String(w).trim());

export function catalogusVoorInstructie(db) {
  const namen = t => db.prepare(`SELECT naam FROM ${t} ORDER BY naam COLLATE NOCASE`).all().map(r => r.naam);
  return {
    merken: namen('filament_merken'), materialen: namen('filament_materialen'), kleuren: namen('filament_kleuren'),
    categorieen: db.prepare('SELECT naam FROM categorieen WHERE ouder_id IS NULL ORDER BY naam').all().map(r => r.naam),
    aankoopcategorieen: db.prepare('SELECT naam FROM aankoop_categorieen WHERE gearchiveerd = 0 ORDER BY volgorde, id').all().map(r => r.naam),
  };
}

function zoekLeverancier(db, l) {
  if (!l) return null;
  const btw = btwNorm(l.btw_nummer);
  if (btw) {
    const alle = db.prepare('SELECT id, naam, btw_nummer FROM leveranciers WHERE btw_nummer IS NOT NULL').all();
    const hit = alle.find(x => btwNorm(x.btw_nummer) === btw);
    if (hit) return hit;
  }
  const naam = norm(l.naam);
  if (!naam) return null;
  const alle = db.prepare('SELECT id, naam, btw_nummer FROM leveranciers').all();
  return alle.find(x => norm(x.naam) === naam)
    || alle.find(x => norm(x.naam).length >= 3 && (naam.includes(norm(x.naam)) || norm(x.naam).includes(naam)))
    || null;
}

const zoekOpNaam = (db, tabel, naam) => (tekst(naam) ? db.prepare(`SELECT id, naam FROM ${tabel} WHERE naam = ? COLLATE NOCASE`).get(tekst(naam)) ?? null : null);

function artikelInfo(db, id) {
  const a = db.prepare(`SELECT a.id, a.type, a.naam, a.eenheid, m.naam merk, mat.naam materiaal, k.naam kleur, k.hex kleur_hex FROM artikelen a
    LEFT JOIN filament_types ft ON ft.id = a.filament_type_id LEFT JOIN filament_merken m ON m.id = ft.merk_id
    LEFT JOIN filament_materialen mat ON mat.id = ft.materiaal_id LEFT JOIN filament_kleuren k ON k.id = a.kleur_id WHERE a.id = ?`).get(id);
  return a ? { ...a, weergave: weergaveNaam(a) } : null;
}

// ── Aanvullen uit de omschrijving (25-09) ────────────────────────────────
// Gemini laat bij lange lijsten van gelijkaardige regels (bestelmail Joybuy)
// soms merk/type/kleur leeg. Dan halen we ze uit de omschrijving zelf:
// - type (materiaal) en merk: een naam uit de catalogus die in de tekst staat
//   ("PLA-Basic" → PLA, "JOYBUYxANYCUBIC" → AnyCubic), langste eerst
// - kleur: het stuk na de laatste " - " zonder gewicht ("Zwart 1 kg" → Zwart),
//   vergeleken zonder spaties ("Textuur grijs" = "Textuurgrijs"); anders een
//   kleur uit de catalogus die als los woord in de tekst staat
// - wat dan nog ontbreekt: van een vorige regel met hetzelfde product
const woorden = s => ` ${String(s ?? '').toLowerCase().replace(/[-_/,()]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
const compact = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9+]/g, '');
const zonderGewicht = s => String(s ?? '').replace(/\b\d+([.,]\d+)?\s*(kg|g|gr|mm)\b/gi, ' ').replace(/\s+/g, ' ').trim();
const langsteEerst = rijen => [...rijen].sort((a, b) => b.naam.length - a.naam.length);
const productDeel = oms => { const s = String(oms ?? ''); const i = Math.max(s.lastIndexOf(' - '), s.lastIndexOf(' – ')); return i > 0 ? s.slice(0, i) : null; };
const kleurDeel = oms => { const s = String(oms ?? ''); const i = Math.max(s.lastIndexOf(' - '), s.lastIndexOf(' – ')); return i > 0 ? zonderGewicht(s.slice(i + 3)) : null; };

// zelfde naam, ook met andere spaties/streepjes ("Textuur grijs" = "Textuurgrijs", "BambuLab" = "Bambu Lab")
function zoekCompact(db, tabel, naam) {
  const exact = zoekOpNaam(db, tabel, naam);
  if (exact || !tekst(naam)) return exact;
  const c = compact(naam);
  if (!c) return null;
  const hit = db.prepare(`SELECT id, naam FROM ${tabel}`).all().find(x => compact(x.naam) === c);
  if (hit || tabel !== 'filament_kleuren') return hit ?? null;
  // 22-12: kleuren heten "Zwart (Black)": de factuur zegt "Black" → officiële naam
  const off = db.prepare('SELECT id, naam, officieel FROM filament_kleuren WHERE officieel IS NOT NULL').all().filter(x => compact(x.officieel) === c);
  return off.length === 1 ? { id: off[0].id, naam: off[0].naam } : null;
}

export function vulAanUitOmschrijving(db, regels) {
  const cat = {
    merken: langsteEerst(db.prepare('SELECT naam FROM filament_merken').all()),
    materialen: langsteEerst(db.prepare('SELECT naam FROM filament_materialen').all()),
    kleuren: langsteEerst(db.prepare('SELECT naam, officieel FROM filament_kleuren').all()),
  };
  const gezien = [];   // kleuren die Gemini op dit document al gaf (bv. "Textuurgrijs")
  const uit = regels.map(r0 => {
    const r = { ...r0 };
    const oms = r.omschrijving || '';
    const w = woorden(oms);
    const alsWoord = naam => w.includes(woorden(naam));
    // "artikel" dat duidelijk een filamentrol is
    if (r.soort === 'artikel' && /filament/i.test(oms) && cat.materialen.some(m => alsWoord(m.naam))) r.soort = 'filament';
    if (r.soort !== 'filament') return r;
    const aangevuld = [];
    if (!tekst(r.materiaal)) {
      const m = cat.materialen.find(x => alsWoord(x.naam));
      if (m) { r.materiaal = m.naam; aangevuld.push('type'); }
    }
    if (!tekst(r.merk)) {
      const c = compact(oms);
      const m = cat.merken.find(x => compact(x.naam).length >= 3 && c.includes(compact(x.naam)));
      if (m) { r.merk = m.naam; aangevuld.push('merk'); }
    }
    if (!tekst(r.kleur)) {
      const deel = kleurDeel(oms);
      // 24-12: ook de officiële naam van de factuur ("Sage" → "Sali groen (Sage)")
      const k = deel && (cat.kleuren.find(x => compact(x.naam) === compact(deel) || (x.officieel && compact(x.officieel) === compact(deel))) || gezien.find(x => compact(x.naam) === compact(deel)));
      const losWoord = !deel ? (cat.kleuren.find(x => alsWoord(x.naam)) || cat.kleuren.find(x => x.officieel && x.officieel.length >= 3 && alsWoord(x.officieel))) : null;
      const naam = k?.naam || losWoord?.naam || (deel && deel.length <= 30 ? deel.charAt(0).toUpperCase() + deel.slice(1) : null);
      if (naam) { r.kleur = naam; aangevuld.push('kleur'); }
    }
    if (tekst(r.kleur)) gezien.push({ naam: tekst(r.kleur) });
    if (aangevuld.length) r._aangevuld = aangevuld;
    return r;
  });
  // doorgeven van een vorige regel met hetzelfde product (alles vóór " - kleur")
  uit.forEach((r, i) => {
    if (r.soort !== 'filament' || (tekst(r.merk) && tekst(r.materiaal))) return;
    const p = compact(productDeel(r.omschrijving));
    if (!p) return;
    const bron = uit.slice(0, i).reverse().find(x => x.soort === 'filament' && compact(productDeel(x.omschrijving)) === p && tekst(x.merk) && tekst(x.materiaal));
    if (!bron) return;
    const aangevuld = new Set(r._aangevuld || []);
    if (!tekst(r.merk)) { r.merk = bron.merk; aangevuld.add('merk'); }
    if (!tekst(r.materiaal)) { r.materiaal = bron.materiaal; aangevuld.add('type'); }
    r._aangevuld = [...aangevuld];
  });
  return uit;
}

// 24-12: btw. Het ERP rekent met prijzen INCL. btw. Leest Gemini (of een
// reservemodel) de prijzen excl. btw terwijl de btw apart vermeld staat, dan
// klopt de som van de regels niet met het totaal. Klopt ze wél na het
// bijrekenen van de btw (per regel het tarief van de factuur, anders 21%),
// dan worden de prijzen omgerekend. Geen btw op de factuur (0%, btw verlegd,
// buitenland): geen_btw → melding bij het nakijken.
export function verrekenBtw(regels, gRegels, g, totaal) {
  const pct = i => { const p = regels[i]?._btw_pct !== undefined ? regels[i]._btw_pct : gRegels[i]?.btw_pct; const n = Number(p); return p !== null && p !== undefined && p !== '' && Number.isFinite(n) && n >= 0 && n <= 30 ? n : null; };
  const pcts = regels.map((_, i) => pct(i));
  const bedrag = g?.btw_bedrag !== null && g?.btw_bedrag !== undefined && g?.btw_bedrag !== '' ? Number(g.btw_bedrag) : null;
  const geenBtw = g?.btw_vermeld === false || (pcts.length > 0 && pcts.every(p => p === 0)) || (bedrag !== null && Number.isFinite(bedrag) && Math.abs(bedrag) < 0.005);
  const uit = { geen_btw: !!geenBtw, bijgerekend: null };
  if (totaal === null || geenBtw) return uit;
  const met = regels.filter(r => r.prijs_per_eenheid != null);
  if (!met.length) return uit;
  const tol = 0.02 + 0.005 * met.length;
  const somVan = f => met.reduce((t, r) => t + f(r) * r.aantal, 0);
  if (Math.abs(somVan(r => r.prijs_per_eenheid) - totaal) <= tol) return uit;
  const tarief = r => pcts[regels.indexOf(r)] ?? 21;
  const incl = r => rond(r.prijs_per_eenheid * (1 + tarief(r) / 100));
  if (Math.abs(somVan(incl) - totaal) > tol) return uit;
  for (const r of met) { r.prijs_excl = r.prijs_per_eenheid; r.prijs_per_eenheid = incl(r); }
  uit.bijgerekend = [...new Set(met.map(tarief))].sort((a, b) => a - b);
  return uit;
}

// 24-12: één factuurregel soms in twee gelezen: de productregel zonder prijs
// (met artikelnummer, "1,75 mm / 1000 g") en dezelfde naam met de prijs.
// Samenvoegen tot één regel (prijs van de ene, code en volledige naam van de andere).
const kernNaam = s => naamNorm(s).replace(/\b\d+(?:[ .,]\d+)?\s*(?:mm|g|kg|gram)\b/g, ' ').replace(/\s+/g, ' ').trim();
const heeftPrijs = r => (r.prijs_per_eenheid !== null && r.prijs_per_eenheid !== undefined && r.prijs_per_eenheid !== '') || (r.regeltotaal !== null && r.regeltotaal !== undefined && r.regeltotaal !== '');
export function voegGesplitsteRegelsSamen(lijst) {
  const regels = lijst.map(r => ({ ...r }));
  for (let i = 0; i < regels.length; i++) {
    const r = regels[i];
    if (heeftPrijs(r)) continue;
    const kr = kernNaam(r.omschrijving);
    if (kr.length < 6) continue;
    const j = [i + 1, i - 1].find(k => { const o = regels[k]; if (!o || !heeftPrijs(o)) return false; const ko = kernNaam(o.omschrijving); return ko.length >= 6 && (ko === kr || ko.startsWith(kr) || kr.startsWith(ko)); });
    if (j === undefined) continue;
    const o = regels[j];
    regels[j] = { ...o, productcode: o.productcode || r.productcode, _artikel_id: o._artikel_id || r._artikel_id,
      omschrijving: String(r.omschrijving || '').length > String(o.omschrijving || '').length ? r.omschrijving : o.omschrijving,
      merk: o.merk || r.merk, materiaal: o.materiaal || r.materiaal, kleur: o.kleur || r.kleur, kleur_hex: o.kleur_hex || r.kleur_hex,
      soort: r._artikel_id && !o._artikel_id ? r.soort : o.soort };
    regels.splice(i, 1); i -= 1;
  }
  return regels;
}

// munt van de factuur: null = EUR; anders { munt, koers (of null: niet gekend), koersdatum, origineel_totaal }
function vreemdeMunt(g) {
  const m = String(g?.munt || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(m) || m === 'EUR') return null;
  const k = g._koers?.munt === m ? g._koers : null;
  return { munt: m, koers: k?.koers ?? null, koersdatum: k?.koersdatum ?? null, origineel_totaal: Number.isFinite(Number(g.totaal_incl_btw)) ? Number(g.totaal_incl_btw) : null };
}

// 24-12: korting (zoals David het wil):
// - korting op een ARTIKEL (een kortingsregel net onder een product, bv. bij
//   Action "↳ Discount (Value)"): in de prijs van dat artikel verrekend; de
//   regel onthoudt hoeveel korting erin zit (korting_regel)
// - korting op het TOTAAL (bv. "10% korting" onderaan, een kortingscode):
//   een aparte kostregel met een negatief bedrag; krijgt later de categorie
//   van de producten waarop ze slaat (bv. Filament)
// Een kortingsregel = negatief bedrag, of "korting/discount/rabatt/coupon/…"
// met een positief bedrag terwijl het totaal enkel klopt als het eraf gaat.
const KORTING = /\b(korting|discount|rabatt|rabat|coupon|kortingscode|voucher|promo(?:tie|tion)?s?|reduction|réduction|actie)\b/i;
const OP_TOTAAL = /%|coupon|code|voucher|bestelling|order|totaal|winkel(?:mand|wagen)|cart|subtotal/i;
export function verwerkKorting(regels, totaal) {
  const bedrag = r => (r.prijs_per_eenheid ?? 0) * r.aantal;
  const som = regels.reduce((t, r) => t + bedrag(r), 0);
  const isKorting = r => r.soort === 'kost' && r.prijs_per_eenheid != null && (bedrag(r) < 0
    || (KORTING.test(r.omschrijving || '') && bedrag(r) > 0 && totaal != null && Math.abs(som - 2 * bedrag(r) - totaal) <= 0.05));
  const verzending = r => r.soort === 'kost' && raadKostSoort(r.omschrijving) === 'verzending';
  const isProduct = r => r && !isKorting(r) && !verzending(r) && r.prijs_per_eenheid > 0;
  const uit = { op_artikels: 0, op_totaal: null };
  for (let i = 0; i < regels.length; i++) {
    const r = regels[i];
    if (!isKorting(r)) continue;
    const k = -Math.abs(bedrag(r));
    const vorige = regels[i - 1];
    // net onder een product en niet duidelijk een korting op de bestelling → op dat artikel
    if (isProduct(vorige) && !OP_TOTAAL.test(r.omschrijving || '') && bedrag(vorige) + k >= 0) {
      vorige.korting_regel = rond((vorige.korting_regel || 0) + k);
      vorige.prijs_voor_korting = vorige.prijs_voor_korting ?? vorige.prijs_per_eenheid;
      vorige.prijs_per_eenheid = rond((bedrag(vorige) + k) / vorige.aantal);
      regels.splice(i, 1); i -= 1; uit.op_artikels += 1;
      continue;
    }
    // op het totaal: aparte regel met een negatief bedrag (aantal 1)
    r.prijs_per_eenheid = rond(k); r.aantal = 1; r.korting = true;
    uit.op_totaal = { bedrag: rond((uit.op_totaal?.bedrag || 0) + k), omschrijving: [uit.op_totaal?.omschrijving, r.omschrijving].filter(Boolean).join(', ') };
  }
  return uit.op_artikels || uit.op_totaal ? uit : null;
}

// 24-12: betaling op de factuur ("Bancontact -111,50", "Reeds betaald", "Amount paid", voorschot)
const BETALING = /\b(bancontact|betaald|betaling|reeds|voorschot|payment|paid|creditcard|credit card|visa|mastercard|maestro|paypal|ideal|overschrijving|ontvangen bedrag|saldo)\b/i;
export function verwerkBetaling(regels, totaal) {
  const bedrag = r => (r.prijs_per_eenheid ?? 0) * r.aantal;
  // enkel NEGATIEVE bedragen: een betaling verlaagt het saldo ("Bancontact payments" bij Mollie is een kost, positief)
  const betalingen = regels.filter(r => r.soort === 'kost' && r.prijs_per_eenheid != null && bedrag(r) < 0 && BETALING.test(r.omschrijving || '') && !/korting|discount/i.test(r.omschrijving || ''));
  for (const r of betalingen) regels.splice(regels.indexOf(r), 1);
  const som = rond(regels.reduce((t, r) => t + bedrag(r), 0));
  const betaald = rond(betalingen.reduce((t, r) => t + Math.abs(bedrag(r)), 0));
  // saldo gelezen i.p.v. het factuurtotaal: totaal = som − betaald (bv. 0 = 111,50 − 111,50), of 0 zonder betaalregel
  if (totaal !== null && som > 0.01 && (Math.abs(totaal - (som - betaald)) <= 0.02 && betaald > 0 || Math.abs(totaal) < 0.005))
    return { totaal: som, betaald: betaald || som };
  return betalingen.length ? { totaal: totaal ?? som, betaald } : null;
}

export function koppel(db, g) {
  const lev = zoekLeverancier(db, g?.leverancier);
  let gRegels = voegGesplitsteRegelsSamen(Array.isArray(g?.regels) ? g.regels : []);
  // 24-12: factuur in vreemde munt (bv. USD) → omrekenen naar EUR aan de ECB-koers van de factuurdatum
  const munt = vreemdeMunt(g);
  if (munt?.koers) {
    const x = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? v : rond(Number(v) * munt.koers));
    gRegels = gRegels.map(r => ({ ...r, prijs_per_eenheid: x(r.prijs_per_eenheid), regeltotaal: x(r.regeltotaal), korting_regel: x(r.korting_regel) }));
    g = { ...g, totaal_incl_btw: x(g.totaal_incl_btw), btw_bedrag: x(g.btw_bedrag), totaal_excl_btw: x(g.totaal_excl_btw) };
  }
  g = { ...g, regels: gRegels };
  // 24-12: creditnota (geld terug): alle bedragen negatief, als kostregels
  const creditnota = g?.documentsoort === 'creditnota';
  if (creditnota && Number.isFinite(Number(g.totaal_incl_btw)) && g.totaal_incl_btw !== null) g = { ...g, totaal_incl_btw: -Math.abs(Number(g.totaal_incl_btw)) };
  const regels = vulAanUitOmschrijving(db, gRegels).map((r0, i) => {
    // 24-12: retour (negatief aantal, bv. "-1 × € 48,19") of creditnota → kostregel met een negatief bedrag
    // (een artikel of filament kan geen negatieve prijs hebben; de voorraad pas je met de telling aan)
    const ruw = Number(r0.aantal);
    const retour = creditnota || (Number.isFinite(ruw) && ruw < 0);
    const r = retour ? { ...r0, soort: 'kost', aantal: Math.abs(ruw) || 1,
      prijs_per_eenheid: r0.prijs_per_eenheid == null || r0.prijs_per_eenheid === '' ? r0.prijs_per_eenheid : -Math.abs(Number(r0.prijs_per_eenheid)),
      regeltotaal: r0.regeltotaal == null || r0.regeltotaal === '' ? r0.regeltotaal : -Math.abs(Number(r0.regeltotaal)),
      omschrijving: /retour|terug|credit/i.test(r0.omschrijving || '') ? r0.omschrijving : `${tekst(r0.omschrijving) || 'Regel'} (retour)` } : r0;
    const aantal = Number(r.aantal) > 0 ? rond(Number(r.aantal)) : 1;
    let prijs = Number.isFinite(Number(r.prijs_per_eenheid)) && r.prijs_per_eenheid !== null ? rond(Number(r.prijs_per_eenheid))
      : Number.isFinite(Number(r.regeltotaal)) && r.regeltotaal !== null ? rond(Number(r.regeltotaal) / aantal) : null;
    // 24-12: regeltotaal € 0 terwijl er een prijs gelezen werd (bv. "0 × $40 = $0" gelezen als 1 × 40) → 0
    const tot = r.regeltotaal !== null && r.regeltotaal !== undefined && r.regeltotaal !== '' ? Number(r.regeltotaal) : null;
    if (prijs && tot === 0) prijs = 0;
    const basis = { nr: i + 1, omschrijving: tekst(r.omschrijving) || '', productcode: tekst(r.productcode), aantal, prijs_per_eenheid: prijs,
      ...(Number(r.korting_regel) ? { korting_regel: rond(Number(r.korting_regel)) } : {}),   // 24-12: korting die al in de prijs zit
      // 24-12: wat Gemini per regel gaf, aan de regel zelf (regels kunnen later samengevoegd worden; niet meer op positie)
      _gcat: tekst(r.categorie), _btw_pct: r.btw_pct ?? null };
    // 24-12: opnieuw gekoppeld uit een eerder voorstel: hetzelfde artikel (als het nog bestaat)
    if (r._artikel_id && db.prepare('SELECT 1 FROM artikelen WHERE id = ? AND gearchiveerd = 0').get(r._artikel_id))
      return { ...basis, status: 'herkend', soort: 'artikel', artikel_id: r._artikel_id, artikel: artikelInfo(db, r._artikel_id), via: 'eerder' };
    // a/b: wat het ERP onthouden heeft bij deze leverancier. 24-12: ook als de
    // regel als kost gelezen werd — wat jij ooit als artikel koppelde (bv. lampjes
    // voor projecten), blijft een artikel; de rest (bv. een verlengsnoer) een kost.
    if (lev) {
      const viaCode = basis.productcode && db.prepare('SELECT artikel_id FROM artikel_leveranciers WHERE leverancier_id = ? AND productcode = ? COLLATE NOCASE').get(lev.id, basis.productcode);
      const viaOms = !viaCode && basis.omschrijving && db.prepare('SELECT artikel_id FROM artikel_leveranciers WHERE leverancier_id = ? AND omschrijving = ? COLLATE NOCASE').get(lev.id, basis.omschrijving);
      const hit = viaCode || viaOms;
      if (hit) return { ...basis, status: 'herkend', soort: 'artikel', artikel_id: hit.artikel_id, artikel: artikelInfo(db, hit.artikel_id), via: viaCode ? 'productcode' : 'omschrijving' };
    }

    // 23-12: kosten met een soort (verzending, licentie, investering, overige); een printer of toestel = investering
    if (r.soort === 'kost' || (r.soort === 'artikel' && raadKostSoort(basis.omschrijving) === 'investering'))
      return { ...basis, status: 'kost', soort: 'kost', kost_soort: geldigeKostSoort(r.kost_soort) || raadKostSoort(basis.omschrijving) };
    if (r.soort === 'filament') {
      const merk = zoekCompact(db, 'filament_merken', r.merk);
      const mat = zoekCompact(db, 'filament_materialen', r.materiaal);
      const kleur = zoekCompact(db, 'filament_kleuren', r.kleur);
      const pg = merk && mat ? db.prepare('SELECT id, verkoopprijs_per_kg FROM filament_types WHERE merk_id = ? AND materiaal_id = ?').get(merk.id, mat.id) : null;
      // 23-12: rolgewicht uit de omschrijving ("200g", "1kg") → het artikel met dat rolgewicht
      const gram = gewichtUitTekst(basis.omschrijving);
      const art = pg && kleur ? zoekFilamentArtikel(db, pg.id, kleur.id, gram) : null;
      const aangevuld = r._aangevuld?.length ? { aangevuld: r._aangevuld } : {};
      if (art) return { ...basis, ...aangevuld, status: 'voorstel', soort: 'artikel', artikel_id: art.id, artikel: artikelInfo(db, art.id) };
      return {
        ...basis, ...aangevuld, status: 'nieuw', soort: 'nieuw_filament',
        filament: {
          merk_id: merk?.id ?? null, merk_naam: merk?.naam ?? tekst(r.merk),
          materiaal_id: mat?.id ?? null, materiaal_naam: mat?.naam ?? tekst(r.materiaal),
          kleur_id: kleur?.id ?? null, kleur_naam: kleur?.naam ?? tekst(r.kleur), kleur_hex: /^#[0-9a-f]{6}$/i.test(r.kleur_hex || '') ? r.kleur_hex : '#888888',
          prijsgroep_bestaat: !!pg, verkoopprijs_per_kg: null, rol_g: gram,
        },
      };
    }
    const naam = tekst(r.naam_voorstel) || basis.omschrijving.slice(0, 80);
    const bestaand = zoekOpNaam(db, 'artikelen', naam);
    if (bestaand) return { ...basis, status: 'voorstel', soort: 'artikel', artikel_id: bestaand.id, artikel: artikelInfo(db, bestaand.id) };
    const cat = tekst(r.categorie_voorstel) ? db.prepare('SELECT id FROM categorieen WHERE naam = ? COLLATE NOCASE ORDER BY ouder_id IS NOT NULL').get(tekst(r.categorie_voorstel)) : null;
    return { ...basis, status: 'nieuw', soort: 'nieuw_artikel', nieuw_artikel: { type: 'artikel', naam, categorie_id: cat?.id ?? null } };
  });

  // 24-12: categorie per regel; nieuwe categorie als niets past (voorstel van Gemini)
  let totaal = Number.isFinite(Number(g?.totaal_incl_btw)) && g?.totaal_incl_btw !== null ? rond(Number(g.totaal_incl_btw)) : null;
  // 24-12: al betaald (Bancontact, voorschot, "reeds betaald"): een betaling is geen kost → weg;
  // het totaal is het factuurbedrag, niet het saldo dat nog te betalen is (vaak € 0)
  const alBetaald = verwerkBetaling(regels, totaal);
  if (alBetaald) totaal = alBetaald.totaal;
  // 24-12: korting op een artikel → in die prijs; op het totaal → aparte (negatieve) regel
  const korting = verwerkKorting(regels, totaal);
  const nieuweCategorieen = deelVoorstelIn(db, regels, { leverancierId: lev?.id ?? null, leverancierNaam: tekst(g?.leverancier?.naam), gemini: Array.isArray(g?.regels) ? g.regels : [] });
  for (const r of regels.filter(x => x.korting)) {
    const grootste = regels.filter(x => !x.korting && x.prijs_per_eenheid > 0 && x.categorie_id).sort((a, b) => b.prijs_per_eenheid * b.aantal - a.prijs_per_eenheid * a.aantal)[0];
    if (grootste) { r.categorie_id = grootste.categorie_id; r.categorie_via = 'korting'; r.nieuwe_categorie = null; }
  }
  // 24-12: prijzen excl. btw gelezen → btw bijrekenen (als het totaal dan klopt); geen btw op de factuur → melding
  const btw = verrekenBtw(regels, Array.isArray(g?.regels) ? g.regels : [], g, totaal);
  const som = rond(regels.reduce((s, r) => s + (r.prijs_per_eenheid ?? 0) * r.aantal, 0));
  const factuurnummer = tekst(g?.factuurnummer);
  const bestelnummer = tekst(g?.bestelnummer);
  const documentsoort = ['factuur', 'bonnetje', 'bestelbon'].includes(g?.documentsoort) ? g.documentsoort
    : !factuurnummer && bestelnummer ? 'bestelbon' : 'factuur';
  const bestelling = zoekBestelling(db, lev, bestelnummer);
  // factuur bij een bestelling: regels koppelen aan de regels van die aankoop
  if (bestelling && documentsoort !== 'bestelbon') {
    const vrij = [...bestelling.regels];
    for (const r of regels) {
      const i = vrij.findIndex(a => (r.artikel_id && a.artikel_id === r.artikel_id) || (r.soort === 'kost' && a.soort === 'kost' && norm(a.omschrijving) === norm(r.omschrijving)));
      if (i >= 0) { r.aankoop_regel_id = vrij[i].id; vrij.splice(i, 1); }
    }
    // 29-09: verzending heet op de factuur vaak anders ("Verzending" i.p.v.
    // "Verzendkosten"): een kostregel koppelt dan aan de overgebleven kostregel
    for (const r of regels.filter(x => x.soort === 'kost' && !x.aankoop_regel_id)) {
      const i = vrij.findIndex(a => a.soort === 'kost');
      if (i >= 0) { r.aankoop_regel_id = vrij[i].id; vrij.splice(i, 1); }
    }
  }
  // factuur van een bestelling met een andere naam (bv. "Jingdong Retail" i.p.v. "Joybuy"): leverancier van de bestelling
  const levVoorstel = lev ? { id: lev.id, naam: lev.naam }
    : bestelling?.leverancier_id && documentsoort !== 'bestelbon' ? { id: bestelling.leverancier_id, naam: bestelling.leverancier }
    : { id: null, naam: tekst(g?.leverancier?.naam), btw_nummer: tekst(g?.leverancier?.btw_nummer), website: tekst(g?.leverancier?.website) };
  const dubbel = levVoorstel.id && factuurnummer
    ? db.prepare('SELECT id, nummer FROM aankopen WHERE leverancier_id = ? AND extern_factuurnummer = ? COLLATE NOCASE').get(levVoorstel.id, factuurnummer) ?? null
    : null;
  const datum = /^\d{4}-\d{2}-\d{2}$/.test(g?.datum || '') ? g.datum : null;
  // 23-12: al ingelezen → vergelijken met wat bewaard is; zonder factuurnummer:
  // "mogelijk al aanwezig" (zelfde leverancier, datum en totaal)
  const vergelijking = dubbel && documentsoort !== 'bestelbon' ? vergelijk(db, dubbel.id, { regels, totaal, datum }) : null;
  let mogelijkDubbel = null;
  if (!dubbel && documentsoort !== 'bestelbon' && levVoorstel.id && datum && totaal != null) {
    // met een factuurnummer: enkel aankopen zonder factuurnummer (anders is het gewoon een andere factuur)
    const kand = db.prepare(`SELECT id FROM aankopen WHERE leverancier_id = ? AND datum = ? AND geannuleerd_op IS NULL ${factuurnummer ? 'AND extern_factuurnummer IS NULL' : ''}`).all(levVoorstel.id, datum)
      .map(x => leesAankoop(db, x.id)).find(a => Math.abs(a.totaal - totaal) <= 0.02);
    if (kand) mogelijkDubbel = { id: kand.id, nummer: kand.nummer, factuurnummer: kand.extern_factuurnummer, vergelijking: vergelijk(db, kand.id, { regels, totaal, datum }) };
  }
  return {
    leverancier: levVoorstel,
    factuurnummer,
    datum,
    totaal_factuur: totaal,
    vergelijking, mogelijk_dubbel: mogelijkDubbel,
    som_regels: som,
    klopt: totaal === null ? null : Math.abs(totaal - som) <= 0.02,
    dubbel: documentsoort === 'bestelbon' ? (bestelling ? { id: bestelling.id, nummer: bestelling.nummer } : null) : dubbel,
    documentsoort, bestelnummer,
    // factuur bij een openstaande bestelling (nog zonder factuurnummer)
    bestelling: documentsoort !== 'bestelbon' && bestelling && !bestelling.extern_factuurnummer ? bestelling : null,
    regels, nieuwe_categorieen: nieuweCategorieen, btw, munt: munt || null, korting, creditnota, al_betaald: alBetaald,
  };
}

// 23-12: een factuur die al ingelezen is, vergelijken met de bewaarde aankoop.
// Per factuurregel: zelfde artikel (of kostregel) → aantal en prijs; wat enkel
// op de factuur of enkel in het ERP staat; datum, totaal en de PDF.
// 24-12: welke regel van de aankoop hoort bij deze factuurregel? Zelfde artikel,
// anders dezelfde naam (ook als de ene een artikel en de andere een kost is,
// bv. eerst als artikel ingelezen, nu als kost), anders verzending ↔ verzending.
const naamNorm = s => norm(s).replace(/\(inclusief korting\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const zelfdeNaam = (a, b) => { const x = naamNorm(a), y = naamNorm(b); return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 8 && (x.startsWith(y) || y.startsWith(x)))); };
export function zoekRegel(vrij, r) {
  let i = r.artikel_id ? vrij.findIndex(o => o.artikel_id === r.artikel_id) : -1;
  if (i < 0) i = vrij.findIndex(o => [o.omschrijving, o.weergave].some(n => zelfdeNaam(n, r.omschrijving) || (r.artikel?.weergave && zelfdeNaam(n, r.artikel.weergave))));
  if (i < 0 && (r.soort ? r.soort === 'kost' : !r.artikel_id) && raadKostSoort(r.omschrijving) === 'verzending') i = vrij.findIndex(o => o.soort === 'kost' && raadKostSoort(o.omschrijving) === 'verzending');
  return i;
}
export function vergelijk(db, aankoopId, { regels, totaal, datum }) {
  const a = leesAankoop(db, aankoopId);
  const vrij = [...a.regels];
  const verschillen = [];
  let herkend = 0;
  const bedrag = x => (x == null ? '—' : `€ ${Number(x).toFixed(2).replace('.', ',')}`);
  for (const r of regels) {
    const i = zoekRegel(vrij, r);
    const naam = r.artikel?.weergave || r.omschrijving || 'regel';
    if (i < 0 && r.soort === 'kost' && r.prijs_per_eenheid === 0) continue;   // 24-12: kost van € 0 (bv. gratis verzending) is geen verschil
    if (i < 0) { verschillen.push({ soort: 'extra', tekst: `Enkel op de factuur: ${naam} (${String(r.aantal).replace('.', ',')} × ${bedrag(r.prijs_per_eenheid)})` }); continue; }
    const o = vrij.splice(i, 1)[0];
    herkend += 1;
    if (Math.abs((o.aantal || 0) - (r.aantal || 0)) > 1e-6) verschillen.push({ soort: 'aantal', tekst: `${o.weergave}: aantal ${String(o.aantal).replace('.', ',')} in het ERP, ${String(r.aantal).replace('.', ',')} op de factuur` });
    if (r.prijs_per_eenheid != null && (o.prijs_per_eenheid == null || Math.abs(o.prijs_per_eenheid - r.prijs_per_eenheid) > 0.0051 + 0.002 * Math.abs(r.prijs_per_eenheid))) verschillen.push({ soort: 'prijs', tekst: `${o.weergave}: prijs ${bedrag(o.prijs_per_eenheid)} in het ERP, ${bedrag(r.prijs_per_eenheid)} op de factuur` });
  }
  for (const o of vrij) verschillen.push({ soort: 'ontbreekt', tekst: `Enkel in het ERP: ${o.weergave} (niet op de factuur)` });
  if (datum && a.datum !== datum) verschillen.push({ soort: 'datum', tekst: `Datum ${a.datum.split('-').reverse().join('/')} in het ERP, ${datum.split('-').reverse().join('/')} op de factuur` });
  if (totaal != null && Math.abs(a.totaal - totaal) > 0.02) verschillen.push({ soort: 'totaal', tekst: `Totaal ${bedrag(a.totaal)} in het ERP, ${bedrag(totaal)} op de factuur` });
  const zonderPdf = !a.bijlagen.length;
  // herkend: hoeveel factuurregels een regel in het ERP vonden; ontbrekend: regels enkel in het ERP
  return { aankoop: { id: a.id, nummer: a.nummer, status: a.status, datum: a.datum, totaal: a.totaal }, verschillen, zonder_pdf: zonderPdf, klopt: !verschillen.length,
    herkend, factuurregels: regels.length, ontbrekend: vrij.map(o => ({ id: o.id, weergave: o.weergave, ontvangen: o.ontvangen })) };
}

const bestelNorm = s => String(s ?? '').replace(/[\s#-]/g, '').toLowerCase();
// Aankoop met hetzelfde bestelnummer (en, als gekend, dezelfde leverancier).
function zoekBestelling(db, lev, bestelnummer) {
  const b = bestelNorm(bestelnummer);
  if (!b) return null;
  const hit = db.prepare(`SELECT id, extern_bestelnummer, leverancier_id FROM aankopen WHERE extern_bestelnummer IS NOT NULL AND geannuleerd_op IS NULL ORDER BY id DESC`).all()
    .find(a => bestelNorm(a.extern_bestelnummer) === b && (!lev || !a.leverancier_id || a.leverancier_id === lev.id));
  if (!hit) return null;
  const a = leesAankoop(db, hit.id);
  return { id: a.id, nummer: a.nummer, datum: a.datum, status: a.status, leverancier: a.leverancier, leverancier_id: a.leverancier_id, extern_bestelnummer: a.extern_bestelnummer,
    extern_factuurnummer: a.extern_factuurnummer,
    regels: a.regels.map(r => ({ id: r.id, soort: r.soort, artikel_id: r.artikel_id, weergave: r.weergave, omschrijving: r.omschrijving, aantal: r.aantal, ontvangen: r.ontvangen, prijs_per_eenheid: r.prijs_per_eenheid })) };
}

// ── Bevestigen ────────────────────────────────────────────────────────────
// kostregel: ook negatief (korting op het totaal)
function getalMetMin(w, label) {
  const n = optioneelGetal(w);
  if (n === null) return null;
  if (Number.isNaN(n)) throw new DomeinFout(`${label} moet een getal zijn`);
  return rond(n);
}
function getal(w, label, { verplicht = false, positief = false } = {}) {
  const n = optioneelGetal(w);
  if (n === null) { if (verplicht) throw new DomeinFout(`${label} is verplicht`); return null; }
  if (Number.isNaN(n) || n < 0 || (positief && n === 0)) throw new DomeinFout(`${label} moet een getal ${positief ? '> 0' : '≥ 0'} zijn`);
  return rond(n);
}

function zoekOfMaak(db, tabel, id, naam, label, extra = null) {
  if (id) return Number(id);
  const n = tekst(naam);
  if (!n) throw new DomeinFout(`Kies of vul ${label} in`);
  const bestaand = zoekCompact(db, tabel, n);
  if (bestaand) return bestaand.id;
  // 23-12: nieuwe structuur (Anycubic · PLA Matte · Zwart (Black)); bestaat de genormaliseerde naam al, dan die
  if (tabel === 'filament_kleuren') return maakKleur(db, { naam: n, hex: /^#[0-9a-f]{6}$/i.test(extra || '') ? extra : null }).id;
  if (tabel === 'filament_materialen') return maakMateriaal(db, { naam: n }).id;
  const merk = canoniekMerk(n);
  return db.prepare('SELECT id FROM filament_merken WHERE naam = ? COLLATE NOCASE').get(merk)?.id ?? Number(db.prepare('INSERT INTO filament_merken (naam) VALUES (?)').run(merk).lastInsertRowid);
}

function artikelVoorRegel(db, r, i) {
  const n = `Regel ${i + 1}`;
  if (r.soort === 'artikel') {
    const id = Number(r.artikel_id);
    if (!Number.isInteger(id) || !db.prepare('SELECT 1 FROM artikelen WHERE id = ?').get(id)) throw new DomeinFout(`${n}: kies een artikel`);
    return id;
  }
  if (r.soort === 'nieuw_artikel') {
    const a = r.nieuw_artikel || {};
    const invoer = leesArtikelInvoer({ type: a.type === 'dienst' ? 'dienst' : 'artikel', naam: a.naam, categorie_id: a.categorie_id, wordt_gekocht: true,
      inkoopprijs: r.prijs_per_eenheid });
    const bestaand = db.prepare(`SELECT id FROM artikelen WHERE naam = ? COLLATE NOCASE AND type <> 'filament'`).get(invoer.naam);
    if (bestaand) return bestaand.id;   // twee regels met hetzelfde nieuwe artikel
    return maakArtikel(db, invoer, 'Aangemaakt via factuur inlezen');
  }
  if (r.soort === 'nieuw_filament') {
    const f = r.filament || {};
    const merk = zoekOfMaak(db, 'filament_merken', f.merk_id, f.merk_naam, `bij ${n.toLowerCase()} het merk`);
    const mat = zoekOfMaak(db, 'filament_materialen', f.materiaal_id, f.materiaal_naam, `bij ${n.toLowerCase()} het type`);
    const kleur = zoekOfMaak(db, 'filament_kleuren', f.kleur_id, f.kleur_naam, `bij ${n.toLowerCase()} de kleur`, f.kleur_hex);
    let pg = db.prepare('SELECT id FROM filament_types WHERE merk_id = ? AND materiaal_id = ?').get(merk, mat)?.id;
    if (!pg) {
      const prijs = getal(f.verkoopprijs_per_kg, `${n}: verkoopprijs per kg (nieuwe prijsgroep)`, { verplicht: true });
      pg = Number(db.prepare('INSERT INTO filament_types (merk_id, materiaal_id, verkoopprijs_per_kg) VALUES (?,?,?)').run(merk, mat, prijs).lastInsertRowid);
    }
    const gram = Number(f.rol_g) > 0 ? Number(f.rol_g) : gewichtUitTekst(r.omschrijving);
    const bestaand = zoekFilamentArtikel(db, pg, kleur, gram);
    if (bestaand) return bestaand.id;
    const cat = db.prepare(`SELECT id FROM categorieen WHERE ouder_id IS NULL AND naam = 'Filament' COLLATE NOCASE`).get()?.id ?? null;
    return maakArtikel(db, leesArtikelInvoer({ type: 'filament', filament_type_id: pg, kleur_id: kleur, categorie_id: cat, rol_g: gram }), 'Aangemaakt via factuur inlezen');
  }
  throw new DomeinFout(`${n}: onbekend soort regel`);
}

// Productcode/omschrijving van de leverancier onthouden bij het gekozen artikel.
// Wees een code eerder naar een ander artikel (jij koos nu anders), dan
// verhuist ze naar dit artikel: jouw keuze gaat voor.
function onthoud(db, artikelId, leverancierId, code, oms) {
  if (code) {
    const bestaand = db.prepare('SELECT id, artikel_id FROM artikel_leveranciers WHERE leverancier_id = ? AND productcode = ? COLLATE NOCASE').get(leverancierId, code);
    if (bestaand) {
      if (bestaand.artikel_id !== artikelId) db.prepare('UPDATE artikel_leveranciers SET artikel_id = ?, omschrijving = COALESCE(?, omschrijving) WHERE id = ?').run(artikelId, oms, bestaand.id);
      return;
    }
  }
  const rij = db.prepare('SELECT id, productcode, omschrijving FROM artikel_leveranciers WHERE artikel_id = ? AND leverancier_id = ? ORDER BY voorkeur DESC, id LIMIT 1').get(artikelId, leverancierId);
  if (rij && (!rij.productcode || !code || rij.productcode.toLowerCase() === code.toLowerCase())) {
    db.prepare('UPDATE artikel_leveranciers SET productcode = COALESCE(productcode, ?), omschrijving = COALESCE(omschrijving, ?) WHERE id = ?').run(code, oms, rij.id);
    return;
  }
  const eerste = !db.prepare('SELECT 1 FROM artikel_leveranciers WHERE artikel_id = ?').get(artikelId);
  db.prepare('INSERT INTO artikel_leveranciers (artikel_id, leverancier_id, productcode, omschrijving, voorkeur) VALUES (?,?,?,?,?)').run(artikelId, leverancierId, code, oms, eerste ? 1 : 0);
}

// invoer: { leverancier: {id} | {naam, btw_nummer, website}, factuurnummer, datum, meteen_ontvangen, locatie,
//           toch_dubbel, regels: [{ soort, artikel_id | nieuw_artikel | filament | omschrijving, aantal, prijs_per_eenheid, productcode, omschrijving }] }
// Geeft { id, nummer } van de aankoop terug. De oproeper koppelt de bijlage.
export function bevestig(db, invoer, bron = 'ocr') {
  const l = invoer?.leverancier || {};
  let levId = l.id ? Number(l.id) : null;
  if (levId && !db.prepare('SELECT 1 FROM leveranciers WHERE id = ?').get(levId)) throw new DomeinFout('Onbekende leverancier');
  if (!levId) {
    const naam = tekst(l.naam);
    if (!naam) throw new DomeinFout('Kies of vul een leverancier in');
    const bestaand = db.prepare('SELECT id FROM leveranciers WHERE naam = ? COLLATE NOCASE').get(naam);
    levId = bestaand?.id ?? Number(db.prepare('INSERT INTO leveranciers (naam, btw_nummer, website) VALUES (?,?,?)').run(naam, tekst(l.btw_nummer), tekst(l.website)).lastInsertRowid);
    if (!bestaand) logGebeurtenis(db, 'leverancier', levId, 'aangemaakt', 'Aangemaakt via factuur inlezen');
  }
  const bestelbon = invoer.documentsoort === 'bestelbon';
  const factuurnummer = bestelbon ? null : tekst(invoer.factuurnummer);
  const bestelnummer = tekst(invoer.bestelnummer);
  if (bestelbon && bestelnummer && !invoer.toch_dubbel) {
    const d = db.prepare('SELECT nummer, extern_bestelnummer FROM aankopen WHERE leverancier_id = ? AND extern_bestelnummer IS NOT NULL').all(levId)
      .find(a => bestelNorm(a.extern_bestelnummer) === bestelNorm(bestelnummer));
    if (d) throw new DomeinFout(`Bestelling ${bestelnummer} van deze leverancier werd al ingelezen (${d.nummer})`);
  }
  if (factuurnummer && !invoer.toch_dubbel) {
    const d = db.prepare('SELECT id, nummer FROM aankopen WHERE leverancier_id = ? AND extern_factuurnummer = ? COLLATE NOCASE').get(levId, factuurnummer);
    if (d && !(invoer.overnemen && Number(invoer.aankoop_id) === d.id)) throw new DomeinFout(`Factuur ${factuurnummer} van deze leverancier werd al ingelezen (${d.nummer})`);
  }
  const datum = tekst(invoer.datum);
  if (datum && !/^\d{4}-\d{2}-\d{2}$/.test(datum)) throw new DomeinFout('Datum moet de vorm JJJJ-MM-DD hebben');
  const lijst = Array.isArray(invoer.regels) ? invoer.regels : [];
  if (!lijst.length) throw new DomeinFout('Er zijn geen regels om in te lezen');

  // factuur koppelen aan een bestaande bestelling (25-09)
  const koppelId = !bestelbon && invoer.aankoop_id ? Number(invoer.aankoop_id) : null;
  const regels = lijst.map((r, i) => {
    const aantal = getal(r.aantal, `Regel ${i + 1}: aantal`, { verplicht: true, positief: true });
    const prijs = r.soort === 'kost' ? getalMetMin(r.prijs_per_eenheid, `Regel ${i + 1}: prijs`) : getal(r.prijs_per_eenheid, `Regel ${i + 1}: prijs`);
    if (r.soort === 'kost') {
      const oms = tekst(r.omschrijving);
      if (!oms) throw new DomeinFout(`Regel ${i + 1}: vul een omschrijving in`);
      return { artikel_id: null, plaatshouder_materiaal_id: null, plaatshouder_kleur_id: null, omschrijving: oms, aantal, prijs_per_eenheid: prijs, kost_soort: geldigeKostSoort(r.kost_soort) || raadKostSoort(oms),
        ...categorieUitInvoer(db, r), aankoop_regel_id: koppelId && r.aankoop_regel_id ? Number(r.aankoop_regel_id) : null };
    }
    const artikelId = artikelVoorRegel(db, { ...r, prijs_per_eenheid: prijs }, i);
    onthoud(db, artikelId, levId, tekst(r.productcode), tekst(r.omschrijving));
    return { artikel_id: artikelId, plaatshouder_materiaal_id: null, plaatshouder_kleur_id: null, omschrijving: tekst(r.omschrijving), aantal, prijs_per_eenheid: prijs,
      ...categorieUitInvoer(db, r), aankoop_regel_id: koppelId && r.aankoop_regel_id ? Number(r.aankoop_regel_id) : null };
  });

  if (koppelId) return koppelFactuur(db, koppelId, { levId, factuurnummer, bestelnummer, regels, invoer, datum, bron });

  const ak = maakAankoop(db, { leverancier_id: levId, datum, extern_factuurnummer: factuurnummer, extern_bestelnummer: bestelnummer, notities: null },
    regels.map(({ aankoop_regel_id: _a, ...r }) => r), bron);
  if (bestelbon) {
    bestel(db, ak.id);
    if (datum) db.prepare('UPDATE aankopen SET besteld_op = ? WHERE id = ?').run(datum, ak.id);   // besteldatum van de webshop
    return ak;
  }
  if (invoer.zonder_voorraad) {
    // 23-12: historische factuur — voorraad al geteld: afgesloten, niets te ontvangen
    bestel(db, ak.id);
    db.prepare('UPDATE aankopen SET zonder_voorraad = 1, besteld_op = COALESCE(?, besteld_op) WHERE id = ?').run(datum, ak.id);
    prijzenAlsRecentst(db, ak.id, levId, datum, regels);
    logGebeurtenis(db, 'aankoop', ak.id, 'status', 'Afgesloten zonder voorraad (historische factuur, voorraad al geteld)');
    return ak;
  }
  if (invoer.meteen_ontvangen) {
    const open = leesAankoop(db, ak.id).regels.filter(r => r.openstaand > 0);
    if (open.length) ontvang(db, ak.id, open.map(r => ({ regel_id: r.id, aantal: r.openstaand })), { datum, locatie: tekst(invoer.locatie) });
    else bestel(db, ak.id);
  } else bestel(db, ak.id);
  return ak;
}

// Inkoopprijs/laatste prijs enkel bijwerken als deze factuur de recentste is
// voor dat artikel (een oude factuur mag een nieuwere prijs niet overschrijven).
function prijzenAlsRecentst(db, aankoopId, levId, datum, regels) {
  for (const r of regels.filter(x => x.artikel_id && x.prijs_per_eenheid != null)) {
    const later = db.prepare(`SELECT 1 FROM aankoop_regels ar JOIN aankopen ak ON ak.id = ar.aankoop_id
      WHERE ar.artikel_id = ? AND ak.id <> ? AND ak.geannuleerd_op IS NULL AND ak.datum > ? LIMIT 1`).get(r.artikel_id, aankoopId, datum || '0000');
    if (!later) werkPrijzenBij(db, r.artikel_id, levId, r.prijs_per_eenheid);
  }
}

// Factuur koppelen aan een bestelling (25-09):
// - gekoppelde regels: prijs (en aantal) van de factuur; wat al ontvangen is,
//   krijgt die prijs ook in voorraad (productiekost klopt dan)
// - regels die enkel op de factuur staan (bv. verzending): toegevoegd
// - factuurnummer, leverancier, bestelnummer aangevuld; eventueel meteen ontvangen
function koppelFactuur(db, aankoopId, { levId, factuurnummer, bestelnummer, regels, invoer, datum }) {
  const a = leesAankoop(db, aankoopId);
  if (!a) throw new DomeinFout('Aankoop niet gevonden');
  if (a.status === 'geannuleerd') throw new DomeinFout(`Aankoop ${a.nummer} is geannuleerd`);
  if (a.extern_factuurnummer && !invoer.overnemen && a.extern_factuurnummer.toLowerCase() !== (factuurnummer || '').toLowerCase()) {
    throw new DomeinFout(`Aankoop ${a.nummer} heeft al een factuur (${a.extern_factuurnummer})`);
  }
  if (a.leverancier_id && a.leverancier_id !== levId) throw new DomeinFout(`Aankoop ${a.nummer} is van een andere leverancier (${a.leverancier})`);
  const perId = new Map(a.regels.map(r => [r.id, r]));
  const gebruikt = new Set();
  const updPrijs = db.prepare('UPDATE aankoop_regels SET prijs_per_eenheid = ?, aantal = ? WHERE id = ?');
  const updPartij = db.prepare('UPDATE voorraad_partijen SET prijs_per_eenheid = ROUND(? / COALESCE((SELECT per_verpakking FROM aankoop_regels WHERE id = ?), 1), 4) WHERE aankoop_regel_id = ?');
  const ins = db.prepare(`INSERT INTO aankoop_regels (aankoop_id, volgorde, artikel_id, plaatshouder_materiaal_id, plaatshouder_kleur_id, omschrijving, aantal, prijs_per_eenheid, kost_soort, categorie_id, categorie_zelf)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const updCat = db.prepare('UPDATE aankoop_regels SET categorie_id = ?, categorie_zelf = 1 WHERE id = ?');
  // 29-09: vangnet tegen dubbele regels. Een factuurregel zonder koppeling
  // (bv. filament dat pas bij het inlezen herkend werd, of verzending met een
  // andere naam) koppelt aan een nog vrije regel van de bestelling met
  // hetzelfde artikel, of aan de vrije kostregel.
  const vrij = a.regels.filter(o => !regels.some(r => r.aankoop_regel_id === o.id));
  for (const r of regels.filter(x => !x.aankoop_regel_id)) {
    const i = zoekRegel(vrij, r);
    if (i >= 0) { r.aankoop_regel_id = vrij[i].id; vrij.splice(i, 1); }
  }
  let bijgewerkt = 0, toegevoegd = 0, volgorde = a.regels.length;
  for (const [i, r] of regels.entries()) {
    if (r.aankoop_regel_id) {
      const o = perId.get(r.aankoop_regel_id);
      if (!o) throw new DomeinFout(`Regel ${i + 1} hoort niet bij aankoop ${a.nummer}`);
      if (gebruikt.has(o.id)) throw new DomeinFout(`Regel ${i + 1}: ${o.weergave} is al aan een andere factuurregel gekoppeld`);
      gebruikt.add(o.id);
      if (r.aantal < o.ontvangen - 1e-9) throw new DomeinFout(`Regel ${i + 1}: er is al ${String(o.ontvangen).replace('.', ',')} ontvangen van ${o.weergave}; het aantal kan niet lager`);
      updPrijs.run(r.prijs_per_eenheid, r.aantal, o.id);
      if (r.categorie_zelf && r.categorie_id) updCat.run(r.categorie_id, o.id);
      if (o.ontvangen > 0 && r.prijs_per_eenheid != null) {
        updPartij.run(r.prijs_per_eenheid, o.id, o.id);
        if (o.artikel_id) werkPrijzenBij(db, o.artikel_id, levId, r.prijs_per_eenheid, o.per_verpakking || 1);
      }
      bijgewerkt += 1;
    } else {
      if (invoer.overnemen && !r.artikel_id && r.prijs_per_eenheid === 0) continue;   // 24-12: overnemen: geen kostregel van € 0 bijzetten
      ins.run(aankoopId, volgorde++, r.artikel_id, null, null, r.omschrijving, r.aantal, r.prijs_per_eenheid, r.artikel_id ? null : (r.kost_soort || raadKostSoort(r.omschrijving)), r.categorie_id ?? null, r.categorie_zelf ? 1 : 0);
      toegevoegd += 1;
    }
  }
  db.prepare(`UPDATE aankopen SET extern_factuurnummer = COALESCE(?, extern_factuurnummer), extern_bestelnummer = COALESCE(extern_bestelnummer, ?),
    leverancier_id = COALESCE(leverancier_id, ?) WHERE id = ?`).run(factuurnummer, bestelnummer, levId, aankoopId);
  // 24-12: overnemen: regels die niet op de factuur staan (bv. dubbel ingelezen) weghalen, als er niets van ontvangen is
  let verwijderd = 0;
  const behouden = [];
  if (invoer.overnemen && invoer.verwijder_ontbrekend) {
    // 24-12: ook regels waarvan voorraad ontvangen werd: de voorraad blijft zoals ze nu is (de
    // telling is de waarheid); de partij wordt enkel losgemaakt van de regel die weggaat
    for (const o of a.regels.filter(x => !gebruikt.has(x.id))) {
      if (o.ontvangen > 0) { db.prepare('UPDATE voorraad_partijen SET aankoop_regel_id = NULL WHERE aankoop_regel_id = ?').run(o.id); behouden.push(o.weergave); }
      db.prepare('DELETE FROM aankoop_regels WHERE id = ?').run(o.id); gebruikt.add(o.id); verwijderd += 1;
    }
  }
  for (const r of regels) if (r.categorie_zelf) onthoudCategorie(db, r.omschrijving, r.categorie_id);
  deelAankoopIn(db, aankoopId);
  const nietOpFactuur = a.regels.filter(r => !gebruikt.has(r.id)).map(r => r.weergave);
  if (verwijderd) logGebeurtenis(db, 'aankoop', aankoopId, 'gewijzigd', `${verwijderd} regel${verwijderd === 1 ? '' : 's'} verwijderd die niet op de factuur stonden${behouden.length ? `; voorraad ongewijzigd (zoals geteld) bij: ${behouden.join(', ')}` : ''}`);
  logGebeurtenis(db, 'aankoop', aankoopId, 'gewijzigd', `Factuur ${factuurnummer || ''} gekoppeld: ${bijgewerkt} regel${bijgewerkt === 1 ? '' : 's'} bijgewerkt (prijs${a.regels.some(r => r.ontvangen > 0) ? ', ook in voorraad' : ''})`
    + `${toegevoegd ? `, ${toegevoegd} toegevoegd` : ''}${nietOpFactuur.length ? `; niet op de factuur: ${nietOpFactuur.join(', ')}` : ''}`);
  if (invoer.zonder_voorraad) {
    // 23-12: verschillen overgenomen uit een oude factuur: wat nog "open" zou staan, niet meer ontvangen (voorraad al geteld)
    if (!a.besteld_op) bestel(db, aankoopId);
    if (leesAankoop(db, aankoopId).regels.some(r => r.openstaand > 0)) db.prepare('UPDATE aankopen SET zonder_voorraad = 1 WHERE id = ?').run(aankoopId);
  } else if (invoer.meteen_ontvangen) {
    const open = leesAankoop(db, aankoopId).regels.filter(r => r.openstaand > 0);
    if (open.length) ontvang(db, aankoopId, open.map(r => ({ regel_id: r.id, aantal: r.openstaand })), { datum, locatie: tekst(invoer.locatie) });
  } else if (!a.besteld_op) bestel(db, aankoopId);
  if (invoer.overnemen && datum && a.datum !== datum) db.prepare('UPDATE aankopen SET datum = ? WHERE id = ?').run(datum, aankoopId);
  return { id: a.id, nummer: a.nummer, gekoppeld: true, bijgewerkt, toegevoegd, niet_op_factuur: nietOpFactuur, verwijderd, behouden };
}
