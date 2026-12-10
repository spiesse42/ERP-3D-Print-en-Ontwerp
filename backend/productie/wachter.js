// ═══════════════════════════════════════════════════════════════════════
// PRINTERWACHTER — één lus in de backend (stap 6a)
// ═══════════════════════════════════════════════════════════════════════
// Vervangt de logica van usePrinterData.js (browser) en sampler.js uit het
// oude pakket: werkt dus ook zonder open tabblad en zonder dubbele acties
// vanaf gsm + pc (domeinmodel → "Printerwachter").
// - leest elke PRINTERWACHTER_MS (standaard 15 s) alle gekoppelde printers
//   in één Home Assistant-aanroep
// - start van een print → nieuwe PRINTRUN; einde → run afsluiten
// - lessen uit het oude pakket: een einde (klaar/mislukt/geannuleerd) telt
//   pas na 2 opeenvolgende metingen (debounce), en een valse annulatie
//   herstelt zichzelf (zelfde bestand binnen 15 min opnieuw bezig → dezelfde
//   run loopt verder)
// - wattmeting bij elke tik; kWh = verschil van de kWh-meter, anders de
//   trapeziumregel over de wattmetingen (gaten > 120 s tellen niet mee)
import { meldingVoor, stuurMelding } from './meldingen.js';
import { getDb } from '../db/index.js';
import { haStaten, haIngesteld, meterOp, haAfbeelding, haCameraBeeld } from '../integraties/homeassistant.js';
import { bewaarRunFoto } from './runfoto.js';
import { leesPrinter, werkendeEntiteit } from './adapters.js';

export const INTERVAL_MS = () => Number(process.env.PRINTERWACHTER_MS) || 15000;
const MAX_GAT_S = 120;
// Valse annulatie herstellen: enkel als de printer binnen enkele minuten
// hetzelfde bestand weer print. Langer = een echte herprint (bv. na een
// mislukte poging), en die hoort een eigen run te krijgen (25-09).
const HERSTEL_MIN = 5;
const EINDE_NA = 2;
// Een einde telt pas als de printer zo lang (en minstens EINDE_NA metingen)
// niet meer print: korte wissels van de status (multicolor, opwarmen)
// breken een run niet meer in tweeën (25-09, Kobra S1).
const EINDE_MS = () => (process.env.PRINTERWACHTER_EINDE_S != null ? Number(process.env.PRINTERWACHTER_EINDE_S) : 120) * 1000;

const cache = new Map();      // printer_id → { lezing, bijgewerkt_op, fout }
const eindTeller = new Map(); // printer_id → { n, sinds, reden } opeenvolgende "einde"-metingen
const laatstVrij = new Map(); // printer_id → laatste tijdstip waarop de printer NIET printte
// 08-12: laatste voortgang per lopende run (nieuwe print herkennen zonder lange pauze)
const laatsteVoortgang = new Map(); // printer_id → { runId, voortgang, bestand, hoog_op }
const aanTeVullen = new Set(); // onvolledige runs: kWh aanvullen uit de HA-geschiedenis
export const liveCache = () => cache;

const nu = () => new Date().toISOString();

export function kwhUitMetingen(db, runId) {
  // enkel metingen vanaf de (eventueel gecorrigeerde) starttijd
  const m = db.prepare(`SELECT watt, tijdstip FROM wattmetingen WHERE run_id = ?
    AND julianday(tijdstip) >= COALESCE((SELECT julianday(gestart_op) FROM printruns WHERE id = ?), 0) - 1e-8 ORDER BY tijdstip`).all(runId, runId);
  let joule = 0;
  for (let i = 1; i < m.length; i++) {
    const dt = Math.min((Date.parse(m[i].tijdstip) - Date.parse(m[i - 1].tijdstip)) / 1000, MAX_GAT_S);
    if (dt > 0) joule += ((m[i].watt + m[i - 1].watt) / 2) * dt;
  }
  return joule / 3.6e6;
}

