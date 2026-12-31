// ═══════════════════════════════════════════════════════════════════════
// /api/dossiers (stap 5a)
// ═══════════════════════════════════════════════════════════════════════
import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { getDb, bijlagenMap } from '../db/index.js';
import { DomeinFout, isFkFout } from '../domein/hulp.js';
import { logGebeurtenis, beschrijfWijzigingen, wisHistoriek } from '../domein/historiek.js';
import { volgendNummer } from '../domein/nummering.js';
import { annuleerVoorDossier, synchroniseer, herbereken, leesOpdracht } from '../productie/opdrachten.js';
import { start } from '../domein/uitvoering.js';
import { maakWerkbon, afrekeningWeergave } from '../domein/documenten.js';
import { rekenAf, maakAfrekeningOngedaan } from '../domein/afrekening.js';
import { voegSamen } from '../domein/samenvoegen.js';
import { vandaag } from '../domein/status/offerte.js';
import { WACHT_OP_BESTAND, wachtOpBestand } from '../domein/status/dossier.js';
import { verstuurVrij, MailFout, mailIngesteld } from '../documenten/mail.js';
import { leverRestUitVoorraad } from '../domein/leveringen.js';
import { voorbeeldLetters, voegLettersToe } from '../domein/letters.js';
import { kleurenPalet } from '../integraties/kleurenpalet.js';
import { SOORTEN, leesKop, leesRegels, bewaarRegels, leesDossier, leesDossiers, leesAfrekening, datumOk, leesRegelsVan } from '../domein/dossiers.js';

const r = Router();

