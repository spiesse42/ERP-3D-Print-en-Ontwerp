// ═══════════════════════════════════════════════════════════════════════
// FINANCIËN (stap 7) — overzicht, opvolging, marges, drempels bijberoep
// ═══════════════════════════════════════════════════════════════════════
// Accountable blijft de boekhouding (domeinmodel, optie A). Dit zijn
// RICHTWAARDEN uit wat het ERP kent:
// - omzet      = afgerekende klantdossiers (bedrag van de afrekening), op de
//                datum van de afrekening (factuur of bonnetje), + losse
//                verkopen (26-09, tegel Verkoop; niet de ongedane)
// - ontvangen  = dezelfde bedragen op de betaaldatum (kasstelsel)
// - aankopen   = bestelde/ontvangen, niet-geannuleerde aankopen (incl. btw,
//                incl. kostregels zoals verzending), op de documentdatum
// - 23-12: aankopen ZONDER investeringen (printer, toestel); die staan apart
// - winst      = omzet − aankopen. Kosten die enkel in Accountable staan
//                (abonnementen, …) ontbreken hier: enkel een richtwaarde.
// Drempels (instelbaar, Instellingen → Bedrijfsgegevens): btw-vrijstelling
// kleine onderneming (omzet) en sociale bijdragen bijberoep (winst), pro
// rata in het jaar van de startdatum — zoals het oude pakket.
import { VIA_VERKOOP } from './hulp.js';
import { kostVan } from './verkopen.js';

import { leverbaar, nogTeLeveren } from './leveringen.js';
import { leesRegelsVan } from './dossiers.js';
import { berekenMetDb } from './berekening.js';
import { kostDetail } from '../productie/opdrachten.js';
import { telOpbouw } from '../productie/kost.js';
import { voorraadwijziging } from './voorraadlijst.js';

const r2 = v => Math.round((v || 0) * 100) / 100;

export const STANDAARD_DREMPELS = { omzet: 25000, winst: 1881.76 };