// kWh van een run: verschil van de kWh-meter als die al versprongen is;
// zolang de meter niet verspringt (stekkers werken hun stand soms maar af
// en toe of in grote stappen bij) de wattmetingen (stap 6b).
export function kwhVanRun(db, run, kwhMeterNu = null) {
  const eind = run.kwh_eind ?? kwhMeterNu;
  if (run.kwh_start != null && eind != null && eind - run.kwh_start > 0) return eind - run.kwh_start;
  return kwhUitMetingen(db, run.id);
}

// Onvolledige run (gestart vóór de wachter hem zag): de meterstand op het
// starttijdstip opvragen in de geschiedenis van Home Assistant (stap 6b).
export async function vulAan(db, runId) {
  const run = db.prepare('SELECT r.*, p.kwh_entity FROM printruns r JOIN printers p ON p.id = r.printer_id WHERE r.id = ?').get(runId);
  if (!run?.kwh_entity) return { ok: false, reden: 'Geen kWh-meter ingesteld voor deze printer' };
  const start = await meterOp(run.kwh_entity, run.gestart_op);
  if (start == null) return { ok: false, reden: 'Geen meterstand gevonden in de geschiedenis van Home Assistant rond het starttijdstip' };
  let eind = run.kwh_eind;
  if (run.geeindigd_op && eind == null) eind = await meterOp(run.kwh_entity, run.geeindigd_op);
  db.prepare('UPDATE printruns SET kwh_start = ?, kwh_eind = COALESCE(?, kwh_eind), onvolledig = 0, aangevuld = 1 WHERE id = ?').run(start, eind, run.id);
  if (run.geeindigd_op) {
    const na = db.prepare('SELECT * FROM printruns WHERE id = ?').get(run.id);
    db.prepare('UPDATE printruns SET kwh = ? WHERE id = ?').run(Math.round(kwhVanRun(db, na) * 10000) / 10000, run.id);
  }
  return { ok: true, kwh_start: start };
}

export function openRun(db, printerId) {
  return db.prepare(`SELECT * FROM printruns WHERE printer_id = ? AND uitkomst = 'bezig' ORDER BY id DESC LIMIT 1`).get(printerId) || null;
}

export function startRun(db, printer, { bestand = null, kwh = null, gestart_op = null, bron = 'automatisch', onvolledig = false } = {}) {
  const id = db.prepare(`INSERT INTO printruns (printer_id, gestart_op, bestand, kwh_start, bron, onvolledig) VALUES (?,?,?,?,?,?)`)
    .run(printer.id, gestart_op || nu(), bestand, kwh, bron, onvolledig ? 1 : 0).lastInsertRowid;
  return Number(id);
}

export function sluitRun(db, run, uitkomst, kwhMeter = null, eind = null) {
  const kwhEind = kwhMeter ?? null;
  const kwh = kwhVanRun(db, { ...run, kwh_eind: kwhEind });
  db.prepare(`UPDATE printruns SET uitkomst = ?, geeindigd_op = ?, kwh_eind = ?, kwh = ? WHERE id = ?`)
    .run(uitkomst, eind || nu(), kwhEind, Math.round(kwh * 10000) / 10000, run.id);
}

// 08-12: is dit een NIEUWE print terwijl de vorige run nog openstaat? (de
// volgende print binnen de 2 minuten van het einde-uitstel gestart, bv. plaat
// gewisseld en meteen herstart). Tekens: de voortgang valt terug van ±100 %
// naar het begin, of de printer print een ander bestand.
// 10-12: enkel als déze run zelf gelopen heeft (voortgang onder 95 gezien en
// daarna ±100 % gehaald). Bij de start van een print meldt de printer
// tijdens opwarmen/kalibreren/filament laden vaak nog de 100 % en de
// bestandsnaam van de vorige taak — dat gaf telkens een extra run van 0-6 min.
export function nieuwePrint(vorig, lezing) {
  if (!vorig?.gelopen || vorig.voortgang == null || vorig.voortgang < 95) return false;
  const v = lezing.voortgang;
  const terug = v != null && v < 50;
  const ander = !!(vorig.bestand && lezing.bestand && vorig.bestand !== lezing.bestand);
  return terug || ander;
}

