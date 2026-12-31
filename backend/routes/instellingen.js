import { Router } from 'express';
import { GEMINI_MODEL, reserveModellen } from '../integraties/gemini.js';
import { getDb } from '../db/index.js';
import { mailIngesteld, mailServer } from '../documenten/mail.js';
import { vindBrowser } from '../documenten/pdf.js';
import { haIngesteld } from '../integraties/homeassistant.js';
import { testMelding } from '../productie/meldingen.js';
import { DomeinFout } from '../domein/hulp.js';
import { reviewInfo } from '../documenten/review.js';
import { kaartjeHtml } from '../documenten/reviewkaartje.js';
import { htmlNaarPdf } from '../documenten/pdf.js';
import { jaarafsluiting, vinkNummeringAf } from '../domein/jaarafsluiting.js';

const r = Router();

// Alleen niet-gevoelige, door de applicatie gekende instellingen mogen via
// deze API gelezen/gewijzigd worden. Geheimen (HA-token, SMTP-wachtwoord, ...)
// horen in de beveiligde addon-configuratie, niet in de SQLite-databank —
// zelfde patroon als het oude pakket. Lijst groeit per fase (Fase 1 voegt
// bv. ha_url/backup-sleutels toe).
const INSTELLING_SLEUTELS = new Set([
  'bedrijf_naam', 'bedrijf_btw', 'bedrijf_adres', 'bedrijf_email', 'bedrijf_iban',
  'bedrijf_bic', 'bedrijf_telefoon', 'bedrijf_rekeninghouder', 'factuur_betaaltermijn',   // 29-09: factuur door het ERP
  'offerte_geldig_dagen',   // stap 5b: standaard geldigheid van een offerte
  'bedrijf_startdatum', 'drempel_omzet_jaar', 'drempel_winst_jaar',   // stap 7: drempels bijberoep
  'gsm_melding_dienst', 'gsm_melding_klaar',   // 25-10: meldingen van de printers op de gsm
  'review_google', 'review_facebook',   // 27-10: reviewlink + QR op pakbon en bonnetje
]);
// Eenvoudige controle per sleutel (stap 7); leeg mag altijd.
const CONTROLE = {
  bedrijf_startdatum: w => /^\d{4}-\d{2}-\d{2}$/.test(w) && !Number.isNaN(Date.parse(w)) ? null : 'Startdatum: gebruik de vorm JJJJ-MM-DD',
  drempel_omzet_jaar: w => (Number.isFinite(parseFloat(w.replace(',', '.'))) && parseFloat(w.replace(',', '.')) > 0 ? null : 'Drempel btw-vrijstelling moet een bedrag zijn'),
  drempel_winst_jaar: w => (Number.isFinite(parseFloat(w.replace(',', '.'))) && parseFloat(w.replace(',', '.')) > 0 ? null : 'Drempel sociale bijdragen moet een bedrag zijn'),
  factuur_betaaltermijn: w => (/^\d+$/.test(w) && Number(w) <= 120 ? null : 'Betaaltermijn factuur: een aantal dagen (0 tot 120)'),
  gsm_melding_dienst: w => (/^(notify\.)?[a-z0-9_]+$/.test(w) ? null : 'Notify-dienst: bv. mobile_app_pixel_8 (kleine letters, cijfers en _)'),
  review_google: w => (/^https:\/\/\S+$/.test(w) ? null : 'Reviewlink Google: een volledige link (https://…)'),
  review_facebook: w => (/^https:\/\/\S+$/.test(w) ? null : 'Reviewlink Facebook: een volledige link (https://…)'),
  gsm_melding_klaar: w => (['0', '1'].includes(w) ? null : 'Melding bij klaar: 0 of 1'),
  offerte_geldig_dagen: w => (/^\d+$/.test(w) && Number(w) > 0 ? null : 'Offerte geldig: een aantal dagen'),
};