function metFouten(fn) {
  return (req, res) => {
    try { fn(req, res); } catch (e) {
      if (e instanceof DomeinFout) return res.status(400).json({ error: e.message });
      if (isFkFout(e)) return res.status(400).json({ error: 'Onbekende klant, printer, artikel of filament' });
      res.status(500).json({ error: e.message });
    }
  };
}
const idVan = req => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new DomeinFout('Ongeldig id');
  return id;
};
const euro = n => `€ ${Number(n).toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dmj = d => d.split('-').reverse().join('-');
function haal(db, id) {
  const d = leesDossier(db, id);
  if (!d) throw Object.assign(new DomeinFout('Dossier niet gevonden'), { status: 404 });
  return d;
}
function klantBestaat(db, kop) {
  if (kop.klant_id && !db.prepare('SELECT 1 FROM klanten WHERE id = ?').get(kop.klant_id)) throw new DomeinFout('Onbekende klant');
}

r.get('/', metFouten((req, res) => {
  const k = req.query.klant ? Number(req.query.klant) : null;
  res.json(leesDossiers(getDb(), { archief: String(req.query.archief ?? '0'), klant_id: Number.isInteger(k) ? k : null, historiek: String(req.query.historiek ?? '0') }));
}));

r.get('/:id', (req, res) => {
  try { res.json(haal(getDb(), idVan(req))); }
  catch (e) { res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message }); }
});

r.post('/', metFouten((req, res) => {
  const db = getDb();
  const kop = leesKop(req.body);
  const regels = leesRegels(req.body?.regels) || [];
  klantBestaat(db, kop);
  const id = db.transaction(() => {
    const nummer = volgendNummer(db, 'D');
    // familie & vrienden (04-10): standaard volgens de klant
    const fi = kop.filament_inkoop ?? (kop.klant_id ? db.prepare('SELECT familie FROM klanten WHERE id = ?').get(kop.klant_id)?.familie ?? 0 : 0);
    const n = Number(db.prepare('INSERT INTO dossiers (nummer, soort, klant_id, titel, notities, filament_inkoop) VALUES (?,?,?,?,?,?)')
      .run(nummer, kop.soort, kop.klant_id, kop.titel, kop.notities, fi ? 1 : 0).lastInsertRowid);
    bewaarRegels(db, n, regels);
    logGebeurtenis(db, 'dossier', n, 'aangemaakt', null);
    return n;
  })();
  res.status(201).json(leesDossier(db, id));
}));

// Waarom een dossier vastligt (enkel notities kunnen nog wijzigen).
const VAST = {
  geannuleerd: 'Dit dossier is geannuleerd. Heropen het eerst.',
  samengevoegd: 'Dit dossier is samengevoegd in een ander dossier en ligt vast. Wijzig het doeldossier.',
  gratis: 'Dit dossier is gratis geleverd en ligt vast. Maak "Gratis geleverd" eerst ongedaan als je nog iets moet wijzigen.',
  afgerekend: 'Dit dossier is afgerekend en ligt vast. Maak de afrekening eerst ongedaan als je nog iets moet wijzigen.',
};
const LABELS = { soort: 'Soort', klant: 'Klant', titel: 'Titel', notities: 'Notities' };
// 29-10: letterbestelling (bv. bubble letters) — lijst inlezen (voorbeeld) en regels toevoegen
r.post('/letters/voorbeeld', async (req, res) => {
  try { res.json(voorbeeldLetters(getDb(), { tekst: req.body?.tekst, artikel_id: Number(req.body?.artikel_id) || null }, await kleurenPalet())); }
  catch (e) { res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message }); }
});
// 01-11: filament van één printregel aanvullen vanuit het tabblad Productie
// (bv. "productiekost onvolledig: gewicht filament"). Gram = de hele regel.
// De bevestigde opdrachten van die regel (en hun gedeelde plaat) krijgen
// meteen een nieuwe productiekost.
r.put('/:id/regels/:regel/materialen', metFouten((req, res) => {
  const db = getDb();
  const d = db.prepare('SELECT id, geannuleerd_op, samengevoegd_in FROM dossiers WHERE id = ?').get(Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'Dossier niet gevonden' });
  if (d.geannuleerd_op || d.samengevoegd_in) throw new DomeinFout('Dit dossier is geannuleerd of samengevoegd.');
  const regel = db.prepare(`SELECT id, omschrijving FROM dossier_regels WHERE id = ? AND dossier_id = ? AND type = 'printen'`).get(Number(req.params.regel), d.id);
  if (!regel) return res.status(404).json({ error: 'Printregel niet gevonden' });
  const [{ materialen }] = leesRegels([{ type: 'printen', materialen: req.body?.materialen }]);
  const uit = db.transaction(() => {
    db.prepare('DELETE FROM dossier_regel_materialen WHERE regel_id = ?').run(regel.id);
    const ins = db.prepare('INSERT INTO dossier_regel_materialen (regel_id, volgorde, artikel_id, filament_type_id, gram) VALUES (?,?,?,?,?)');
    materialen.forEach((m, i) => ins.run(regel.id, i, m.artikel_id, m.filament_type_id, m.gram));
    logGebeurtenis(db, 'dossier', d.id, 'gewijzigd', `Filament van "${regel.omschrijving || 'printregel'}" aangevuld (tabblad Productie)`);
    const ids = db.prepare(`SELECT DISTINCT o.id FROM printopdrachten o WHERE o.voltooid_op IS NOT NULL AND (o.dossier_regel_id = ?
      OR o.plaat_groep IN (SELECT plaat_groep FROM printopdrachten WHERE dossier_regel_id = ? AND plaat_groep IS NOT NULL))`).all(regel.id, regel.id).map(x => x.id);
    let onvolledig = 0;
    for (const id of ids) if (herbereken(db, leesOpdracht(db, id)).onvolledig) onvolledig += 1;
    return { herberekend: ids.length, onvolledig };
  })();
  res.json({ ...uit, dossier: leesDossier(db, d.id) });
}));

r.post('/:id/letters', async (req, res) => {
  const palet = await kleurenPalet();
  const db = getDb();
  try {
    const id = idVan(req);
    const d = haal(db, id);
    if (!d.acties.bewerken) throw new DomeinFout(VAST[d.fase] || VAST.afgerekend);
    const uit = voegLettersToe(db, d, { tekst: req.body?.tekst, artikel_id: Number(req.body?.artikel_id) || null, kleuren: req.body?.kleuren || {} }, palet);
    db.transaction(() => synchroniseer(db, id, { oudeRegels: d.regels }))();
    res.status(201).json({ ...uit, dossier: leesDossier(db, id) });
  } catch (e) {
    if (isFkFout(e)) return res.status(400).json({ error: 'Onbekende printer, artikel of filament' });
    res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message });
  }
});
r.put('/:id', (req, res) => {
  const db = getDb();
  try {
    const id = idVan(req);
    const oud = haal(db, id);
    const kop = leesKop(req.body);
    const regels = leesRegels(req.body?.regels);
    klantBestaat(db, kop);
    // Na afrekenen of annuleren ligt het dossier vast (enkel notities).
    if (!oud.acties.bewerken) {
      const verandert = kop.soort !== oud.soort || kop.klant_id !== oud.klant_id || kop.titel !== oud.titel || regels !== undefined
        || (kop.filament_inkoop !== undefined && kop.filament_inkoop !== oud.filament_inkoop);
      if (verandert) throw new DomeinFout(VAST[oud.fase] || VAST.afgerekend);
    }
    // Een klantopdracht met een verstuurde offerte, werkbon of levering kan
    // geen eigen product of intern dossier meer worden (29-09): die horen
    // enkel bij een klantopdracht en zouden blijven hangen.
    if (kop.soort !== oud.soort && oud.soort === 'klant' && (oud.werkbon || oud.leveringen.length || oud.offertes.some(o => o.verstuurd_op))) {
      throw new DomeinFout(`Dit dossier heeft al ${oud.leveringen.length ? 'een levering' : oud.werkbon ? 'een werkbon' : 'een verstuurde offerte'}: het blijft een klantopdracht. Maak eventueel een nieuw dossier.`);
    }
    db.transaction(() => {
      const fi = kop.filament_inkoop ?? oud.filament_inkoop;
      db.prepare('UPDATE dossiers SET soort=?, klant_id=?, titel=?, notities=?, filament_inkoop=? WHERE id=?').run(kop.soort, kop.klant_id, kop.titel, kop.notities, fi, id);
      // printopdrachten volgen het soort van hun dossier
      if (kop.soort !== oud.soort) db.prepare('UPDATE printopdrachten SET soort = ? WHERE dossier_regel_id IN (SELECT id FROM dossier_regels WHERE dossier_id = ?)').run(kop.soort, id);
      const naamKlant = kid => (kid ? db.prepare(`SELECT COALESCE(NULLIF(bedrijfsnaam,''), TRIM(COALESCE(voornaam,'') || ' ' || COALESCE(naam,''))) n FROM klanten WHERE id = ?`).get(kid)?.n : null);
      const delen = [];
      const t = beschrijfWijzigingen({ ...oud, soort: SOORTEN[oud.soort], klant: naamKlant(oud.klant_id) },
        { ...kop, soort: SOORTEN[kop.soort], klant: naamKlant(kop.klant_id) }, LABELS);
      if (t) delen.push(t);
      if (fi !== oud.filament_inkoop) delen.push(fi ? 'Filament aan inkoopprijs (familie & vrienden)' : 'Filament weer aan verkoopprijs');
      if (regels !== undefined) {
        const voor = JSON.stringify(oud.regels.map(({ id: _i, ...x }) => x));
        bewaarRegels(db, id, regels);
        // gestart dossier: printopdrachten volgen de regels (25-09)
        synchroniseer(db, id, { oudeRegels: oud.regels });
        const na = leesDossier(db, id);
        if (JSON.stringify(na.regels.map(({ id: _i, ...x }) => x)) !== voor) {
          const tv = oud.berekening.totaal, tn = na.berekening.totaal;
          delen.push(`Regels gewijzigd (${na.regels.length} regel${na.regels.length === 1 ? '' : 's'}${tv !== tn && tv != null && tn != null ? `, totaal ${euro(tv)} → ${euro(tn)}` : ''})`);
        }
      }
      if (delen.length) logGebeurtenis(db, 'dossier', id, 'gewijzigd', delen.join('; '));
    })();
    res.json(leesDossier(db, id));
  } catch (e) {
    if (isFkFout(e)) return res.status(400).json({ error: 'Onbekende klant, printer, artikel of filament' });
    res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message });
  }
});

// ── werkstroom ──────────────────────────────────────────────────────────
function actie(naam, fn) {
  return (req, res) => {
    const db = getDb();
    try {
      const id = idVan(req);
      const d = haal(db, id);
      if (!d.acties[naam]) throw new DomeinFout(NIET_TOEGELATEN[naam](d));
      db.transaction(() => fn(db, d, req.body || {}))();
      res.json(leesDossier(db, id));
    } catch (e) { res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message }); }
  };
}
const NIET_TOEGELATEN = {
  afrekenen: d => (d.soort !== 'klant' ? 'Enkel een klantopdracht wordt afgerekend.'
    : d.fase === 'samengevoegd' ? VAST.samengevoegd
    : ['afgerekend', 'betaald', 'geannuleerd', 'gratis'].includes(d.fase) ? 'Dit dossier is al afgerekend, gratis geleverd of geannuleerd.'
    : wachtOpBestand(d) ? WACHT_OP_BESTAND
    : 'Voeg eerst regels toe.'),
  gratis: d => (d.soort !== 'klant' ? 'Enkel een klantopdracht kan gratis geleverd worden.'
    : !d.regels.length ? 'Voeg eerst regels toe.' : wachtOpBestand(d) && !['afgerekend', 'betaald', 'geannuleerd', 'gratis', 'samengevoegd'].includes(d.fase) ? WACHT_OP_BESTAND
    : 'Dit dossier is al afgerekend, gratis geleverd of geannuleerd.'),
  bezorgen: d => (!d.digitaal ? 'Enkel bij een dossier met enkel ontwerp (niets fysieks te leveren) wordt een bestand bezorgd.'
    : d.bezorgd_op ? `Het bestand is al bezorgd (${dmj(d.bezorgd_op)}).` : 'Dit dossier is afgerekend, gratis geleverd of geannuleerd.'),
  bezorgd_ongedaan: d => (!d.bezorgd_op ? 'Het bestand staat nog niet als bezorgd.' : 'Dit dossier is al afgerekend of afgesloten: maak dat eerst ongedaan.'),
  gratis_ongedaan: () => 'Dit dossier is niet als gratis geleverd afgesloten.',
  starten: d => (d.gestart_op ? 'Dit dossier is al gestart.'
    : !d.acties.bewerken ? 'Dit dossier is afgerekend of geannuleerd.'
    : !d.regels.length ? 'Voeg eerst regels toe.' : 'Er is niets te starten: geen printregels.'),
  betaald: () => 'Enkel een afgerekend dossier kan als betaald gemarkeerd worden.',
  betaling_ongedaan: () => 'Er is geen betaling om ongedaan te maken (een bonnetje is altijd meteen betaald).',
  afrekening_ongedaan: d => (d.afgerekend_via ? `Afgerekend via ${d.afgerekend_via.nummer} (losse verkoop): maak de verkoop ongedaan (Verkoop → ${d.afgerekend_via.nummer}).` : 'Dit dossier is niet afgerekend.'),
  annuleren: d => (d.fase === 'samengevoegd' ? VAST.samengevoegd : d.fase === 'geannuleerd' ? 'Dit dossier is al geannuleerd.'
    : d.fase === 'gratis' ? VAST.gratis
    : d.leveringen?.length ? 'Er is al geleverd voor dit dossier. Maak eerst de leveringen ongedaan.' : 'Een afgerekend dossier kan niet geannuleerd worden. Maak de afrekening eerst ongedaan.'),
  heropenen: () => 'Dit dossier is niet geannuleerd.',
  voorschot: d => (d.soort !== 'klant' ? 'Enkel een klantopdracht krijgt een voorschot.' : 'Dit dossier is al afgerekend, gratis geleverd of geannuleerd: het voorschot ligt vast.'),
};

// Afrekenen maakt de werkbon definitief (momentopname): met aanvaarde offerte
// het offertebedrag, anders het bedrag volgens de metingen.
r.post('/:id/starten', actie('starten', (db, d) => start(db, d.id)));

// Verwijzing naar een document uit Accountable (nummer met de hand); de
// logica zelf staat in domein/afrekening.js (gedeeld met "Bonnetje maken").
r.post('/:id/afrekenen', actie('afrekenen', (db, d0, body) => {
  if (body.soort === 'factuur' && !d0.klant_id) throw new DomeinFout('Een factuur is altijd op naam: kies eerst de klant van dit dossier (of reken af met een bonnetje).');
  if (datumOk(body.datum) && body.datum > vandaag()) throw new DomeinFout('De datum van de afrekening kan niet in de toekomst liggen.');
  rekenAf(db, d0, { afrekening: wb => leesAfrekening(body, wb.bedrag), leverVoorraad: body.voorraad_leveren !== false });
}));
// Gratis geleverd (25-09): de klant krijgt het zonder te betalen. Geen
// afrekening in Accountable en geen omzet; de werkbon wordt definitief (als
// hij volledig berekend is) en zijn bedrag bewaard als "waarde". De kost staat
// in Financiën → Marges tegenover € 0.
r.post('/:id/gratis', actie('gratis', (db, d0, body) => {
  const datum = body.datum || vandaag();
  if (!datumOk(datum)) throw new DomeinFout('Vul een geldige datum in');
  if (datum > vandaag()) throw new DomeinFout('De datum kan niet in de toekomst liggen.');
  const d = !d0.werkbon && maakWerkbon(db, d0.id, { waarom: 'gratis geleverd' }) ? leesDossier(db, d0.id) : d0;
  const wb = d.werkbon;
  let waarde = d.berekening.volledig ? d.berekening.totaal : null;
  if (wb && !wb.definitief_op && wb.volledig && wb.concept_document) {
    const momentopname = { regels_api: leesRegelsVan(db, d.id), document: wb.concept_document, basis: wb.basis, metingen_totaal: wb.berekening?.totaal ?? null, gratis: true };
    db.prepare('UPDATE werkbonnen SET definitief_op = ?, momentopname = ?, totaal = ? WHERE id = ?').run(datum, JSON.stringify(momentopname), wb.bedrag, wb.id);
    waarde = wb.bedrag;
  }
  db.prepare('UPDATE dossiers SET gratis_op = ?, gratis_waarde = ? WHERE id = ?').run(datum, waarde, d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', `Gratis geleverd op ${dmj(datum)}${waarde != null ? ` (waarde ${euro(waarde)})` : ''}: niets af te rekenen`);
  // artikelen uit voorraad die nog niet geleverd zijn: nu leveren (29-09)
  if (body.voorraad_leveren !== false) leverRestUitVoorraad(db, d, datum, 'bij gratis geleverd');
}));
r.post('/:id/gratis-ongedaan', actie('gratis_ongedaan', (db, d) => {
  db.prepare('UPDATE dossiers SET gratis_op = NULL, gratis_waarde = NULL WHERE id = ?').run(d.id);
  if (d.werkbon?.definitief_op) db.prepare('UPDATE werkbonnen SET definitief_op = NULL, momentopname = NULL, totaal = NULL, versie = versie + 1 WHERE id = ?').run(d.werkbon.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', '"Gratis geleverd" ongedaan gemaakt');
}));
r.post('/:id/betaald', actie('betaald', (db, d, body) => {
  if (!datumOk(body.datum)) throw new DomeinFout('Vul een geldige datum in');
  if (body.datum > vandaag()) throw new DomeinFout('De betaaldatum kan niet in de toekomst liggen.');
  if (body.datum < d.afgerekend_op) throw new DomeinFout(`De betaaldatum kan niet vóór de afrekening liggen (${dmj(d.afgerekend_op)}).`);
  db.prepare('UPDATE dossiers SET betaald_op = ? WHERE id = ?').run(body.datum, d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', `Betaald op ${dmj(body.datum)}`);
}));
r.post('/:id/betaling-ongedaan', actie('betaling_ongedaan', (db, d) => {
  db.prepare('UPDATE dossiers SET betaald_op = NULL WHERE id = ?').run(d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', 'Betaling ongedaan gemaakt');
}));
r.post('/:id/afrekening-ongedaan', actie('afrekening_ongedaan', (db, d) => maakAfrekeningOngedaan(db, d)));
r.post('/:id/annuleren', actie('annuleren', (db, d) => {
  const n = annuleerVoorDossier(db, d.id);
  db.prepare(`UPDATE dossiers SET geannuleerd_op = date('now') WHERE id = ?`).run(d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', `Geannuleerd${n ? ` (${n} open printopdracht${n > 1 ? 'en' : ''} mee geannuleerd)` : ''}`);
}));
// 18-11: digitaal ontwerp — bestand bezorgd (met de hand: WeTransfer, WhatsApp…)
function zetBezorgd(db, d, datum, hoe) {
  db.prepare('UPDATE dossiers SET bezorgd_op = ?, bezorgd_hoe = ? WHERE id = ?').run(datum, hoe, d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', `Digitaal bestand bezorgd op ${dmj(datum)}${hoe ? ` (${hoe})` : ''}`);
}
r.post('/:id/bezorgd', actie('bezorgen', (db, d, body) => {
  const datum = body.datum || vandaag();
  if (!datumOk(datum)) throw new DomeinFout('Vul een geldige datum in');
  if (datum > vandaag()) throw new DomeinFout('De datum kan niet in de toekomst liggen.');
  const hoe = String(body.hoe ?? '').trim().slice(0, 200) || null;
  zetBezorgd(db, d, datum, hoe);
}));
r.post('/:id/bezorgd-ongedaan', actie('bezorgd_ongedaan', (db, d) => {
  db.prepare('UPDATE dossiers SET bezorgd_op = NULL, bezorgd_hoe = NULL WHERE id = ?').run(d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', '"Bestand bezorgd" ongedaan gemaakt');
}));
// Bestand mailen vanuit het ERP: gekozen bijlagen van het dossier naar de
// klant; gelukt → meteen "bezorgd". Max. 18 MB samen (Gmail laat 25 MB toe,
// bijlagen worden ~1/3 groter in een mail). Groter: WeTransfer + "Bestand bezorgd".
const MAX_MAIL_BYTES = 18 * 1024 * 1024;
r.post('/:id/bestand-mailen', async (req, res) => {
  const db = getDb();
  try {
    const id = idVan(req);
    const d = haal(db, id);
    if (!d.digitaal || !['nieuw', 'offerte', 'akkoord', 'gepland', 'geleverd'].includes(d.fase)) throw new DomeinFout(NIET_TOEGELATEN.bezorgen({ ...d, bezorgd_op: null }));
    if (!mailIngesteld()) throw new DomeinFout('Mailen is nog niet ingesteld (smtp_user/smtp_pass in de add-on-configuratie). Stuur het bestand zelf en kies dan "Bestand bezorgd".');
    const ids = [...new Set((Array.isArray(req.body?.bijlagen) ? req.body.bijlagen : []).map(Number))];
    if (!ids.length) throw new DomeinFout('Kies minstens één bestand om mee te sturen.');
    const bijlagen = ids.map(b => {
      const x = Number.isInteger(b) ? db.prepare(`SELECT * FROM bijlagen WHERE id = ? AND entiteit = 'dossier' AND entiteit_id = ?`).get(b, d.id) : null;
      if (!x) throw new DomeinFout('Een gekozen bestand hoort niet bij dit dossier.');
      return x;
    });
    const totaal = bijlagen.reduce((n, b) => n + (b.grootte || 0), 0);
    if (totaal > MAX_MAIL_BYTES) throw new DomeinFout(`De bestanden zijn samen ${(totaal / 1048576).toFixed(1).replace('.', ',')} MB: te groot om te mailen (max. 18 MB). Stuur ze via WeTransfer en kies dan "Bestand bezorgd".`);
    const inhoud = bijlagen.map(b => {
      try { return { naam: b.bestandsnaam, inhoud: fs.readFileSync(path.join(bijlagenMap(), b.pad)), type: /^(image|application\/pdf)/.test(b.mimetype || '') ? b.mimetype : 'application/octet-stream' }; }
      catch { throw new DomeinFout(`Het bestand "${b.bestandsnaam}" is niet meer gevonden. Voeg het opnieuw toe bij Bijlagen.`); }
    });
    const aan = String(req.body?.aan ?? '').trim();
    await verstuurVrij({ aan, onderwerp: req.body?.onderwerp || `Je ontwerp: ${d.titel || d.nummer}`, tekst: req.body?.tekst || '', bijlagen: inhoud });
    const namen = bijlagen.map(b => b.bestandsnaam).join(', ');
    db.transaction(() => {
      if (!d.bezorgd_op) zetBezorgd(db, d, vandaag(), `gemaild naar ${aan}: ${namen}`.slice(0, 200));
      else logGebeurtenis(db, 'dossier', d.id, 'status', `Bestand opnieuw gemaild naar ${aan}: ${namen}`);
    })();
    res.json(leesDossier(db, id));
  } catch (e) { res.status(e.status || (e instanceof DomeinFout || e instanceof MailFout ? 400 : 500)).json({ error: e.message }); }
});
// 05-12: voorschot (bedrag 0 of leeg = geen voorschot meer)
r.post('/:id/voorschot', actie('voorschot', (db, d, body) => {
  const t = String(body.bedrag ?? '').trim().replace(',', '.');
  const bedrag = t === '' ? 0 : Number(t);
  if (!Number.isFinite(bedrag) || bedrag < 0) throw new DomeinFout('Vul een geldig bedrag in (bv. 50 of 50,00).');
  if (bedrag === 0) {
    db.prepare('UPDATE dossiers SET voorschot_bedrag = NULL, voorschot_op = NULL, voorschot_hoe = NULL WHERE id = ?').run(d.id);
    logGebeurtenis(db, 'dossier', d.id, 'status', 'Voorschot weggehaald');
    return;
  }
  const datum = body.datum || vandaag();
  if (!datumOk(datum)) throw new DomeinFout('Vul een geldige datum in');
  if (datum > vandaag()) throw new DomeinFout('De datum van het voorschot kan niet in de toekomst liggen.');
  const hoe = String(body.hoe ?? '').trim().slice(0, 100) || null;
  const b = Math.round(bedrag * 100) / 100;
  db.prepare('UPDATE dossiers SET voorschot_bedrag = ?, voorschot_op = ?, voorschot_hoe = ? WHERE id = ?').run(b, datum, hoe, d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', `Voorschot ${euro(b)} ontvangen op ${dmj(datum)}${hoe ? ` (${hoe})` : ''}`);
}));
r.post('/:id/heropenen', actie('heropenen', (db, d) => {
  db.prepare('UPDATE dossiers SET geannuleerd_op = NULL WHERE id = ?').run(d.id);
  logGebeurtenis(db, 'dossier', d.id, 'status', 'Heropend');
  synchroniseer(db, d.id);
}));

// Samenvoegen (29-09): andere open dossiers van dezelfde klant hierin.
r.post('/:id/samenvoegen', (req, res) => {
  const db = getDb();
  try {
    const id = idVan(req);
    db.transaction(() => voegSamen(db, id, req.body?.dossiers))();
    res.json(leesDossier(db, id));
  } catch (e) {
    if (isFkFout(e)) return res.status(400).json({ error: 'Samenvoegen mislukt: onbekend dossier' });
    res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message });
  }
});

r.patch('/:id/archief', metFouten((req, res) => {
  const db = getDb(); const id = idVan(req);
  const g = req.body?.gearchiveerd ? 1 : 0;
  const oud = db.prepare('SELECT gearchiveerd FROM dossiers WHERE id = ?').get(id);
  if (!oud) return res.status(404).json({ error: 'Dossier niet gevonden' });
  if (oud.gearchiveerd !== g) db.transaction(() => {
    db.prepare('UPDATE dossiers SET gearchiveerd = ? WHERE id = ?').run(g, id);
    logGebeurtenis(db, 'dossier', id, g ? 'gearchiveerd' : 'hersteld', null);
  })();
  res.json({ ok: true });
}));

// Echt verwijderen: enkel als er niet afgerekend is (anders archiveren).
r.delete('/:id', (req, res) => {
  const db = getDb();
  try {
    const id = idVan(req);
    const d = haal(db, id);
    if (!d.acties.verwijderen) throw new DomeinFout(d.leveringen.length ? 'Er is al geleverd voor dit dossier. Archiveer het in plaats van te verwijderen.'
      : d.productie?.aantal_opdrachten ? 'Er zijn printopdrachten voor dit dossier. Annuleer of archiveer het in plaats van te verwijderen.'
      : d.offertes.some(o => o.verstuurd_op)
      ? 'Er is al een offerte verstuurd voor dit dossier. Annuleer of archiveer het in plaats van te verwijderen.'
      : d.fase === 'samengevoegd' ? 'Een samengevoegd dossier blijft bewaard als verwijzing (gearchiveerd).'
      : 'Een afgerekend dossier kan niet verwijderd worden. Archiveer het.');
    const bestanden = db.prepare(`SELECT pad FROM bijlagen WHERE entiteit = 'dossier' AND entiteit_id = ?`).all(id);
    db.transaction(() => {
      db.prepare('DELETE FROM dossiers WHERE id = ?').run(id);
      db.prepare(`DELETE FROM bijlagen WHERE entiteit = 'dossier' AND entiteit_id = ?`).run(id);
      wisHistoriek(db, 'dossier', id);
    })();
    for (const b of bestanden) { try { fs.unlinkSync(path.join(bijlagenMap(), b.pad)); } catch { /* al weg */ } }
    res.json({ ok: true });
  } catch (e) { res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message }); }
});

export default r;