function instelling(db, sleutel) {
  const w = db.prepare('SELECT waarde FROM instellingen WHERE sleutel = ?').get(sleutel)?.waarde;
  return w == null || w === '' ? null : w;
}
const getal = w => { const n = parseFloat(String(w ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

// 24-12: per aankoopregel een categorie (telt als voorraad, kost, investering of privé)
const TELT = "(SELECT c.telt_als FROM aankoop_categorieen c WHERE c.id = r.categorie_id)";
const IS_INVESTERING = `(COALESCE(r.kost_soort, '') = 'investering' OR COALESCE(${TELT}, '') = 'investering')`;
const IS_PRIVE = `COALESCE(${TELT}, '') = 'prive'`;
const AANKOOP_BEDRAG = `(SELECT COALESCE(SUM(r.aantal * COALESCE(r.prijs_per_eenheid, 0)), 0) FROM aankoop_regels r WHERE r.aankoop_id = a.id AND NOT ${IS_INVESTERING} AND NOT ${IS_PRIVE})`;
// 23-12: aankopen opgesplitst: materiaal & voorraad (artikel/plaatshouder of categorie "voorraad"), kosten, investeringen
const AANKOOP_DEEL = waar => `(SELECT COALESCE(SUM(r.aantal * COALESCE(r.prijs_per_eenheid, 0)), 0) FROM aankoop_regels r WHERE r.aankoop_id = a.id AND ${waar})`;
// de categorie beslist (een artikel kan ook een kost zijn, bv. gereedschap); zonder categorie: artikel/filament = materiaal
const IS_MATERIAAL = `(COALESCE(${TELT}, '') = 'voorraad' OR (r.categorie_id IS NULL AND (r.artikel_id IS NOT NULL OR r.plaatshouder_materiaal_id IS NOT NULL)))`;
const MATERIAAL = AANKOOP_DEEL(`${IS_MATERIAAL} AND NOT ${IS_INVESTERING} AND NOT ${IS_PRIVE}`);
const KOSTEN = AANKOOP_DEEL(`NOT ${IS_MATERIAAL} AND NOT ${IS_INVESTERING} AND NOT ${IS_PRIVE}`);
const INVESTERING = AANKOOP_DEEL(`${IS_INVESTERING} AND NOT ${IS_PRIVE}`);

// 24-12: aankopen van een jaar per categorie (incl. "niet ingedeeld")
export function aankopenPerCategorie(db, jaar) {
  const rijen = db.prepare(`SELECT c.id, COALESCE(c.naam, 'Niet ingedeeld') AS naam, c.telt_als, COUNT(*) AS regels,
      ROUND(SUM(r.aantal * COALESCE(r.prijs_per_eenheid, 0)), 2) AS bedrag
    FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id LEFT JOIN aankoop_categorieen c ON c.id = r.categorie_id
    WHERE a.besteld_op IS NOT NULL AND a.geannuleerd_op IS NULL AND substr(a.datum, 1, 4) = ?
    GROUP BY c.id ORDER BY c.id IS NULL, bedrag DESC`).all(String(jaar));
  return rijen;
}

export function beschikbareJaren(db) {
  const jaren = new Set([new Date().getFullYear()]);
  for (const r of db.prepare(`SELECT DISTINCT substr(afgerekend_op, 1, 4) j FROM dossiers WHERE afgerekend_op IS NOT NULL
    UNION SELECT DISTINCT substr(datum, 1, 4) FROM aankopen WHERE besteld_op IS NOT NULL
    UNION SELECT DISTINCT substr(datum, 1, 4) FROM verkopen WHERE geannuleerd_op IS NULL`).all()) if (r.j) jaren.add(Number(r.j));
  return [...jaren].sort((a, b) => b - a);
}

export function drempels(db, jaar, { omzet, winst }) {
  const start = instelling(db, 'bedrijf_startdatum');
  const dOmzet = getal(instelling(db, 'drempel_omzet_jaar')) ?? STANDAARD_DREMPELS.omzet;
  const dWinst = getal(instelling(db, 'drempel_winst_jaar')) ?? STANDAARD_DREMPELS.winst;
  const schrikkel = (jaar % 4 === 0 && jaar % 100 !== 0) || jaar % 400 === 0;
  const dagenInJaar = schrikkel ? 366 : 365;
  let dagen = dagenInJaar;
  if (start && /^\d{4}-\d{2}-\d{2}$/.test(start) && Number(start.slice(0, 4)) === jaar) {
    dagen = Math.round((Date.UTC(jaar, 11, 31) - Date.parse(`${start}T00:00:00Z`)) / 864e5) + 1;
  }
  const ratio = Math.min(1, Math.max(0, dagen / dagenInJaar));
  const lijn = (bedrag, vol) => {
    const drempel = r2(vol * ratio);
    return { bedrag: r2(bedrag), drempel, drempel_vol: vol, pct: drempel > 0 ? Math.round(bedrag / drempel * 1000) / 10 : null };
  };
  return { startdatum: start, pro_rata: ratio < 1, dagen, dagen_in_jaar: dagenInJaar, omzet: lijn(omzet, dOmzet), winst: lijn(winst, dWinst) };
}

export function jaarOverzicht(db, jaar) {
  const j = String(jaar);
  const maanden = Array.from({ length: 12 }, (_, i) => ({ maand: `${j}-${String(i + 1).padStart(2, '0')}`, omzet: 0, facturen: 0, bonnetjes: 0, ontvangen: 0, aankopen: 0, materiaal: 0, kosten: 0, investeringen: 0 }));
  const zet = (maand, k, v) => { const m = maanden.find(x => x.maand === maand); if (m) m[k] += v || 0; };
  for (const r of db.prepare(`SELECT substr(afgerekend_op, 1, 7) maand, afgerekend_soort asoort, COUNT(*) n, SUM(afgerekend_bedrag) b FROM dossiers
    WHERE afgerekend_op IS NOT NULL AND substr(afgerekend_op, 1, 4) = ? AND NOT ${VIA_VERKOOP('dossiers')} GROUP BY maand, afgerekend_soort`).all(j)) {
    zet(r.maand, 'omzet', r.b); zet(r.maand, r.asoort === 'bonnetje' ? 'bonnetjes' : 'facturen', r.n);
  }
  // losse verkoop: omzet op de verkoopdatum (26-09: inclusief de dossiers die
  // via die verkoop afgerekend werden; die tellen hierboven niet). Ontvangen
  // op de betaaldatum: een bonnetje meteen, een factuur (29-09) later.
  for (const r of db.prepare(`SELECT substr(datum, 1, 7) maand, soort, COUNT(*) n, SUM(totaal) b FROM verkopen
    WHERE geannuleerd_op IS NULL AND substr(datum, 1, 4) = ? GROUP BY maand, soort`).all(j)) {
    zet(r.maand, 'omzet', r.b); zet(r.maand, r.soort === 'factuur' ? 'facturen' : 'bonnetjes', r.n);
  }
  for (const r of db.prepare(`SELECT substr(betaald_op, 1, 7) maand, SUM(totaal) b FROM verkopen
    WHERE geannuleerd_op IS NULL AND betaald_op IS NOT NULL AND substr(betaald_op, 1, 4) = ? GROUP BY maand`).all(j)) zet(r.maand, 'ontvangen', r.b);
  for (const r of db.prepare(`SELECT substr(betaald_op, 1, 7) maand, SUM(afgerekend_bedrag) b FROM dossiers
    WHERE betaald_op IS NOT NULL AND afgerekend_op IS NOT NULL AND substr(betaald_op, 1, 4) = ? AND NOT ${VIA_VERKOOP('dossiers')} GROUP BY maand`).all(j)) zet(r.maand, 'ontvangen', r.b);
  for (const r of db.prepare(`SELECT substr(a.datum, 1, 7) maand, SUM(${AANKOOP_BEDRAG}) b, SUM(${MATERIAAL}) m, SUM(${KOSTEN}) k, SUM(${INVESTERING}) i FROM aankopen a
    WHERE a.besteld_op IS NOT NULL AND a.geannuleerd_op IS NULL AND substr(a.datum, 1, 4) = ? GROUP BY maand`).all(j)) {
    zet(r.maand, 'aankopen', r.b); zet(r.maand, 'materiaal', r.m); zet(r.maand, 'kosten', r.k); zet(r.maand, 'investeringen', r.i);
  }
  // saldo = wat binnenkwam − alles wat buitenging (ook investeringen); winst zonder investeringen
  const rijen = maanden.map(m => ({ ...m, omzet: r2(m.omzet), ontvangen: r2(m.ontvangen), aankopen: r2(m.aankopen), materiaal: r2(m.materiaal), kosten: r2(m.kosten),
    investeringen: r2(m.investeringen), saldo: r2(m.ontvangen - m.aankopen - m.investeringen) }));
  const som = k => r2(rijen.reduce((t, m) => t + m[k], 0));
  const totaal = { omzet: som('omzet'), ontvangen: som('ontvangen'), aankopen: som('aankopen'), materiaal: som('materiaal'), kosten: som('kosten'), investeringen: som('investeringen'), saldo: som('saldo'), facturen: som('facturen'), bonnetjes: som('bonnetjes') };
  const winst = r2(totaal.omzet - totaal.aankopen);
  // gratis geleverd (25-09): geen omzet; aantal, waarde en echte kost apart
  const gr = marges(db, jaar).rijen.filter(x => x.afgerekend_soort === 'gratis');
  const gratis = { aantal: gr.length, waarde: r2(gr.reduce((t, x) => t + (x.waarde || 0), 0)), kost: r2(gr.reduce((t, x) => t + x.kost, 0)),
    arbeid: r2(gr.reduce((t, x) => t + x.arbeid, 0)), onvolledig: gr.some(x => x.onvolledig) };
  // 23-12: voorraad grondstoffen (vastgelegde voorraadlijsten 31/12): enkel wat verbruikt is, is kost
  const voorraad = voorraadwijziging(db, jaar);
  return { jaar: Number(jaar), jaren: beschikbareJaren(db), maanden: rijen, per_categorie: aankopenPerCategorie(db, jaar), totaal: { ...totaal, winst, winst_na_voorraad: voorraad ? r2(winst + voorraad.wijziging) : null }, voorraad, gratis, drempels: drempels(db, Number(jaar), { omzet: totaal.omzet, winst: voorraad ? r2(winst + voorraad.wijziging) : winst }) };
}

const KLANTNAAM = `CASE WHEN k.type = 'zakelijk' AND NULLIF(k.bedrijfsnaam,'') IS NOT NULL THEN k.bedrijfsnaam
  ELSE TRIM(COALESCE(k.voornaam,'') || ' ' || COALESCE(k.naam,'')) END`;

// Opvolging: facturen die nog niet betaald zijn (met ouderdom),
// klantopdrachten die klaar zijn maar nog niet afgerekend, en (29-09)
// klantopdrachten die afgerekend/gratis zijn maar nog niet geleverd.
export function opvolging(db, leesDossiers) {
  const vandaag = Date.parse(new Date().toISOString().slice(0, 10));
  const onbetaald = db.prepare(`SELECT d.id, d.nummer, d.titel, d.afgerekend_nummer, d.afgerekend_op, d.afgerekend_bedrag, d.afrekening_vervaldatum AS vervaldatum, d.klant_id, ${KLANTNAAM} klant, k.email
    FROM dossiers d LEFT JOIN klanten k ON k.id = d.klant_id
    WHERE d.afgerekend_op IS NOT NULL AND d.betaald_op IS NULL ORDER BY d.afgerekend_op`).all()
    .map(d => ({ ...d, dagen_open: Math.max(0, Math.round((vandaag - Date.parse(d.afgerekend_op)) / 864e5)),
      // factuur van het ERP (29-09): vervallen na de vervaldatum
      vervallen: !!d.vervaldatum && Date.parse(d.vervaldatum) < vandaag }))
    // dossier op een factuur van een losse verkoop: die verkoop staat hieronder
    .filter(d => !db.prepare(`SELECT 1 FROM verkoop_regels vr JOIN verkopen v ON v.id = vr.verkoop_id WHERE vr.dossier_id = ? AND v.geannuleerd_op IS NULL AND v.nummer = ?`).get(d.id, d.afgerekend_nummer));
  // factuur van een losse verkoop (29-09), nog niet betaald
  for (const v of db.prepare(`SELECT v.id, v.nummer, v.datum, v.totaal, v.vervaldatum, v.omschrijving, v.klant_id, ${KLANTNAAM} klant, k.email
    FROM verkopen v LEFT JOIN klanten k ON k.id = v.klant_id WHERE v.soort = 'factuur' AND v.betaald_op IS NULL AND v.geannuleerd_op IS NULL`).all()) {
    onbetaald.push({ id: `v${v.id}`, verkoop_id: v.id, nummer: null, titel: v.omschrijving || 'Losse verkoop', afgerekend_nummer: v.nummer, afgerekend_op: v.datum,
      afgerekend_bedrag: v.totaal, vervaldatum: v.vervaldatum, klant_id: v.klant_id, klant: v.klant, email: v.email,
      dagen_open: Math.max(0, Math.round((vandaag - Date.parse(v.datum)) / 864e5)), vervallen: !!v.vervaldatum && Date.parse(v.vervaldatum) < vandaag });
  }
  onbetaald.sort((a, b) => String(a.afgerekend_op).localeCompare(String(b.afgerekend_op)));
  const alle = leesDossiers();
  const teAfrekenen = alle.filter(d => d.soort === 'klant' && ['klaar', 'deels', 'geleverd'].includes(d.fase))
    .map(d => ({ id: d.id, nummer: d.nummer, titel: d.titel, klant: d.klant, klant_id: d.klant_id, fase: d.fase, totaal: d.totaal, volledig: d.volledig }));
  // 29-09: afgerekend (of gratis) maar nog niet geleverd — enkel als het
  // ertoe doet (zie nogTeLeveren): artikelen uit voorraad, of de rest van een
  // begonnen levering.
  const teLeveren = alle.filter(d => d.soort === 'klant' && ['afgerekend', 'betaald', 'gratis'].includes(d.fase) && ['geen', 'deels'].includes(d.lever_status))
    .map(d => ({ d, artikelen: nogTeLeveren(leverbaar(db, d.id, leesRegelsVan(db, d.id)), d.lever_status) }))
    .filter(({ artikelen }) => artikelen.length)
    .map(({ d, artikelen }) => ({ id: d.id, nummer: d.nummer, titel: d.titel, klant: d.klant, klant_id: d.klant_id, fase: d.fase, lever_status: d.lever_status,
      artikelen,
      sinds: d.afgerekend_op || d.gratis_op, dagen: Math.max(0, Math.round((vandaag - Date.parse(d.afgerekend_op || d.gratis_op)) / 864e5)) }))
    .sort((a, b) => String(a.sinds).localeCompare(String(b.sinds)));
  return {
    onbetaald, onbetaald_totaal: r2(onbetaald.reduce((t, d) => t + (d.afgerekend_bedrag || 0), 0)),
    te_afrekenen: teAfrekenen, te_afrekenen_totaal: r2(teAfrekenen.reduce((t, d) => t + (d.totaal || 0), 0)),
    te_leveren: teLeveren,
  };
}

// Marge per afgerekend klantdossier: afgerekend bedrag tegenover de ECHTE
// kost die het ERP kent:
// - printwerk: productiekost van de voltooide printopdrachten (filament aan
//   inkoopprijs, elektriciteit, machine, BMCU, mislukte pogingen), arbeid apart
// - geleverde artikelen uit voorraad: de partijprijs van wat uitgeboekt werd
// Onvolledig = een printregel zonder gemeten productiekost, of een geleverd
// artikel zonder partijprijs.
export function marges(db, jaar) {
  // ook "gratis geleverd" (25-09): bedrag € 0, soort 'gratis', waarde = werkbon
  const dossiers = db.prepare(`SELECT d.id, d.nummer, d.titel, COALESCE(d.afgerekend_op, d.gratis_op) AS afgerekend_op,
      CASE WHEN d.gratis_op IS NOT NULL THEN 0 ELSE d.afgerekend_bedrag END AS afgerekend_bedrag,
      CASE WHEN d.gratis_op IS NOT NULL THEN 'gratis' ELSE d.afgerekend_soort END AS afgerekend_soort, d.gratis_waarde AS waarde, d.filament_inkoop, d.soort, d.klant_id, ${KLANTNAAM} klant
    FROM dossiers d LEFT JOIN klanten k ON k.id = d.klant_id
    WHERE (d.afgerekend_op IS NOT NULL OR d.gratis_op IS NOT NULL) AND substr(COALESCE(d.afgerekend_op, d.gratis_op), 1, 4) = ?
    ORDER BY COALESCE(d.afgerekend_op, d.gratis_op) DESC, d.id DESC`).all(String(jaar));
  const printregels = db.prepare(`SELECT id, aantal FROM dossier_regels WHERE dossier_id = ? AND type = 'printen'`);
  const opdrachten = db.prepare(`SELECT * FROM printopdrachten WHERE dossier_regel_id = ? AND voltooid_op IS NOT NULL`);
  const details = [];   // 15-10: kostenopbouw over het jaar
  const artikelKost = db.prepare(`SELECT SUM(-m.aantal * p.prijs_per_eenheid) kost, SUM(CASE WHEN p.prijs_per_eenheid IS NULL THEN 1 ELSE 0 END) zonder_prijs
    FROM voorraad_mutaties m JOIN levering_regels lr ON lr.id = m.bron_id JOIN leveringen l ON l.id = lr.levering_id
    LEFT JOIN voorraad_partijen p ON p.id = m.partij_id
    WHERE m.bron_type = 'levering_regel' AND m.aantal < 0 AND l.dossier_id = ?`);
  const rijen = dossiers.map(d => {
    let print = 0, arbeid = 0, onvolledig = false;
    const redenen = new Set();
    for (const r of printregels.all(d.id)) {
      const ops = opdrachten.all(r.id).filter(o => o.productiekost_stuk != null);
      if (!ops.length) { onvolledig = true; redenen.add('printwerk zonder metingen'); continue; }
      for (const o of ops) {
        print += o.productiekost_stuk * o.aantal_goed; arbeid += (o.arbeid_stuk || 0) * o.aantal_goed;
        details.push(kostDetail(db, o));
        if (o.kost_onvolledig) { onvolledig = true; redenen.add(o.kost_ontbreekt ? `ontbreekt: ${o.kost_ontbreekt}` : 'productiekost onvolledig'); }
      }
    }
    const a = artikelKost.get(d.id);
    if (a?.zonder_prijs) { onvolledig = true; redenen.add('artikel zonder inkoopprijs'); }
    const kost = r2(print + (a?.kost || 0));
    const marge = r2(d.afgerekend_bedrag - kost);
    const margeArbeid = r2(marge - arbeid);
    // 08-10: wat het printuurmodel voor deze regels zou vragen (vergelijking)
    let nieuw = null;
    if (d.afgerekend_soort !== 'gratis') {
      try {
        const b = berekenMetDb(db, leesRegelsVan(db, d.id), { stand: 'schatting', filamentInkoop: !!d.filament_inkoop, onderdelen: d.soort === 'klant', klantId: d.soort === 'klant' ? d.klant_id : null, vergelijk: false });
        if (b.model === 'printuur' && b.volledig) nieuw = b.totaal;
      } catch { /* tarieven onvolledig: geen vergelijking */ }
    }
    return { ...d, nieuw_model: nieuw, kost_print: r2(print), kost_artikelen: r2(a?.kost || 0), kost, arbeid: r2(arbeid), marge, marge_met_arbeid: margeArbeid,
      marge_pct: d.afgerekend_bedrag > 0 ? Math.round(marge / d.afgerekend_bedrag * 1000) / 10 : null,
      onvolledig, redenen: [...redenen] };
  });
  // losse verkopen (26-09): enkel het deel ZONDER dossierregels (een dossier
  // dat via de verkoop afgerekend werd, staat hierboven als eigen rij met zijn
  // eigen kost). Kost = partijprijs uit voorraad + productiekost van de
  // verkochte printopdrachten.
  for (const v of db.prepare(`SELECT v.id, v.nummer AS afrekening, v.datum AS afgerekend_op, v.totaal, v.omschrijving, ${KLANTNAAM} klant,
        (SELECT COUNT(*) FROM verkoop_regels r WHERE r.verkoop_id = v.id AND r.soort <> 'dossier') AS eigen_regels
      FROM verkopen v LEFT JOIN klanten k ON k.id = v.klant_id WHERE v.geannuleerd_op IS NULL AND substr(v.datum, 1, 4) = ?`).all(String(jaar))) {
    if (!v.eigen_regels) continue;
    const k = kostVan(db, v.id);
    const bedrag = r2(v.totaal - k.dossierdeel);
    const marge = r2(bedrag - k.kost);
    rijen.push({ id: `v${v.id}`, verkoop_id: v.id, nummer: v.afrekening, titel: v.omschrijving || 'Losse verkoop', afgerekend_op: v.afgerekend_op,
      afgerekend_bedrag: bedrag, afgerekend_soort: 'verkoop', waarde: null, klant: v.klant, kost_print: 0, kost_artikelen: k.kost, kost: k.kost, arbeid: k.arbeid,
      marge, marge_met_arbeid: r2(marge - k.arbeid), marge_pct: bedrag > 0 ? Math.round(marge / bedrag * 1000) / 10 : null,
      onvolledig: k.onvolledig, redenen: k.onvolledig ? ['een inkoopprijs of productiekost ontbreekt'] : [] });
  }
  rijen.sort((x, y) => String(y.afgerekend_op).localeCompare(String(x.afgerekend_op)));
  const som = k => r2(rijen.reduce((t, x) => t + (x[k] || 0), 0));
  const vgl = rijen.filter(x => x.nieuw_model != null);
  const vergelijking = vgl.length ? { dossiers: vgl.length, afgerekend: r2(vgl.reduce((t, x) => t + x.afgerekend_bedrag, 0)),
    nieuw: r2(vgl.reduce((t, x) => t + x.nieuw_model, 0)) } : null;
  return { jaar: Number(jaar), rijen, vergelijking, opbouw: details.length ? telOpbouw(details) : null, totaal: { bedrag: som('afgerekend_bedrag'), kost: som('kost'), arbeid: som('arbeid'), marge: som('marge'), marge_met_arbeid: som('marge_met_arbeid') } };
}
