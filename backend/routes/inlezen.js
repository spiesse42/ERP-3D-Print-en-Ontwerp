// ═══════════════════════════════════════════════════════════════════════
// /api/inkoop/inlezen — factuur of bonnetje inlezen met Gemini (stap 3c)
// ═══════════════════════════════════════════════════════════════════════
// POST /                 bestand (PDF/foto) → Gemini leest → voorstel (niets bewaard,
//                        stap 7: of een UBL-XML (Peppol / Accountable-export) → zonder Gemini
//                        behalve het bestand tijdelijk, voor het voorbeeld en de bijlage)
// GET  /:token/bestand   het tijdelijke bestand (voorbeeld naast het nakijkscherm)
// POST /:token/bevestig  nagekeken gegevens → aankoop + bijlage, in één keer
import { Router } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDb, bijlagenMap } from '../db/index.js';
import { DomeinFout, isFkFout } from '../domein/hulp.js';
import { logGebeurtenis } from '../domein/historiek.js';
import { koppel, bevestig, catalogusVoorInstructie } from '../domein/factuurherkenning.js';
import { leesFactuurMetGemini, maakInstructie, GEMINI_MODEL } from '../integraties/gemini.js';
import { isUbl, leesUbl } from '../integraties/ubl.js';
import { pdfTekst, leesAccountablePreview } from '../integraties/pdftekst.js';
import { vulKoersAan, haalKoers, normMunt } from '../integraties/wisselkoers.js';
import JSZip from 'jszip';

const r = Router();
const TYPES = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif' };
const XML = f => /xml/i.test(f.mimetype) || /\.xml$/i.test(f.originalname || '');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 }, fileFilter: (req, f, cb) => cb(null, !!TYPES[f.mimetype] || XML(f)) });
const tmpMap = () => path.join(bijlagenMap(), 'tmp');
const geldigToken = t => /^[0-9a-f-]{36}$/.test(t || '');

function leesMeta(token) {
  if (!geldigToken(token)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(tmpMap(), `${token}.json`), 'utf8')); } catch { return null; }
}
// Tijdelijke bestanden ouder dan een dag opruimen (niet bevestigd).
function ruimOp() {
  try {
    const grens = Date.now() - 24 * 3600 * 1000;
    // 23-12: bestanden in de inleeswachtrij blijven tot ze afgehandeld zijn
    const bewaar = new Set(getDb().prepare(`SELECT token FROM inlees_wachtrij WHERE status <> 'afgehandeld'`).all().map(x => x.token));
    for (const f of fs.readdirSync(tmpMap())) {
      const p = path.join(tmpMap(), f);
      if (bewaar.has(f.split('.')[0])) continue;
      if (fs.statSync(p).mtimeMs < grens) fs.unlinkSync(p);
    }
  } catch { /* map bestaat nog niet */ }
}

// 23-12: één bestand lezen (PDF/foto via Gemini, UBL zonder) → zelfde antwoord als POST /
async function leesBestand(db, token, { buffer, mimetype, bestandsnaam, ext }, { enkelLokaal = false } = {}) {
  if (ext === '.xml' || /xml/i.test(mimetype)) {
    if (!isUbl(buffer)) throw new DomeinFout('Dit XML-bestand is geen UBL-factuur.');
    const u = leesUbl(buffer, catalogusVoorInstructie(db));
    if (u.creditnota) throw new DomeinFout('Dit is een creditnota: wordt niet ingelezen.');
    if (u.pdf) {
      fs.writeFileSync(path.join(tmpMap(), `${token}.pdf`), u.pdf.data);
      fs.writeFileSync(path.join(tmpMap(), `${token}.json`), JSON.stringify({ bestandsnaam: String(u.pdf.bestandsnaam).slice(0, 200), mimetype: 'application/pdf', ext: '.pdf', grootte: u.pdf.data.length, bron: 'ubl' }));
    } else {
      const m = JSON.parse(fs.readFileSync(path.join(tmpMap(), `${token}.json`), 'utf8'));
      fs.writeFileSync(path.join(tmpMap(), `${token}.json`), JSON.stringify({ ...m, bron: 'ubl' }));
    }
    return { token, bestandsnaam, mimetype, model: null, bron: 'ubl', hoofdmodel: GEMINI_MODEL(), voorstel: koppel(db, u.gelezen), gelezen: u.gelezen };
  }
  // 24-12: PDF-preview van Accountable (vaste opmaak) → zonder Gemini
  if (ext === '.pdf' || /pdf/i.test(mimetype)) {
    const a = leesAccountablePreview(await pdfTekst(buffer));
    if (a) return { token, bestandsnaam, mimetype, model: null, bron: 'tekst', hoofdmodel: GEMINI_MODEL(), voorstel: koppel(db, a), gelezen: a };
  }
  if (enkelLokaal) throw Object.assign(new Error('Gemini nodig'), { geminiNodig: true });   // 24-12: tijdens een Gemini-pauze
  const g = await vulKoersAan(db, await leesFactuurMetGemini({ buffer, mimetype, bestandsnaam, instructie: maakInstructie(catalogusVoorInstructie(db)), wachtrij: true }));
  return { token, bestandsnaam, mimetype, model: g?._model ?? null, hoofdmodel: GEMINI_MODEL(), controle: g?._controle ?? null, voorstel: koppel(db, g), gelezen: g };
}
// uitkomst voor het overzicht van de wachtrij
export function uitkomstVan(v) {
  if (v.documentsoort === 'bestelbon') return v.dubbel ? 'aanwezig_ok' : 'bestelbon';
  if (v.vergelijking) return v.vergelijking.klopt ? 'aanwezig_ok' : 'aanwezig_verschil';
  if (v.mogelijk_dubbel) return 'mogelijk_dubbel';
  if (v.bestelling) return 'bij_bestelling';
  return 'nieuw';
}
// 23-12: in één klik inboeken kan als alles herkend is (geen nieuwe artikelen of filament),
// het geen bestelbon is en de factuur nog niet in het ERP staat
export const inboekbaar = v => v.documentsoort !== 'bestelbon' && !v.munt && !v.creditnota && !v.dubbel && !v.mogelijk_dubbel && !v.bestelling
  && (v.leverancier?.id || v.leverancier?.naam) && v.regels?.length > 0 && v.regels.every(r => r.soort === 'kost' || (r.soort === 'artikel' && r.artikel_id));