const RANG = { vrij: 0, klaar: 1, geannuleerd: 2, mislukt: 3 };

// Starttijd van een run die al liep toen de wachter hem zag: nooit vóór het
// laatste moment waarop de printer vrij was, en nooit vóór het einde van de
// vorige run op die printer (25-09: de Kobra gaf bij een nieuwe print nog
// de verstreken tijd van de vorige → overlappende runs, kWh dubbel geteld).
export function begrensStart(db, printerId, gestart) {
  if (!gestart) return null;
  const vorige = db.prepare(`SELECT MAX(geeindigd_op) t FROM printruns WHERE printer_id = ? AND geeindigd_op IS NOT NULL`).get(printerId)?.t;
  const grenzen = [laatstVrij.get(printerId), vorige].filter(Boolean).map(Date.parse);
  const t = Math.max(Date.parse(gestart), ...grenzen);
  return new Date(Math.min(t, Date.now())).toISOString();
}

function verwerk(db, printer, lezing) {
  const run = openRun(db, printer.id);
  const actief = lezing.status === 'bezig' || lezing.status === 'pauze';
  const einde = ['klaar', 'vrij', 'mislukt', 'geannuleerd'].includes(lezing.status);
  let runId = run?.id ?? null;
  let gesloten = null;   // 25-10: uitkomst als de run nu afgesloten werd (meldingen)

  if (!actief && lezing.status !== 'offline' && lezing.status !== 'onbekend') laatstVrij.set(printer.id, nu());
  if (actief) {
    // 08-12: vorige print klaar en meteen een nieuwe gestart → vorige run sluiten (klaar), nieuwe beginnen
    const vorig = laatsteVoortgang.get(printer.id);
    if (run && vorig?.runId === run.id && nieuwePrint(vorig, lezing)) {
      const e = eindTeller.get(printer.id);
      sluitRun(db, run, 'klaar', lezing.kwh_meter, e?.sinds ? new Date(e.sinds).toISOString() : vorig.hoog_op || null);
      gesloten = 'klaar';
      runId = startRun(db, printer, { bestand: lezing.bestand, kwh: lezing.kwh_meter });
      laatsteVoortgang.set(printer.id, { runId, voortgang: lezing.voortgang, bestand: lezing.bestand, hoog_op: null, gelopen: lezing.voortgang != null && lezing.voortgang < 95 });
      if (lezing.bestand) db.prepare('UPDATE printruns SET bestand = ? WHERE id = ?').run(lezing.bestand, runId);
      eindTeller.delete(printer.id);
      if (lezing.watt != null && lezing.watt >= 0) db.prepare('INSERT INTO wattmetingen (run_id, tijdstip, watt) VALUES (?,?,?)').run(runId, nu(), lezing.watt);
      return gesloten;
    }
    eindTeller.delete(printer.id);
    if (!run) {
      // valse annulatie? zelfde bestand kort na een mislukte/geannuleerde run
      const vorige = db.prepare(`SELECT * FROM printruns WHERE printer_id = ? ORDER BY id DESC LIMIT 1`).get(printer.id);
      const recent = vorige?.geeindigd_op && (Date.now() - Date.parse(vorige.geeindigd_op)) < HERSTEL_MIN * 60000;
      if (vorige && recent && ['mislukt', 'geannuleerd'].includes(vorige.uitkomst) && (vorige.bestand || null) === (lezing.bestand || null)) {
        db.prepare(`UPDATE printruns SET uitkomst = 'bezig', geeindigd_op = NULL, kwh_eind = NULL, kwh = NULL WHERE id = ?`).run(vorige.id);
        runId = vorige.id;
      } else {
        // Gestart terwijl de wachter niet liep? Starttijd van de printer gebruiken
        // en de run als onvolledig markeren (kWh van vóór de detectie ontbreekt).
        let gestart = null;
        if (lezing.gestart_op && Date.parse(lezing.gestart_op) < Date.now() && Date.now() - Date.parse(lezing.gestart_op) < 48 * 3600e3) gestart = lezing.gestart_op;
        else if (lezing.verstreken_min > 0) gestart = new Date(Date.now() - lezing.verstreken_min * 60000).toISOString();
        gestart = begrensStart(db, printer.id, gestart);
        const gemist = gestart && Date.now() - Date.parse(gestart) > 3 * INTERVAL_MS();
        runId = startRun(db, printer, { bestand: lezing.bestand, kwh: lezing.kwh_meter, gestart_op: gestart, onvolledig: gemist });
        if (gemist && printer.kwh_entity) aanTeVullen.add(runId);
      }
    }
    const w0 = laatsteVoortgang.get(printer.id);
    const w = w0?.runId === runId ? w0 : null;
    const gelopen = !!w?.gelopen || (lezing.voortgang != null && lezing.voortgang < 95);
    laatsteVoortgang.set(printer.id, { runId, voortgang: lezing.voortgang ?? w?.voortgang ?? null,
      bestand: lezing.bestand || w?.bestand || null, gelopen,
      hoog_op: lezing.voortgang >= 95 ? (w?.hoog_op || nu()) : null });
    // 10-12: zolang de run nog niet echt liep, mag de bestandsnaam nog wijzigen
    // (eerst nog de naam van de vorige taak, daarna de echte)
    if (lezing.bestand) db.prepare(gelopen && w?.gelopen ? 'UPDATE printruns SET bestand = COALESCE(bestand, ?) WHERE id = ?' : 'UPDATE printruns SET bestand = ? WHERE id = ?').run(lezing.bestand, runId);
    if (lezing.gewicht_g != null) db.prepare('UPDATE printruns SET gewicht_g = ? WHERE id = ?').run(lezing.gewicht_g, runId);
  } else if (einde && run) {
    // De sterkste reden die we tijdens het einde zagen telt: mislukt >
    // geannuleerd > klaar > vrij (bv. Kobra: Stopping → Done → Stoped).
    const e = eindTeller.get(printer.id) || { n: 0, sinds: Date.now(), reden: null };
    e.n += 1;
    if (RANG[lezing.status] > (RANG[e.reden] ?? -1)) e.reden = lezing.status;
    eindTeller.set(printer.id, e);
    if (e.n >= EINDE_NA && Date.now() - e.sinds >= EINDE_MS()) {
      const uitkomst = e.reden === 'mislukt' || e.reden === 'geannuleerd' ? e.reden : 'klaar';
      if (lezing.gewicht_g != null) db.prepare('UPDATE printruns SET gewicht_g = ? WHERE id = ?').run(lezing.gewicht_g, run.id);
      sluitRun(db, run, uitkomst, lezing.kwh_meter);
      eindTeller.delete(printer.id);
      runId = null;
      gesloten = uitkomst;
    }
  }
  // wattmeting bij een lopende run (ook een manueel gestarte)
  if (runId && lezing.watt != null && lezing.watt >= 0) {
    db.prepare('INSERT INTO wattmetingen (run_id, tijdstip, watt) VALUES (?,?,?)').run(runId, nu(), lezing.watt);
  }
  return gesloten;
}

