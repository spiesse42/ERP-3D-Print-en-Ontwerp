import { Router } from 'express';
import { getDb } from '../db/index.js';
import { logGebeurtenis, beschrijfWijzigingen, wisHistoriek } from '../domein/historiek.js';
import { zoekKlant } from '../domein/peppol.js';
import { DomeinFout } from '../domein/hulp.js';
import { leesKlantPrijzen, bewaarKlantPrijzen } from '../domein/klantprijzen.js';
import { klantBestanden, koppelMap, koppelLink, ontkoppel } from '../domein/klantmap.js';
import { driveIngesteld } from '../integraties/drive.js';

const r = Router();

const VELDEN = ['type', 'naam', 'voornaam', 'bedrijfsnaam', 'email', 'telefoon', 'gsm',
  'straat', 'huisnummer', 'postcode', 'gemeente', 'land', 'btw_nummer', 'peppol_id', 'notities', 'familie'];

// Labels voor de historiek ("Gemeente: Mol → Geel").
const LABELS = {
  type: 'Type', naam: 'Naam', voornaam: 'Voornaam', bedrijfsnaam: 'Bedrijfsnaam', email: 'E-mail',
  telefoon: 'Telefoon', gsm: 'Gsm', straat: 'Straat', huisnummer: 'Huisnummer', postcode: 'Postcode',
  gemeente: 'Gemeente', land: 'Land', familie: 'Familie / vriend', btw_nummer: 'Ondernemingsnummer', peppol_id: 'Peppol-ID', notities: 'Notities',
};

// Leest en valideert de velden uit het formulier. Lege tekst wordt NULL.
// Een particulier heeft geen bedrijfsnaam of Peppol-ID: die worden gewist
// als je het type terugzet (vroeger bleven ze onzichtbaar bewaard, UX #28).
function leesKlant(body) {
  const k = {};
  for (const v of VELDEN) {
    const w = body?.[v];
    k[v] = (w === undefined || w === null || String(w).trim() === '') ? null : String(w).trim();
  }
  k.type = k.type || 'particulier';
  // familie & vrienden (04-10): hun dossiers rekenen het filament aan inkoopprijs
  const f = body?.familie;
  k.familie = f === true || f === 1 || f === '1' || f === 'true' ? 1 : 0;
  if (!['particulier', 'zakelijk'].includes(k.type)) return { fout: 'Type moet particulier of zakelijk zijn' };
  if (k.type === 'particulier' && !k.naam) return { fout: 'Naam is verplicht' };
  if (k.type === 'zakelijk' && !k.naam && !k.bedrijfsnaam) return { fout: 'Bedrijfsnaam is verplicht' };
  if (k.type === 'particulier') { k.bedrijfsnaam = null; k.peppol_id = null; }
  // land (29-09): ISO-code (NL, DE, …); België = leeg
  if (k.land) { k.land = k.land.toUpperCase(); if (k.land === 'BE') k.land = null; else if (!/^[A-Z]{2}$/.test(k.land)) return { fout: 'Land: gebruik de landcode (bv. NL, FR, DE)' }; }
  // btw-nummer met landcode, zonder spaties/puntjes (BE0123456789)
  if (k.btw_nummer) k.btw_nummer = k.btw_nummer.replace(/[\s.\-]/g, '').toUpperCase();
  if (k.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(k.email)) return { fout: 'Dit e-mailadres lijkt niet geldig' };
  return { k };
}

// GET /api/klanten?archief=1 → enkel gearchiveerde; ?archief=alle → allemaal;
// standaard enkel actieve klanten (zoals in Odoo).
r.get('/', (req, res) => {
  const a = req.query.archief;
  const where = a === 'alle' ? '' : a === '1' ? 'WHERE gearchiveerd = 1' : 'WHERE gearchiveerd = 0';
  res.json(getDb().prepare(`SELECT * FROM klanten ${where} ORDER BY COALESCE(bedrijfsnaam, naam) COLLATE NOCASE, voornaam COLLATE NOCASE`).all());
});

// Opzoeken op btw-nummer (29-09): naam en adres (VIES) + Peppol-ID (register
// en Directory). Bewaart niets: het formulier vult in, jij slaat op.
r.get('/opzoeken', async (req, res) => {
  try { res.json(await zoekKlant(req.query.btw, { land: req.query.land })); }
  catch (e) { res.status(e instanceof DomeinFout ? 400 : 502).json({ error: e.message }); }
});