const samenvatting = (v, bestandsnaam) => ({ bestandsnaam, inboekbaar: !!inboekbaar(v), creditnota: !!v.creditnota, korting: v.korting?.bedrag ?? null, munt: v.munt?.munt || null, geen_btw: !!v.btw?.geen_btw, btw_bijgerekend: v.btw?.bijgerekend || null, niet_ingedeeld: (v.regels || []).filter(r => !r.categorie_id).length, nieuwe_categorieen: v.nieuwe_categorieen || [], kosten: (v.regels || []).filter(r => r.soort === 'kost').map(r => r.kost_soort), leverancier: v.leverancier?.naam || null, factuurnummer: v.factuurnummer || null, datum: v.datum || null,
  totaal: v.totaal_factuur ?? null, regels: v.regels?.length || 0, klopt: v.klopt, aankoop: v.vergelijking?.aankoop?.nummer || v.mogelijk_dubbel?.nummer || v.bestelling?.nummer || null,
  verschillen: v.vergelijking?.verschillen?.length ?? v.mogelijk_dubbel?.vergelijking?.verschillen?.length ?? null, zonder_pdf: !!(v.vergelijking?.zonder_pdf) });

// 24-12: wat er gelezen werd, opnieuw koppelen met de huidige regels en
// gegevens (categorieën, vergelijking, artikels die intussen bestaan) — zonder
// Gemini. Oudere resultaten bewaarden enkel het voorstel: dat wordt terug
// omgezet naar wat er gelezen werd (met het gekoppelde artikel als hint).
const RES_VERSIE = 2;
function terugVanVoorstel(db, v) {
  const levNaam = v.leverancier?.id ? db.prepare('SELECT naam FROM leveranciers WHERE id = ?').get(v.leverancier.id)?.naam : null;
  return {
    documentsoort: v.documentsoort, factuurnummer: v.factuurnummer, bestelnummer: v.bestelnummer, datum: v.datum, totaal_incl_btw: v.totaal_factuur,
    leverancier: { naam: levNaam || v.leverancier?.naam || null, btw_nummer: v.leverancier?.btw_nummer || null, website: v.leverancier?.website || null },
    regels: (v.regels || []).map(r => {
      const basis = { omschrijving: r.omschrijving, productcode: r.productcode, aantal: r.aantal, prijs_per_eenheid: r.prijs_per_eenheid };
      if (r.soort === 'kost') return { ...basis, soort: 'kost', kost_soort: r.kost_soort };
      if (r.soort === 'nieuw_filament') return { ...basis, soort: 'filament', merk: r.filament?.merk_naam, materiaal: r.filament?.materiaal_naam, kleur: r.filament?.kleur_naam, kleur_hex: r.filament?.kleur_hex };
      if (r.soort === 'nieuw_artikel') return { ...basis, soort: 'artikel', naam_voorstel: r.nieuw_artikel?.naam };
      return { ...basis, soort: 'artikel', _artikel_id: r.artikel_id };
    }),
  };
}
function leesResultaat(token) { return JSON.parse(fs.readFileSync(path.join(tmpMap(), `${token}.res.json`), 'utf8')); }
// opnieuw koppelen + uitkomst/samenvatting in de wachtrij bijwerken
function herkoppel(db, j, aangevuld = null) {
  const r0 = leesResultaat(j.token);
  const gelezen = aangevuld || r0.gelezen || terugVanVoorstel(db, r0.voorstel);
  const nieuw = { ...r0, gelezen, voorstel: koppel(db, gelezen), versie: RES_VERSIE };
  fs.writeFileSync(path.join(tmpMap(), `${j.token}.res.json`), JSON.stringify(nieuw));
  const sam = samenvatting(nieuw.voorstel, j.bestandsnaam);
  let uitkomst = uitkomstVan(nieuw.voorstel);
  const twee = ['nieuw', 'mogelijk_dubbel'].includes(uitkomst) ? tweelingInWachtrij(db, j.id, sam) : null;
  if (twee) { uitkomst = 'dubbel_wachtrij'; sam.dubbel_van = twee.bestandsnaam; }
  db.prepare('UPDATE inlees_wachtrij SET uitkomst = ?, samenvatting = ? WHERE id = ?').run(uitkomst, JSON.stringify(sam), j.id);
  return nieuw;
}
// bij het opstarten: oudere resultaten één keer opnieuw koppelen
async function herkoppelMetKoers(db, j) {
  const r0 = leesResultaat(j.token);
  const g = r0.gelezen ? await vulKoersAan(db, r0.gelezen) : null;
  return herkoppel(db, j, g);
}
// 24-12: bij elke start alles opnieuw koppelen (goedkoop, zonder Gemini): zo gelden
// verbeterde regels na een update meteen ook voor wat al in de wachtrij stond
export function herkoppelOud(db) {
  for (const j of db.prepare(`SELECT * FROM inlees_wachtrij WHERE status = 'klaar' ORDER BY id`).all()) {
    try { herkoppel(db, j); } catch { /* bestand weg: blijft zoals het was */ }
  }
}