export async function tik() {
  const db = getDb();
  const printers = db.prepare(`SELECT * FROM printers WHERE actief = 1`).all()
    .filter(p => p.koppeling !== 'manueel' || p.watt_entity || p.kwh_entity);
  if (!printers.length) return;
  if (!haIngesteld()) {
    for (const p of printers) cache.set(p.id, { lezing: null, bijgewerkt_op: nu(), fout: 'Home Assistant is niet ingesteld' });
    return;
  }
  let staten;
  try { staten = await haStaten(); } catch (e) {
    for (const p of printers) cache.set(p.id, { ...(cache.get(p.id) || {}), bijgewerkt_op: nu(), fout: e.message });
    return;
  }
  for (const p of printers) {
    try {
      const lezing = leesPrinter(p, staten);
      if (p.koppeling === 'manueel') {
        // enkel meters; start/stop gebeurt met de knop
        lezing.status = openRun(db, p.id) ? 'bezig' : 'vrij';
        const run = openRun(db, p.id);
        if (run && lezing.watt != null) db.prepare('INSERT INTO wattmetingen (run_id, tijdstip, watt) VALUES (?,?,?)').run(run.id, nu(), lezing.watt);
      } else {
        const vorig = cache.get(p.id)?.lezing?.status;
        const gesloten = db.transaction(() => verwerk(db, p, lezing))();
        // 25-10: melding op de gsm (pauze, mislukt, eventueel klaar)
        const m = meldingVoor(db, p, vorig, lezing, gesloten);
        if (m) stuurMelding(db, m).catch(e => console.error('[printerwachter] melding', e.message));
      }
      cache.set(p.id, { lezing, bijgewerkt_op: nu(), fout: null });
      await runFoto(db, p, staten);
      for (const id of [...aanTeVullen]) {
        aanTeVullen.delete(id);
        try { await vulAan(db, id); } catch (e) { console.error('[printerwachter] aanvullen', e.message); }
      }
    } catch (e) {
      console.error('[printerwachter]', p.naam, e.message);
      cache.set(p.id, { ...(cache.get(p.id) || {}), bijgewerkt_op: nu(), fout: e.message });
    }
  }
}