// 29-10: prijsafspraken (bv. wederverkoper: bubble letter € 1,75)
r.get('/:id/prijzen', (req, res) => res.json(leesKlantPrijzen(getDb(), req.params.id)));
r.put('/:id/prijzen', (req, res) => {
  const db = getDb();
  try {
    const uit = db.transaction(() => bewaarKlantPrijzen(db, req.params.id, req.body?.prijzen))();
    logGebeurtenis(db, 'klant', Number(req.params.id), 'gewijzigd', `Prijsafspraken: ${uit.length ? uit.map(x => `${x.naam} € ${String(x.prijs).replace('.', ',')}`).join(', ') : 'geen'}`);
    res.json(uit);
  } catch (e) { res.status(e instanceof DomeinFout ? e.status || 400 : 500).json({ error: e.message }); }
});
// 16-12: klantenmap op Google Drive (bestanden als links op de klantenfiche)
const fout = (res, e) => res.status(e.status || (e instanceof DomeinFout ? 400 : 500)).json({ error: e.message });
r.get('/:id/drive', async (req, res) => {
  try { res.json(await klantBestanden(getDb(), req.params.id)); } catch (e) { fout(res, e); }
});
// body: { maak: true } = zoeken en anders aanmaken; { link } = bestaande map koppelen
r.post('/:id/drive', async (req, res) => {
  const db = getDb();
  try {
    const m = req.body?.link ? await koppelLink(db, req.params.id, req.body.link) : await koppelMap(db, req.params.id, { maak: !!req.body?.maak });
    if (m) logGebeurtenis(db, 'klant', Number(req.params.id), 'gewijzigd', m.nieuw ? `Map "${m.naam}" aangemaakt op Google Drive` : `Gekoppeld aan map "${m.naam}" op Google Drive`);
    res.json(await klantBestanden(db, req.params.id));
  } catch (e) { fout(res, e); }
});
r.delete('/:id/drive', (req, res) => {
  try { ontkoppel(getDb(), req.params.id); res.json({ ok: true }); } catch (e) { fout(res, e); }
});

r.get('/:id', (req, res) => {
  const klant = getDb().prepare(`SELECT k.*, (SELECT COUNT(*) FROM dossiers d WHERE d.klant_id = k.id) AS aantal_dossiers
    FROM klanten k WHERE k.id = ?`).get(req.params.id);
  if (!klant) return res.status(404).json({ error: 'Klant niet gevonden' });
  res.json(klant);
});

r.post('/', (req, res) => {
  const { k, fout } = leesKlant(req.body);
  if (fout) return res.status(400).json({ error: fout });
  const db = getDb();
  const maak = db.transaction(() => {
    const id = db.prepare(`INSERT INTO klanten (${VELDEN.join(',')}) VALUES (${VELDEN.map(() => '?').join(',')})`)
      .run(...VELDEN.map(v => k[v])).lastInsertRowid;
    logGebeurtenis(db, 'klant', id, 'aangemaakt', null);
    return id;
  });
  try {
    const id = maak();
    res.status(201).json({ id });
    // 16-12: map op Google Drive zoeken of aanmaken (op de achtergrond; mislukt het,
    // dan kan het later vanuit de klantenfiche → Bestanden)
    if (driveIngesteld()) {
      koppelMap(db, id, { maak: true })
        .then(m => { if (m) logGebeurtenis(db, 'klant', Number(id), 'gewijzigd', m.nieuw ? `Map "${m.naam}" aangemaakt op Google Drive` : `Gekoppeld aan map "${m.naam}" op Google Drive`); })
        .catch(e => console.warn(`[drive] map voor klant ${id}: ${e.message}`));
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

r.put('/:id', (req, res) => {
  const { k, fout } = leesKlant(req.body);
  if (fout) return res.status(400).json({ error: fout });
  const db = getDb();
  const oud = db.prepare('SELECT * FROM klanten WHERE id = ?').get(req.params.id);
  if (!oud) return res.status(404).json({ error: 'Klant niet gevonden' });
  const bewaar = db.transaction(() => {
    db.prepare(`UPDATE klanten SET ${VELDEN.map(v => `${v}=?`).join(',')} WHERE id=?`)
      .run(...VELDEN.map(v => k[v]), oud.id);
    const jn = x => ({ ...x, familie: x.familie ? 'ja' : 'nee' });
    const tekst = beschrijfWijzigingen(jn(oud), jn(k), LABELS);
    if (tekst) logGebeurtenis(db, 'klant', oud.id, 'gewijzigd', tekst);
  });
  try {
    bewaar();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Archiveren i.p.v. verwijderen (Odoo): de klant verdwijnt uit de lijsten,
// maar blijft bestaan voor alles wat er later naar verwijst (dossiers).
r.patch('/:id/archief', (req, res) => {
  const db = getDb();
  const gearchiveerd = req.body?.gearchiveerd ? 1 : 0;
  const oud = db.prepare('SELECT gearchiveerd FROM klanten WHERE id = ?').get(req.params.id);
  if (!oud) return res.status(404).json({ error: 'Klant niet gevonden' });
  if (oud.gearchiveerd === gearchiveerd) return res.json({ ok: true });
  db.transaction(() => {
    db.prepare('UPDATE klanten SET gearchiveerd = ? WHERE id = ?').run(gearchiveerd, req.params.id);
    logGebeurtenis(db, 'klant', Number(req.params.id), gearchiveerd ? 'gearchiveerd' : 'hersteld', null);
  })();
  res.json({ ok: true });
});

// Echt verwijderen blijft mogelijk (bv. een per ongeluk aangemaakte klant).
// Vanaf stap 5 weigert dit voor klanten met dossiers (foreign key).
r.delete('/:id', (req, res) => {
  const db = getDb();
  try {
    const weg = db.transaction(() => {
      const info = db.prepare('DELETE FROM klanten WHERE id = ?').run(req.params.id);
      if (info.changes) wisHistoriek(db, 'klant', Number(req.params.id));
      return info.changes;
    })();
    if (!weg) return res.status(404).json({ error: 'Klant niet gevonden' });
    res.json({ ok: true });
  } catch (e) {
    if (String(e.message).includes('FOREIGN KEY')) {
      return res.status(400).json({ error: 'Deze klant wordt nog gebruikt. Archiveer de klant in plaats van te verwijderen.' });
    }
    res.status(500).json({ error: e.message });
  }
});

export default r;