// ── wachtrij: meerdere facturen tegelijk, één voor één gelezen ──────────
// Tijdelijke Gemini-fouten (overbelast, limiet bereikt, time-out, geen
// verbinding): de factuur blijft in de wachtrij en wordt later opnieuw
// geprobeerd, met steeds langere pauzes (± 5 uur in totaal). Tijdens zo'n
// pauze ligt de hele wachtrij stil: de volgende facturen zouden toch op
// dezelfde fout botsen.
export const HERHAAL_MINUTEN = [2, 5, 15, 30, 60, 60, 60, 60];
let werker = null;
let wekker = null;
let herkoppeld = false;
export function startWachtrij() {
  if (werker) return;
  if (wekker) { clearTimeout(wekker); wekker = null; }
  const db = getDb();
  db.prepare(`UPDATE inlees_wachtrij SET status = 'wacht' WHERE status = 'bezig'`).run();   // onderbroken (herstart)
  if (!herkoppeld) { herkoppeld = true; try { herkoppelOud(db); } catch (e) { console.warn('[wachtrij] opnieuw koppelen mislukt:', e.message); } }
  // .finally loopt altijd ná de toewijzing (ook als er niets te doen is)
  werker = verwerkWachtrij(db).finally(() => { werker = null; planVolgende(db); });
}
// wekker zetten voor de eerstvolgende uitgestelde poging
function planVolgende(db) {
  let r;
  try { r = db.prepare(`SELECT MIN(volgende_poging) t FROM inlees_wachtrij WHERE status = 'wacht' AND volgende_poging IS NOT NULL`).get(); }
  catch { return; }   // databank al gesloten (tests)
  if (!r?.t) return;
  const ms = Math.max(1000, new Date(`${r.t.replace(' ', 'T')}Z`).getTime() - Date.now() + 500);
  wekker = setTimeout(() => { wekker = null; startWachtrij(); }, ms);
  wekker.unref?.();
}
// enkel fouten bij Google of in de verbinding; niet een te lang document e.d.
const tijdelijkeFout = e => !!e?.tijdelijk && (!!e.status || !!e.timeout || /verbinding/i.test(e.message || ''));
// 24-12: Google (gratis) laat voor Gemini Flash maar 5 vragen per minuut toe → 13 s tussen
// twee lezingen met Gemini (een controlelezing telt ook mee). Tijdens een pauze (limiet bereikt, overbelast) gaat de
// wachtrij door met wat zonder Gemini kan (PDF-previews van Accountable, UBL).
export const GEMINI_TUSSENTIJD_MS = 13000;
const sqlTijd = ms => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
// volgende middernacht in Californië (Pacific) + 5 min, als UTC-tijd voor de databank
export function volgendeDagReset(nu = Date.now()) {
  const deel = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(nu)).reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
  const verstreken = ((Number(deel.hour) % 24) * 3600 + Number(deel.minute) * 60 + Number(deel.second)) * 1000;
  return sqlTijd(nu - verstreken + 24 * 3600 * 1000 + 5 * 60 * 1000);
}
async function verwerkWachtrij(db) {
  const overgeslagen = new Set();   // tijdens een pauze: wacht op Gemini
  for (;;) {
    const pauze = !!db.prepare(`SELECT 1 FROM inlees_wachtrij WHERE status = 'wacht' AND volgende_poging > datetime('now') LIMIT 1`).get();
    const job = pauze
      ? db.prepare(`SELECT * FROM inlees_wachtrij WHERE status = 'wacht' AND volgende_poging IS NULL ORDER BY id`).all().find(j => !overgeslagen.has(j.id))
      : db.prepare(`SELECT * FROM inlees_wachtrij WHERE status = 'wacht' ORDER BY (volgende_poging IS NULL), id LIMIT 1`).get();
    if (!job) break;
    db.prepare(`UPDATE inlees_wachtrij SET status = 'bezig' WHERE id = ?`).run(job.id);
    let metGemini = false;
    try {
      const m = leesMeta(job.token);
      if (!m) throw new Error('Het bestand is niet meer gevonden.');
      const buffer = fs.readFileSync(path.join(tmpMap(), `${job.token}${m.ext}`));
      const res = await leesBestand(db, job.token, { buffer, mimetype: m.mimetype, bestandsnaam: m.bestandsnaam, ext: m.ext }, { enkelLokaal: pauze });
      metGemini = !res.bron;   // 'ubl' en 'tekst' = zonder Gemini
      fs.writeFileSync(path.join(tmpMap(), `${job.token}.res.json`), JSON.stringify({ ...res, versie: RES_VERSIE }));
      const sam = samenvatting(res.voorstel, job.bestandsnaam);
      let uitkomst = uitkomstVan(res.voorstel);
      // 24-12: dezelfde factuur staat al eerder in de wachtrij (bv. twee keer in de export)
      const twee = ['nieuw', 'mogelijk_dubbel'].includes(uitkomst) ? tweelingInWachtrij(db, job.id, sam) : null;
      if (twee) { uitkomst = 'dubbel_wachtrij'; sam.dubbel_van = twee.bestandsnaam; }
      db.prepare(`UPDATE inlees_wachtrij SET status = 'klaar', uitkomst = ?, samenvatting = ?, fout = NULL, volgende_poging = NULL, gelezen_op = datetime('now') WHERE id = ?`)
        .run(uitkomst, JSON.stringify(sam), job.id);
    } catch (e) {
      if (e.geminiNodig) { db.prepare(`UPDATE inlees_wachtrij SET status = 'wacht' WHERE id = ?`).run(job.id); overgeslagen.add(job.id); continue; }
      metGemini = true;
      const tekst = String(e.message || e).slice(0, 500);
      // 24-12: dagelijkse limiet → wachten tot Google ze terugzet (middernacht in Californië ≈ 9 u bij ons),
      // zonder de facturen intussen op "niet gelukt" te zetten; minuutlimiet → de wachttijd van Google
      if (tijdelijkeFout(e) && (e.limiet === 'dag' || job.pogingen < HERHAAL_MINUTEN.length)) {
        const wanneer = e.limiet === 'dag' ? volgendeDagReset()
          : e.limiet === 'minuut' ? sqlTijd(Date.now() + Math.max(60, Math.min(e.wachtSeconden || 60, 600)) * 1000)
          : sqlTijd(Date.now() + HERHAAL_MINUTEN[Math.min(job.pogingen, HERHAAL_MINUTEN.length - 1)] * 60000);
        db.prepare(`UPDATE inlees_wachtrij SET status = 'wacht', fout = ?, pogingen = pogingen + ?, volgende_poging = ? WHERE id = ?`)
          .run(tekst, e.limiet === 'dag' ? 0 : 1, wanneer, job.id);
        continue;   // pauze voor Gemini; wat zonder Gemini kan, gaat door
      }
      db.prepare(`UPDATE inlees_wachtrij SET status = 'fout', fout = ?, volgende_poging = NULL, gelezen_op = datetime('now') WHERE id = ?`).run(tekst, job.id);
    }
    if (metGemini && process.env.NODE_ENV !== 'test') await new Promise(r => setTimeout(r, GEMINI_TUSSENTIJD_MS));   // Gemini niet overstelpen
  }
}
const levNorm = t => String(t || '').toLowerCase().replace(/\b(b\.?v\.?|n\.?v\.?|bvba|gmbh|ltd|limited|inc|pbc|sas|s\.?a\.?)\b/g, '').replace(/[^a-z0-9]/g, '');
function tweelingInWachtrij(db, id, s) {
  if (!s.leverancier) return null;
  for (const j of db.prepare(`SELECT id, bestandsnaam, samenvatting FROM inlees_wachtrij WHERE id < ? AND samenvatting IS NOT NULL ORDER BY id`).all(id)) {
    let o; try { o = JSON.parse(j.samenvatting); } catch { continue; }
    // 24-12: zelfde factuurnummer en totaal onder een andere leveranciersnaam (bv. betaalplatform ↔ verkoper) = dubbel
    if (s.factuurnummer && o.factuurnummer && String(s.factuurnummer).length >= 5 && String(o.factuurnummer).toLowerCase() === String(s.factuurnummer).toLowerCase()
      && s.totaal != null && Math.abs((o.totaal ?? -1e9) - s.totaal) <= 0.02) return j;
    if (levNorm(o.leverancier) !== levNorm(s.leverancier)) continue;
    if (s.factuurnummer && o.factuurnummer ? String(o.factuurnummer).toLowerCase() === String(s.factuurnummer).toLowerCase()
      : !s.factuurnummer && !o.factuurnummer && s.datum && o.datum === s.datum && s.totaal != null && Math.abs((o.totaal ?? -1e9) - s.totaal) <= 0.02) return j;
  }
  return null;
}
export const wachtrijKlaar = async () => { while (werker) await werker; };