// ── foto per run (11-10): om achteraf te zien welk object geprint werd ────
// 1) de voorbeeldafbeelding van de print (image-entiteit van de printer, bv.
//    Bambu Lab "cover image"), zodra de run een paar minuten loopt
// 2) anders een camerabeeld kort na het einde (camera van de printer)
// Eén poging per run en bron; mislukt = geen foto, nooit een fout.
const fotoGeprobeerd = new Set();
function beeldEntiteit(p, staten) {
  if (!p.ha_prefix) return null;
  const pre = `image.${String(p.ha_prefix).replace(/^[a-z_]+\./, '')}`;
  const ids = [...staten.keys()].filter(k => k.startsWith(pre));
  return ids.find(k => /cover|omslag|voorbeeld|afbeelding|thumbnail/i.test(k)) || ids[0] || null;
}
async function runFoto(db, p, staten) {
  const open = db.prepare(`SELECT id, gestart_op FROM printruns WHERE printer_id = ? AND uitkomst = 'bezig' ORDER BY id DESC LIMIT 1`).get(p.id);
  const ent = beeldEntiteit(p, staten);
  if (open && ent && !fotoGeprobeerd.has(`b${open.id}`) && Date.now() - Date.parse(open.gestart_op) > 3 * 60000) {
    fotoGeprobeerd.add(`b${open.id}`);
    try { if (!db.prepare('SELECT foto FROM printruns WHERE id = ?').get(open.id)?.foto) bewaarRunFoto(db, open.id, await haAfbeelding(ent)); }
    catch (e) { console.error('[printerwachter] voorbeeldafbeelding', e.message); }
  }
  if (!p.camera_entity) return;
  const klaar = db.prepare(`SELECT id FROM printruns WHERE printer_id = ? AND uitkomst <> 'bezig' AND foto IS NULL AND geeindigd_op >= ? ORDER BY id DESC LIMIT 1`)
    .get(p.id, new Date(Date.now() - 15 * 60000).toISOString());
  if (klaar && !fotoGeprobeerd.has(`c${klaar.id}`)) {
    fotoGeprobeerd.add(`c${klaar.id}`);
    try { bewaarRunFoto(db, klaar.id, await haCameraBeeld(werkendeEntiteit(p.camera_entity, staten))); }
    catch (e) { console.error('[printerwachter] camerabeeld', e.message); }
  }
}

let timer = null;
export function startWachter() {
  if (timer) return;
  const lus = () => tik().catch(e => console.error('[printerwachter]', e.message));
  lus();
  timer = setInterval(lus, INTERVAL_MS());
  console.log(`Printerwachter gestart (elke ${INTERVAL_MS() / 1000} s)`);
}
export function stopWachter() { if (timer) clearInterval(timer); timer = null; cache.clear(); eindTeller.clear(); laatstVrij.clear(); laatsteVoortgang.clear(); }