r.get('/', (req, res) => {
  try {
    const rows = getDb().prepare('SELECT sleutel, waarde, label FROM instellingen ORDER BY sleutel').all()
      .filter(row => INSTELLING_SLEUTELS.has(row.sleutel));
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 31-12: jaarafsluiting — stappen rond de jaarwissel met hun stand
r.get('/jaarafsluiting', (req, res) => {
  try { res.json(jaarafsluiting(getDb(), req.query.jaar)); } catch (e) { res.status(e instanceof DomeinFout ? 400 : 500).json({ error: e.message }); }
});
r.post('/jaarafsluiting/:jaar/nummering', (req, res) => {
  try {
    const db = getDb();
    vinkNummeringAf(db, req.params.jaar, req.body?.nagekeken !== false);
    res.json(jaarafsluiting(db, req.params.jaar));
  } catch (e) { res.status(e instanceof DomeinFout ? 400 : 500).json({ error: e.message }); }
});

// Meerdere instellingen in één keer: body = { sleutel: waarde, ... }.
r.put('/', (req, res) => {
  const invoer = req.body && typeof req.body === 'object' ? Object.entries(req.body) : [];
  if (!invoer.length) return res.status(400).json({ error: 'Geen instellingen meegegeven' });
  for (const [sleutel] of invoer) {
    if (!INSTELLING_SLEUTELS.has(sleutel)) return res.status(403).json({ error: `Deze instelling kan niet via de app gewijzigd worden: ${sleutel}` });
  }
  for (const [sleutel, w] of invoer) {
    const t = w == null ? '' : String(w).trim();
    const fout = t && CONTROLE[sleutel] ? CONTROLE[sleutel](t) : null;
    if (fout) return res.status(400).json({ error: fout });
  }
  const db = getDb();
  const zet = db.prepare(`INSERT INTO instellingen (sleutel, waarde) VALUES (?, ?)
    ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde`);
  db.transaction(() => invoer.forEach(([s, w]) => zet.run(s, w == null ? '' : String(w))))();
  res.json({ ok: true });
});

// Status van de koppelingen, zonder ooit een geheim terug te geven: enkel
// of het ingesteld is (via de add-on-configuratie / omgevingsvariabelen).
// 27-10: reviewkaartjes om in de pakjes te steken (PDF, A4 om te knippen)
r.get('/reviewkaartje.pdf', async (req, res) => {
  try {
    const review = reviewInfo(getDb());
    if (!review) throw new DomeinFout('Vul eerst een reviewlink in (Instellingen → Bedrijfsgegevens).');
    const formaat = req.query.formaat === 'visite' ? 'visite' : 'a6';
    const pdf = await htmlNaarPdf(kaartjeHtml(review, { formaat }));
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Reviewkaartjes ${formaat === 'visite' ? 'visitekaartje' : 'A6'}.pdf"` }).send(pdf);
  } catch (e) { res.status(e instanceof DomeinFout ? 400 : 500).json({ error: e.message }); }
});
// 25-10: testmelding naar de gsm
r.post('/gsm-test', async (req, res) => {
  try { await testMelding(getDb()); res.json({ ok: true }); }
  catch (e) { res.status(e instanceof DomeinFout ? 400 : 500).json({ error: e.message }); }
});
r.get('/integraties', (req, res) => {
  res.json({
    home_assistant: haIngesteld(),   // adres + token (add-on of HA_URL/HA_TOKEN)
    gemini: !!process.env.GEMINI_API_KEY,
    // modelnamen zijn geen geheim: zo zie je of GEMINI_MODEL(_RESERVE) goed staat
    gemini_model: GEMINI_MODEL(),
    gemini_reserve: reserveModellen(),
    // stap 5b: mailen (SMTP_USER/SMTP_PASS) en PDF (Chrome/Edge/Chromium gevonden?)
    mail: mailIngesteld(),
    mail_server: mailServer(),   // geen geheim: Gmail of de hostnaam
    pdf: !!vindBrowser(),
  });
});

r.put('/:sleutel', (req, res) => {
  try {
    if (!INSTELLING_SLEUTELS.has(req.params.sleutel)) {
      return res.status(403).json({ error: 'Deze instelling kan niet via de app gewijzigd worden.' });
    }
    const { waarde } = req.body;
    if (waarde === undefined) return res.status(400).json({ error: 'waarde is verplicht' });
    const db = getDb();
    const rij = db.prepare('SELECT 1 FROM instellingen WHERE sleutel = ?').get(req.params.sleutel);
    if (rij) {
      db.prepare('UPDATE instellingen SET waarde = ? WHERE sleutel = ?').run(String(waarde), req.params.sleutel);
    } else {
      db.prepare('INSERT INTO instellingen (sleutel, waarde) VALUES (?,?)').run(req.params.sleutel, String(waarde));
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default r;