const uploadVeel = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 100 }, fileFilter: (req, f, cb) => cb(null, !!TYPES[f.mimetype] || XML(f)) });
r.post('/wachtrij', (req, res) => {
  uploadVeel.array('bestanden', 100)(req, res, (fout) => {
    if (fout) return res.status(400).json({ error: fout.code === 'LIMIT_FILE_SIZE' ? 'Een bestand is groter dan 20 MB' : fout.code === 'LIMIT_FILE_COUNT' ? 'Maximum 100 bestanden per keer' : fout.message });
    const lijst = req.files || [];
    if (!lijst.length) return res.status(400).json({ error: 'Kies PDF\'s, foto\'s of UBL-bestanden (.xml)' });
    ruimOp();
    const db = getDb();
    fs.mkdirSync(tmpMap(), { recursive: true });
    const ins = db.prepare('INSERT INTO inlees_wachtrij (token, bestandsnaam) VALUES (?, ?)');
    for (const f of lijst) {
      const token = crypto.randomUUID();
      const bestandsnaam = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 200);
      const ext = XML(f) ? '.xml' : TYPES[f.mimetype];
      fs.writeFileSync(path.join(tmpMap(), `${token}${ext}`), f.buffer);
      fs.writeFileSync(path.join(tmpMap(), `${token}.json`), JSON.stringify({ bestandsnaam, mimetype: XML(f) ? 'application/xml' : f.mimetype, ext, grootte: f.size }));
      ins.run(token, bestandsnaam);
    }
    startWachtrij();
    res.status(201).json({ toegevoegd: lijst.length });
  });
});
// 24-12: export van Accountable (zip): de aankoopfacturen in één keer in de
// wachtrij. Enkel de map "Aankopen" (verkopen worden overgeslagen); een
// bestand dat al in de wachtrij staat (zelfde inhoud), komt er niet opnieuw in.
const uploadZip = multer({ storage: multer.memoryStorage(), limits: { fileSize: 300 * 1024 * 1024, files: 1 } });
const ZIP_TYPES = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.xml': 'application/xml' };
r.post('/wachtrij/zip', (req, res) => {
  uploadZip.single('bestand')(req, res, async (fout) => {
    try {
      if (fout) return res.status(400).json({ error: fout.code === 'LIMIT_FILE_SIZE' ? 'Het zip-bestand is groter dan 300 MB' : fout.message });
      if (!req.file) return res.status(400).json({ error: 'Kies het zip-bestand (export van Accountable).' });
      let zip;
      try { zip = await JSZip.loadAsync(req.file.buffer); } catch { return res.status(400).json({ error: 'Dit is geen geldig zip-bestand.' }); }
      const db = getDb();
      ruimOp();
      fs.mkdirSync(tmpMap(), { recursive: true });
      const gekend = new Set(db.prepare(`SELECT token FROM inlees_wachtrij WHERE status <> 'afgehandeld'`).all()
        .map(x => leesMeta(x.token)?.hash).filter(Boolean));
      const ins = db.prepare('INSERT INTO inlees_wachtrij (token, bestandsnaam) VALUES (?, ?)');
      const st = { toegevoegd: 0, overgeslagen_verkopen: 0, al_in_wachtrij: 0, ander_type: 0 };
      const items = Object.values(zip.files).filter(f => !f.dir && !/(^|\/)(__MACOSX|\.)/.test(f.name));
      for (const f of items) {
        if (/(^|\/)verkopen\//i.test(f.name)) { st.overgeslagen_verkopen += 1; continue; }
        const ext = path.extname(f.name).toLowerCase();
        if (!ZIP_TYPES[ext]) { st.ander_type += 1; continue; }
        const buffer = await f.async('nodebuffer');
        const hash = crypto.createHash('sha256').update(buffer).digest('hex');
        if (gekend.has(hash)) { st.al_in_wachtrij += 1; continue; }
        gekend.add(hash);
        const token = crypto.randomUUID();
        const bestandsnaam = path.basename(f.name).slice(0, 200);
        const e = ext === '.jpeg' ? '.jpg' : ext;
        fs.writeFileSync(path.join(tmpMap(), `${token}${e}`), buffer);
        fs.writeFileSync(path.join(tmpMap(), `${token}.json`), JSON.stringify({ bestandsnaam, mimetype: ZIP_TYPES[ext], ext: e, grootte: buffer.length, hash, bron: 'accountable' }));
        ins.run(token, bestandsnaam);
        st.toegevoegd += 1;
      }
      if (!st.toegevoegd && !st.al_in_wachtrij) return res.status(400).json({ error: 'Geen aankoopfacturen gevonden in dit zip-bestand.' });
      startWachtrij();
      res.status(201).json(st);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
});
// 24-12: wisselkoers naar EUR (ECB) voor een munt en datum — om een factuur in vreemde munt zelf om te rekenen
r.get('/koers', async (req, res) => {
  const m = normMunt(req.query.munt);
  if (!m) return res.status(400).json({ error: 'Onbekende munt' });
  const k = await haalKoers(getDb(), m, String(req.query.datum || ''));
  if (!k) return res.status(502).json({ error: 'De wisselkoers kon niet opgehaald worden. Vul het bedrag in EUR zelf in (zie je bankafschrift).' });
  res.json({ munt: m, ...k });
});
const leesJob = (db, id) => {
  const j = db.prepare('SELECT * FROM inlees_wachtrij WHERE id = ?').get(Number(id));
  if (!j) throw Object.assign(new DomeinFout('Niet (meer) in de wachtrij'), { status: 404 });
  return { ...j, samenvatting: j.samenvatting ? JSON.parse(j.samenvatting) : null };
};
const fout404 = (res, e) => res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message });
r.get('/wachtrij', (req, res) => {
  const db = getDb();
  const rijen = db.prepare(`SELECT * FROM inlees_wachtrij ${req.query.alle ? '' : "WHERE status <> 'afgehandeld'"} ORDER BY id DESC LIMIT 1000`).all()
    .map(j => ({ ...j, samenvatting: j.samenvatting ? JSON.parse(j.samenvatting) : null }));
  res.json({ bezig: !!werker, lijst: rijen });
});
r.get('/wachtrij/:id', (req, res) => {
  try {
    const db = getDb(); const j = leesJob(db, req.params.id);
    if (j.status !== 'klaar') throw new DomeinFout(j.status === 'fout' ? j.fout : 'Nog niet gelezen.');
    // het voorstel opnieuw koppelen: intussen kan er een artikel, leverancier, categorie of aankoop bijgekomen zijn
    herkoppelMetKoers(db, j).then(({ gelezen: _g, ...r0 }) => res.json({ ...r0, wachtrij_id: j.id })).catch(e => fout404(res, e));
  } catch (e) { fout404(res, e); }
});
r.post('/wachtrij/:id/opnieuw', (req, res) => {
  try { const db = getDb(); const j = leesJob(db, req.params.id); if (j.status === 'bezig') throw new DomeinFout('Wordt nu gelezen, even geduld.'); db.prepare(`UPDATE inlees_wachtrij SET status = 'wacht', fout = NULL, pogingen = 0, volgende_poging = NULL WHERE id = ?`).run(j.id); startWachtrij(); res.json({ ok: true }); }
  catch (e) { fout404(res, e); }
});
// afhandelen zonder iets in te lezen (bv. "al aanwezig en klopt"); { pdf: true } = de PDF bij de aankoop zetten als die er nog geen heeft
r.post('/wachtrij/:id/afhandelen', (req, res) => {
  try {
    const db = getDb(); const j = leesJob(db, req.params.id);
    let aankoopId = null;
    if (req.body?.pdf && j.status === 'klaar') {
      const r0 = JSON.parse(fs.readFileSync(path.join(tmpMap(), `${j.token}.res.json`), 'utf8'));
      aankoopId = r0.voorstel?.vergelijking?.aankoop?.id || r0.voorstel?.dubbel?.id || null;
      const m = leesMeta(j.token);
      if (aankoopId && m && !db.prepare(`SELECT 1 FROM bijlagen WHERE entiteit = 'aankoop' AND entiteit_id = ?`).get(aankoopId)) {
        const doel = `aankoop-${crypto.randomUUID()}${m.ext}`;
        fs.copyFileSync(path.join(tmpMap(), `${j.token}${m.ext}`), path.join(bijlagenMap(), doel));
        db.prepare('INSERT INTO bijlagen (entiteit, entiteit_id, bestandsnaam, pad, mimetype, grootte) VALUES (?,?,?,?,?,?)').run('aankoop', aankoopId, m.bestandsnaam, doel, m.mimetype, m.grootte);
        logGebeurtenis(db, 'aankoop', aankoopId, 'gewijzigd', `Factuur-PDF toegevoegd (${m.bestandsnaam})`);
      }
    }
    db.prepare(`UPDATE inlees_wachtrij SET status = 'afgehandeld', afgehandeld_op = datetime('now'), aankoop_id = COALESCE(?, aankoop_id) WHERE id = ?`).run(aankoopId, j.id);
    ruimJobOp(j.token);
    res.json({ ok: true });
  } catch (e) { fout404(res, e); }
});
// 23-12: inboeken zonder nakijkscherm (body { voorraad: true|false }); enkel als alles herkend is
r.post('/wachtrij/:id/inboeken', (req, res) => {
  try {
    const db = getDb(); const j = leesJob(db, req.params.id);
    if (j.status !== 'klaar') throw new DomeinFout('Nog niet gelezen.');
    const v = herkoppel(db, j).voorstel;
    if (!inboekbaar(v)) throw new DomeinFout('Deze factuur vraagt een keuze (nieuw artikel of filament, al aanwezig, bestelling…): open "Nakijken".');
    const body = { leverancier: v.leverancier.id ? { id: v.leverancier.id } : v.leverancier, factuurnummer: v.factuurnummer, bestelnummer: v.bestelnummer, datum: v.datum,
      documentsoort: 'factuur', zonder_voorraad: !req.body?.voorraad, meteen_ontvangen: !!req.body?.voorraad,
      regels: v.regels.map(r => ({ soort: r.soort, artikel_id: r.artikel_id || null, omschrijving: r.omschrijving, productcode: r.productcode, aantal: r.aantal, prijs_per_eenheid: r.prijs_per_eenheid, kost_soort: r.kost_soort, categorie_id: r.categorie_id ?? null })) };
    res.status(201).json(bevestigToken(db, j.token, body));
  } catch (e) { fout404(res, e); }
});
r.delete('/wachtrij/:id', (req, res) => {
  try { const db = getDb(); const j = leesJob(db, req.params.id); if (j.status === 'bezig') throw new DomeinFout('Wordt nu gelezen, even geduld.'); db.prepare('DELETE FROM inlees_wachtrij WHERE id = ?').run(j.id); ruimJobOp(j.token); res.json({ ok: true }); }
  catch (e) { fout404(res, e); }
});
function ruimJobOp(token) {
  try { for (const f of fs.readdirSync(tmpMap())) if (f.startsWith(`${token}.`)) fs.unlinkSync(path.join(tmpMap(), f)); } catch { /* weg */ }
}

r.post('/', (req, res) => {
  upload.single('bestand')(req, res, async (fout) => {
    if (fout) return res.status(400).json({ error: fout.code === 'LIMIT_FILE_SIZE' ? 'Bestand is groter dan 20 MB' : fout.message });
    const geplakt = !req.file && typeof req.body?.tekst === 'string' ? req.body.tekst.trim() : '';
    if (!req.file && !geplakt) return res.status(400).json({ error: 'Kies een PDF, een foto (jpg, png, webp, heic) of een UBL-bestand (.xml), of plak de tekst van een bestelmail' });
    ruimOp();
    const db = getDb();
    const token = crypto.randomUUID();
    // 25-09: geplakte tekst (bestelmail): Gemini leest de tekst; de tekst wordt de bijlage
    if (geplakt) {
      if (geplakt.length > 60000) return res.status(400).json({ error: 'Die tekst is te lang (max. 60 000 tekens).' });
      let g;
      try { g = await vulKoersAan(db, await leesFactuurMetGemini({ tekst: geplakt, bestandsnaam: 'bestelmail.txt', instructie: maakInstructie(catalogusVoorInstructie(db)) })); }
      catch (e) { return res.status(502).json({ error: e.message }); }
      const buf = Buffer.from(geplakt, 'utf8');
      const naam = `bestelmail${g?.bestelnummer ? `-${String(g.bestelnummer).replace(/[^\w-]/g, '').slice(0, 40)}` : ''}.txt`;
      fs.mkdirSync(tmpMap(), { recursive: true });
      fs.writeFileSync(path.join(tmpMap(), `${token}.txt`), buf);
      fs.writeFileSync(path.join(tmpMap(), `${token}.json`), JSON.stringify({ bestandsnaam: naam, mimetype: 'text/plain; charset=utf-8', ext: '.txt', grootte: buf.length }));
      try { return res.json({ token, bestandsnaam: naam, mimetype: 'text/plain', model: g?._model ?? null, hoofdmodel: GEMINI_MODEL(), controle: g?._controle ?? null, voorstel: koppel(db, g) }); }
      catch (e) { return res.status(500).json({ error: e.message }); }
    }
    const bestandsnaam = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 200);
    // UBL (stap 7): lezen zonder Gemini; de meegestuurde PDF wordt het voorbeeld en de bijlage
    if (XML(req.file)) {
      if (!isUbl(req.file.buffer)) return res.status(400).json({ error: 'Dit XML-bestand is geen UBL-factuur.' });
      let u;
      try { u = leesUbl(req.file.buffer, catalogusVoorInstructie(db)); } catch (e) { return res.status(400).json({ error: e.message }); }
      if (u.creditnota) return res.status(400).json({ error: 'Dit is een creditnota. Creditnota\'s worden niet ingelezen: pas de aankoop of de voorraad zelf aan.' });
      fs.mkdirSync(tmpMap(), { recursive: true });
      const meta = u.pdf
        ? { bestandsnaam: String(u.pdf.bestandsnaam).slice(0, 200), mimetype: 'application/pdf', ext: '.pdf', grootte: u.pdf.data.length, bron: 'ubl' }
        : { bestandsnaam, mimetype: 'application/xml', ext: '.xml', grootte: req.file.size, bron: 'ubl' };
      fs.writeFileSync(path.join(tmpMap(), `${token}${meta.ext}`), u.pdf ? u.pdf.data : req.file.buffer);
      fs.writeFileSync(path.join(tmpMap(), `${token}.json`), JSON.stringify(meta));
      try {
        return res.json({ token, bestandsnaam: meta.bestandsnaam, mimetype: meta.mimetype, model: null, bron: 'ubl', hoofdmodel: GEMINI_MODEL(), voorstel: koppel(db, u.gelezen) });
      } catch (e) { return res.status(500).json({ error: e.message }); }
    }
    let gelezen;
    try {
      // 24-12: PDF-preview van Accountable → zonder Gemini; vreemde munt → koers
      const a = /pdf/i.test(req.file.mimetype) ? leesAccountablePreview(await pdfTekst(req.file.buffer)) : null;
      gelezen = a || await vulKoersAan(db, await leesFactuurMetGemini({ buffer: req.file.buffer, mimetype: req.file.mimetype, bestandsnaam, instructie: maakInstructie(catalogusVoorInstructie(db)) }));
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
    fs.mkdirSync(tmpMap(), { recursive: true });
    const ext = TYPES[req.file.mimetype];
    fs.writeFileSync(path.join(tmpMap(), `${token}${ext}`), req.file.buffer);
    fs.writeFileSync(path.join(tmpMap(), `${token}.json`), JSON.stringify({ bestandsnaam, mimetype: req.file.mimetype, ext, grootte: req.file.size }));
    try {
      res.json({ token, bestandsnaam, mimetype: req.file.mimetype, model: gelezen?._model ?? null, hoofdmodel: GEMINI_MODEL(), controle: gelezen?._controle ?? null, voorstel: koppel(db, gelezen) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
});

r.get('/:token/bestand', (req, res) => {
  const m = leesMeta(req.params.token);
  if (!m) return res.status(404).json({ error: 'Tijdelijk bestand niet (meer) gevonden. Lees de factuur opnieuw in.' });
  res.type(m.mimetype);
  res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(m.bestandsnaam)}`);
  res.sendFile(path.join(tmpMap(), `${req.params.token}${m.ext}`));
});

// Nagekeken gegevens → aankoop + bijlage, in één keer (ook gebruikt door "inboeken" vanuit de wachtrij)
function bevestigToken(db, token, body) {
  const m = leesMeta(token);
  if (!m) throw Object.assign(new DomeinFout('Tijdelijk bestand niet (meer) gevonden. Lees de factuur opnieuw in.'), { status: 404 });
  const bron = path.join(tmpMap(), `${token}${m.ext}`);
  const doelNaam = `aankoop-${crypto.randomUUID()}${m.ext}`;
  try {
    const ak = db.transaction(() => {
      const a = bevestig(db, body, m.bron === 'ubl' ? 'ubl' : 'ocr');
      // 23-12: verschillen overgenomen in een aankoop die al een PDF heeft → geen tweede kopie
      const heeftPdf = body?.overnemen && db.prepare(`SELECT 1 FROM bijlagen WHERE entiteit = 'aankoop' AND entiteit_id = ?`).get(a.id);
      if (!heeftPdf) db.prepare('INSERT INTO bijlagen (entiteit, entiteit_id, bestandsnaam, pad, mimetype, grootte) VALUES (?,?,?,?,?,?)')
        .run('aankoop', a.id, m.bestandsnaam, doelNaam, m.mimetype, m.grootte);
      db.prepare(`UPDATE inlees_wachtrij SET status = 'afgehandeld', afgehandeld_op = datetime('now'), aankoop_id = ? WHERE token = ?`).run(a.id, token);
      logGebeurtenis(db, 'aankoop', a.id, 'gewijzigd', `${a.gekoppeld ? 'Factuur gekoppeld uit' : body?.documentsoort === 'bestelbon' ? 'Bestelbon ingelezen uit' : 'Ingelezen uit'} ${m.bestandsnaam}${m.bron === 'ubl' ? ' (UBL, zonder Gemini)' : ''}`);
      if (!heeftPdf) fs.copyFileSync(bron, path.join(bijlagenMap(), doelNaam));   // binnen de transactie: mislukt de kopie, dan wordt niets bewaard
      return a;
    })();
    ruimJobOp(token);
    return ak;
  } catch (e) {
    try { fs.unlinkSync(path.join(bijlagenMap(), doelNaam)); } catch { /* niet gekopieerd */ }
    if (isFkFout(e)) throw new DomeinFout('Onbekend artikel, merk, type, kleur of categorie');
    throw e;
  }
}
r.post('/:token/bevestig', (req, res) => {
  try { res.status(201).json(bevestigToken(getDb(), req.params.token, req.body)); }
  catch (e) { res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message }); }
});

export default r;
