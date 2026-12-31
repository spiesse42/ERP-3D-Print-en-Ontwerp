// ═══════════════════════════════════════════════════════════════════════
// /api/voorraad — artikelen, boekingen, mutaties, te bestellen, telling,
// categorieën (stap 3a)
// ═══════════════════════════════════════════════════════════════════════
import { berekenVoorraadlijst, vastleggen, leesVastgelegd, lijstVastgelegd, wisVastgelegd, voorraadlijstExcel } from '../domein/voorraadlijst.js';
import { Router } from 'express';
import { getDb } from '../db/index.js';
import { DomeinFout, isFkFout, isUniekFout, rond } from '../domein/hulp.js';
import { logGebeurtenis, beschrijfWijzigingen, wisHistoriek } from '../domein/historiek.js';
import { leesArtikelen, leesArtikel, leesArtikelInvoer, leesLeveranciersInvoer, categoriePaden, maakArtikel, KOLOMMEN , normaliseerRol } from '../domein/artikelen.js';
import { boekIn, boekUit, corrigeer, teBestellen, REDENEN_IN, REDENEN_UIT } from '../domein/voorraad.js';
import { kostPerKg } from '../productie/kost.js';
import { kostVanArtikel } from './producten.js';
import multer from 'multer';
import { tellingExcel, leesTellingExcel } from '../domein/tellinglijst.js';
import { startoverzicht, artikelenUitKostregels } from '../domein/startoverzicht.js';
import { aankopenVanArtikel, zetVerpakking } from '../domein/verpakking.js';
import { markeerTelling } from '../domein/jaarafsluiting.js';

const r = Router();

// Eén foutafhandeling voor alle routes hier: regelfouten → 400 met uitleg.
function metFouten(fn) {
  // 24-12: ook async routes (Excel-exports): een geweigerde promise mag de add-on niet laten crashen
  const fout = (res, e) => {
    if (res.headersSent) return;
    if (e instanceof DomeinFout) return res.status(400).json({ error: e.message });
    if (isUniekFout(e)) return res.status(400).json({ error: uniekTekst(e) });
    if (isFkFout(e)) return res.status(400).json({ error: 'Onbekende prijsgroep, kleur, categorie of leverancier' });
    res.status(500).json({ error: e.message });
  };
  return (req, res) => {
    try { const p = fn(req, res); if (p && typeof p.catch === 'function') p.catch(e => fout(res, e)); } catch (e) { fout(res, e); }
  };
}
function uniekTekst(e) {
  const m = e.message;
  if (m.includes('artikelen.filament_type_id') || m.includes('uq_artikelen_filament')) return 'Voor deze prijsgroep en kleur (en dit rolgewicht) bestaat al een artikel';
  if (m.includes('artikelen.naam')) return 'Er bestaat al een artikel of dienst met deze naam';
  if (m.includes('artikel_leveranciers')) return 'Deze productcode van de leverancier is al aan een ander artikel gekoppeld';
  if (m.includes('categorieen')) return 'Er bestaat al een categorie met deze naam op die plaats';
  return 'Bestaat al';
}
const idVan = req => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new DomeinFout('Ongeldig id');
  return id;
};
const fmt = n => String(rond(n)).replace('.', ',');
const euro = n => `€ ${Number(n).toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

// ── Artikelen ─────────────────────────────────────────────────────────────
r.get('/artikelen', metFouten((req, res) => {
  const type = req.query.type || null;
  const db = getDb();
  // 10-10: foto (eerste afbeelding bij het artikel) en kost per stuk voor de lijst
  const foto = db.prepare(`SELECT id FROM bijlagen WHERE entiteit = 'artikel' AND entiteit_id = ? AND mimetype LIKE 'image/%' ORDER BY id LIMIT 1`);
  const partij = db.prepare(`SELECT SUM(aantal_resterend * prijs_per_eenheid) / SUM(aantal_resterend) p FROM voorraad_partijen
    WHERE artikel_id = ? AND aantal_resterend > 0 AND prijs_per_eenheid IS NOT NULL`);
  res.json(leesArtikelen(db, { archief: String(req.query.archief ?? '0'), type }).map(a => {
    let kost = null;
    try {
      if (a.type === 'filament') {
        const kg = kostPerKg(db, { artikel_id: a.id });
        kost = kg == null ? null : { bedrag: rond(kg, 2), soort: 'inkoop', per: 'kg' };
      } else if (a.zelf_geprint) {
        const k = kostVanArtikel(db, a, { advies: false });
        kost = k.per_stuk ? { bedrag: rond(k.per_stuk.bedrag, 2), soort: k.per_stuk.bron, onvolledig: !!k.per_stuk.onvolledig } : null;
      } else if (a.wordt_gekocht) {
        const b = partij.get(a.id).p ?? a.inkoopprijs;
        kost = b == null ? null : { bedrag: rond(b, 2), soort: 'inkoop' };
      }
    } catch { kost = null; }
    return { ...a, foto_id: foto.get(a.id)?.id ?? null, kost };
  }));
}));

r.get('/artikelen/:id', metFouten((req, res) => {
  const a = leesArtikel(getDb(), idVan(req));
  if (!a) return res.status(404).json({ error: 'Artikel niet gevonden' });
  res.json(a);
}));

// Labels voor de historiek. Id's worden eerst naar namen vertaald.
const LABELS = {
  type: 'Type', naam: 'Naam', prijsgroep: 'Prijsgroep', kleur: 'Kleur', categorie: 'Categorie',
  gekocht: 'Wordt gekocht', verkocht: 'Wordt verkocht', zelf: 'Printen we zelf', eenheid: 'Eenheid',
  verkoopprijs: 'Verkoopprijs', inkoopprijs: 'Inkoopprijs', marge_pct: 'Marge %', productieprijs: 'Productieprijs',
  vast: 'Vaste prijs', min_voorraad: 'Minimum', max_voorraad: 'Maximum', locatie: 'Locatie', notities: 'Notities',
  open: 'Aangebroken bijhouden',
};
function voorHistoriek(db, a) {
  const paden = categoriePaden(db);
  const pg = a.filament_type_id ? db.prepare(`SELECT m.naam || ' ' || mat.naam n FROM filament_types ft
    JOIN filament_merken m ON m.id = ft.merk_id JOIN filament_materialen mat ON mat.id = ft.materiaal_id WHERE ft.id = ?`).get(a.filament_type_id)?.n : null;
  const kleur = a.kleur_id ? db.prepare('SELECT naam FROM filament_kleuren WHERE id = ?').get(a.kleur_id)?.naam : null;
  const jn = v => (v ? 'ja' : 'nee');
  return {
    ...a, prijsgroep: pg, kleur, categorie: a.categorie_id ? paden.get(a.categorie_id) : null,
    gekocht: jn(a.wordt_gekocht), verkocht: jn(a.wordt_verkocht), zelf: jn(a.zelf_geprint), vast: jn(a.vaste_prijs), open: jn(a.open_bijhouden),
  };
}

function bewaarLeveranciers(db, artikelId, lijst) {
  if (lijst === undefined) return false;
  const oud = db.prepare(`SELECT leverancier_id, productcode, omschrijving, laatste_prijs, levertijd_dagen, voorkeur
    FROM artikel_leveranciers WHERE artikel_id = ? ORDER BY voorkeur DESC, id`).all(artikelId);
  db.prepare('DELETE FROM artikel_leveranciers WHERE artikel_id = ?').run(artikelId);
  const ins = db.prepare(`INSERT INTO artikel_leveranciers (artikel_id, leverancier_id, productcode, omschrijving, laatste_prijs, levertijd_dagen, voorkeur)
    VALUES (?,?,?,?,?,?,?)`);
  for (const l of lijst) ins.run(artikelId, l.leverancier_id, l.productcode, l.omschrijving, l.laatste_prijs, l.levertijd_dagen, l.voorkeur);
  const sleutel = rijen => JSON.stringify([...rijen].map(l => [l.leverancier_id, l.productcode, l.omschrijving, l.laatste_prijs, l.levertijd_dagen, l.voorkeur]).sort());
  return sleutel(oud) !== sleutel(lijst);
}

const HERKOMST = { proefberekening: 'Aangemaakt vanuit de proefberekening', dossier: 'Aangemaakt vanuit een dossier' };

r.post('/artikelen', metFouten((req, res) => {
  const db = getDb();
  const a = leesArtikelInvoer(req.body);
  const lev = leesLeveranciersInvoer(req.body.leveranciers);
  // Herkomst voor de historiek, enkel uit een vaste lijst (geen vrije tekst).
  const tekst = HERKOMST[req.body?.herkomst] || null;
  const id = db.transaction(() => {
    const nieuw = maakArtikel(db, a, tekst);
    bewaarLeveranciers(db, nieuw, lev);
    return nieuw;
  })();
  res.status(201).json({ id });
}));

r.put('/artikelen/:id', metFouten((req, res) => {
  const db = getDb();
  const id = idVan(req);
  const oud = db.prepare('SELECT * FROM artikelen WHERE id = ?').get(id);
  if (!oud) return res.status(404).json({ error: 'Artikel niet gevonden' });
  const a = normaliseerRol(db, leesArtikelInvoer(req.body));
  // 31-12: niet meegestuurd = ongewijzigd (geen nieuw voorstel op basis van de naam)
  if (req.body.open_bijhouden === undefined && a.type === 'artikel') a.open_bijhouden = oud.open_bijhouden ? 1 : 0;
  const lev = leesLeveranciersInvoer(req.body.leveranciers);
  if (a.type !== oud.type) {
    const gebruikt = db.prepare('SELECT (SELECT COUNT(*) FROM voorraad_mutaties WHERE artikel_id = ?) + (SELECT COUNT(*) FROM aankoop_regels WHERE artikel_id = ?) n').get(id, id).n;
    if (gebruikt) throw new DomeinFout('Het type kan niet meer veranderen: er zijn al voorraadbewegingen of aankopen voor dit artikel');
  }
  db.transaction(() => {
    db.prepare(`UPDATE artikelen SET ${KOLOMMEN.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...KOLOMMEN.map(k => a[k]), id);
    // uitgevinkt: geen open rollen meer bijhouden
    if (a.type !== 'filament' && !a.open_bijhouden) db.prepare('UPDATE artikelen SET rollen_open = 0, rol_open_op = NULL WHERE id = ?').run(id);
    const levGewijzigd = bewaarLeveranciers(db, id, lev);
    let tekst = beschrijfWijzigingen(voorHistoriek(db, oud), voorHistoriek(db, a), LABELS);
    if (levGewijzigd) tekst = [tekst, 'Leveranciersgegevens gewijzigd'].filter(Boolean).join('; ');
    if (tekst) logGebeurtenis(db, 'artikel', id, 'gewijzigd', tekst);
  })();
  res.json({ ok: true });
}));

// 16-10: artikel kopiëren om een gelijkaardig product snel aan te maken.
// Mee: eigenschappen, prijzen, printprofiel, onderdelen, leveranciers en de
// webshopgegevens (tekst, kleuren, vinkjes; verborgen). Niet mee: voorraad,
// bewegingen, foto's/bestanden, Sanity-koppeling, slug en historiek.
// 23-12: aantal rollen open / in gebruik (Voorraadtelling). Gecontroleerd
// tegen de voorraad op dat moment (bij de telling: NA het inboeken).
function zetRollenOpen(db, artikelId, aantal) {
  const a = db.prepare('SELECT id, type, rollen_open, open_bijhouden FROM artikelen WHERE id = ?').get(Number(artikelId));
  if (!a) throw new DomeinFout('Artikel niet gevonden');
  // 31-12: ook artikels met "aangebroken bijhouden" (tape, folie, …)
  if (a.type !== 'filament' && !a.open_bijhouden) throw new DomeinFout('Open / in gebruik: enkel bij filament of bij een artikel met "Aangebroken bijhouden" aangevinkt.');
  const t = String(aantal ?? '').trim();
  const n = t === '' ? 0 : Number(t.replace(',', '.'));
  if (!Number.isInteger(n) || n < 0) throw new DomeinFout('Aantal open rollen: een geheel getal (0 of meer).');
  const vr = db.prepare('SELECT COALESCE(SUM(aantal_resterend), 0) v FROM voorraad_partijen WHERE artikel_id = ?').get(a.id).v;
  if (n > Math.ceil(vr - 1e-9)) throw new DomeinFout(`${n} rollen open, maar er zijn maar ${String(Math.round(vr * 1000) / 1000).replace('.', ',')} rollen in voorraad.`);
  db.prepare(`UPDATE artikelen SET rollen_open = ?, rol_open_op = CASE WHEN ? = 0 THEN NULL ELSE COALESCE(rol_open_op, date('now')) END WHERE id = ?`).run(n, n, a.id);
  if (n !== a.rollen_open) logGebeurtenis(db, 'artikel', a.id, 'gewijzigd', `Rollen open: ${a.rollen_open} → ${n}`);
  return { gewijzigd: n !== a.rollen_open, ...db.prepare('SELECT id, rollen_open, rol_open_op FROM artikelen WHERE id = ?').get(a.id) };
}
const db_ = fn => { const db = getDb(); return db.transaction(() => fn(db))(); };
r.put('/artikelen/:id/rol-open', metFouten((req, res) => res.json(db_(db => zetRollenOpen(db, req.params.id, req.body?.aantal)))));
r.post('/artikelen/:id/kopie', metFouten((req, res) => {
  const db = getDb();
  const id = idVan(req);
  const oud = db.prepare('SELECT * FROM artikelen WHERE id = ?').get(id);
  if (!oud) return res.status(404).json({ error: 'Artikel niet gevonden' });
  if (oud.type === 'filament') throw new DomeinFout('Een filament kun je niet kopiëren: per prijsgroep en kleur bestaat er maar één artikel');
  const bestaat = n => db.prepare('SELECT 1 FROM artikelen WHERE naam = ? COLLATE NOCASE').get(n);
  let naam = `${oud.naam} (kopie)`;
  for (let i = 2; bestaat(naam); i++) naam = `${oud.naam} (kopie ${i})`;
  let webshop = null;
  if (oud.webshop_data) {
    // foto's en bijlagen horen bij het oorspronkelijke product; nieuw product blijft verborgen tot je het controleert
    const { image_bijlage_id, photo_bijlage_ids, assets, createdAt, ...rest } = JSON.parse(oud.webshop_data);
    // de keuzes (labels, prijzen) blijven, hun foto's niet
    const sizeVariants = Array.isArray(rest.sizeVariants) ? rest.sizeVariants.map(v => ({ ...v, image_bijlage_id: null, sanity_image: null })) : rest.sizeVariants;
    webshop = JSON.stringify({ ...rest, sizeVariants, image_bijlage_id: null, photo_bijlage_ids: [], createdAt: null, hidden: true });
  }
  const nieuwId = db.transaction(() => {
    const nieuw = maakArtikel(db, { ...oud, naam }, `Gekopieerd van "${oud.naam}"`);
    db.prepare('UPDATE artikelen SET printprofiel = ?, webshop_gewicht_g = ?, webshop_data = ? WHERE id = ?')
      .run(oud.printprofiel, oud.webshop_gewicht_g, webshop, nieuw);
    db.prepare(`INSERT INTO artikel_leveranciers (artikel_id, leverancier_id, productcode, omschrijving, laatste_prijs, levertijd_dagen, voorkeur)
      SELECT ?, leverancier_id, NULL, omschrijving, laatste_prijs, levertijd_dagen, voorkeur FROM artikel_leveranciers WHERE artikel_id = ?`).run(nieuw, id);
    db.prepare('INSERT INTO artikel_onderdelen (artikel_id, onderdeel_id, aantal, volgorde) SELECT ?, onderdeel_id, aantal, volgorde FROM artikel_onderdelen WHERE artikel_id = ?').run(nieuw, id);
    return nieuw;
  })();
  res.status(201).json({ id: nieuwId, naam });
}));

// 10-10: enkel de verkoopprijs (snel invullen vanuit de lijst); leeg = geen prijs
r.patch('/artikelen/:id/verkoopprijs', metFouten((req, res) => {
  const db = getDb();
  const id = idVan(req);
  const oud = db.prepare('SELECT type, verkoopprijs FROM artikelen WHERE id = ?').get(id);
  if (!oud) return res.status(404).json({ error: 'Artikel niet gevonden' });
  if (oud.type === 'filament') throw new DomeinFout('Filament heeft een prijs per kg (Materiaalprijzen), geen verkoopprijs per stuk');
  const w = req.body?.verkoopprijs;
  const leeg = w === null || w === undefined || String(w).trim() === '';
  const n = leeg ? null : parseFloat(String(w).replace(',', '.'));
  if (!leeg && (!Number.isFinite(n) || n < 0)) throw new DomeinFout('Verkoopprijs moet een getal vanaf 0 zijn');
  const prijs = n === null ? null : Math.round(n * 10000) / 10000;
  if (prijs === oud.verkoopprijs) return res.json({ ok: true, verkoopprijs: prijs });
  db.transaction(() => {
    db.prepare('UPDATE artikelen SET verkoopprijs = ?, wordt_verkocht = CASE WHEN ? IS NULL THEN wordt_verkocht ELSE 1 END WHERE id = ?').run(prijs, prijs, id);
    logGebeurtenis(db, 'artikel', id, 'gewijzigd', `Verkoopprijs: ${oud.verkoopprijs ?? '—'} → ${prijs ?? '—'}`);
  })();
  res.json({ ok: true, verkoopprijs: prijs });
}));

r.patch('/artikelen/:id/archief', metFouten((req, res) => {
  const db = getDb();
  const id = idVan(req);
  const aan = req.body?.gearchiveerd ? 1 : 0;
  const oud = db.prepare('SELECT gearchiveerd FROM artikelen WHERE id = ?').get(id);
  if (!oud) return res.status(404).json({ error: 'Artikel niet gevonden' });
  if (oud.gearchiveerd === aan) return res.json({ ok: true });
  db.transaction(() => {
    db.prepare('UPDATE artikelen SET gearchiveerd = ? WHERE id = ?').run(aan, id);
    logGebeurtenis(db, 'artikel', id, aan ? 'gearchiveerd' : 'hersteld', null);
  })();
  res.json({ ok: true });
}));

// Echt verwijderen kan enkel zolang er niets naar het artikel verwijst
// (voorraad, aankopen). Anders: archiveren.
r.delete('/artikelen/:id', (req, res) => {
  const db = getDb();
  try {
    const id = idVan(req);
    const weg = db.transaction(() => {
      const n = db.prepare('DELETE FROM artikelen WHERE id = ?').run(id).changes;
      if (n) wisHistoriek(db, 'artikel', id);
      return n;
    })();
    if (!weg) return res.status(404).json({ error: 'Artikel niet gevonden' });
    res.json({ ok: true });
  } catch (e) {
    if (isFkFout(e)) return res.status(400).json({ error: 'Dit artikel heeft al voorraadbewegingen of aankopen. Archiveer het in plaats van te verwijderen.' });
    if (e instanceof DomeinFout) return res.status(400).json({ error: e.message });
    res.status(500).json({ error: e.message });
  }
});

// ── Partijen en boekingen ────────────────────────────────────────────────
// 23-12: aankoopprijs van een partij aanpassen (bv. ontbrekende prijs). Hangt de partij aan een
// aankoopregel zonder prijs, dan krijgt die regel dezelfde prijs (aankoop en voorraad kloppen samen).
function zetPartijPrijs(db, partij, prijs) {
  const oud = partij.prijs_per_eenheid;
  db.prepare('UPDATE voorraad_partijen SET prijs_per_eenheid = ? WHERE id = ?').run(prijs, partij.id);
  if (partij.aankoop_regel_id) db.prepare('UPDATE aankoop_regels SET prijs_per_eenheid = ROUND(? * COALESCE(per_verpakking, 1), 4) WHERE id = ? AND prijs_per_eenheid IS NULL').run(prijs, partij.aankoop_regel_id);
  const f = v => (v == null ? 'geen' : `€ ${String(v).replace('.', ',')}`);
  logGebeurtenis(db, 'artikel', partij.artikel_id, 'gewijzigd', `Aankoopprijs partij van ${partij.ontvangen_op}: ${f(oud)} → ${f(prijs)}`);
}
const leesPrijs = w => {
  const p = typeof w === 'number' ? w : parseFloat(String(w ?? '').replace(',', '.'));
  if (!Number.isFinite(p) || p < 0) throw new DomeinFout('Prijs: een getal ≥ 0 (incl. btw).');
  return Math.round(p * 10000) / 10000;
};
// 23-12: enkel het rolgewicht van een filamentartikel aanpassen (bv. "is een 200 g-rol")
r.put('/artikelen/:id/rolgewicht', metFouten((req, res) => {
  const db = getDb();
  const a = db.prepare('SELECT * FROM artikelen WHERE id = ?').get(idVan(req));
  if (!a) return res.status(404).json({ error: 'Artikel niet gevonden' });
  if (a.type !== 'filament') throw new DomeinFout('Enkel bij filament.');
  const t = String(req.body?.rol_g ?? '').trim();
  const g = t === '' ? null : parseFloat(t.replace(',', '.'));
  if (g !== null && (!Number.isFinite(g) || g <= 0)) throw new DomeinFout('Rolgewicht moet groter dan 0 zijn (in gram)');
  const n = normaliseerRol(db, { ...a, rol_g: g });
  db.transaction(() => {
    db.prepare('UPDATE artikelen SET rol_g = ? WHERE id = ?').run(n.rol_g, a.id);
    logGebeurtenis(db, 'artikel', a.id, 'gewijzigd', `Rolgewicht: ${a.rol_g ?? 'prijsgroep'} → ${n.rol_g ?? 'prijsgroep'}${n.rol_g ? ' g' : ''}`);
  })();
  res.json({ id: a.id, rol_g: n.rol_g });
}));
r.put('/partijen/:id/prijs', metFouten((req, res) => {
  const db = getDb();
  const p = db.prepare('SELECT * FROM voorraad_partijen WHERE id = ?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Partij niet gevonden' });
  db.transaction(() => zetPartijPrijs(db, p, leesPrijs(req.body?.prijs)))();
  res.json({ ok: true });
}));
// alle partijen van een artikel zonder prijs in één keer aanvullen
r.put('/artikelen/:id/prijs-aanvullen', metFouten((req, res) => {
  const db = getDb();
  const prijs = leesPrijs(req.body?.prijs);
  const l = db.prepare('SELECT * FROM voorraad_partijen WHERE artikel_id = ? AND prijs_per_eenheid IS NULL').all(idVan(req));
  db.transaction(() => l.forEach(p => zetPartijPrijs(db, p, prijs)))();
  res.json({ aangevuld: l.length });
}));
// 31-12: op welke aankopen/facturen staat dit artikel; verpakkingsgrootte instellen
r.get('/artikelen/:id/aankopen', metFouten((req, res) => res.json(aankopenVanArtikel(getDb(), idVan(req)))));
r.post('/artikelen/:id/verpakking', metFouten((req, res) => {
  const db = getDb();
  res.json(db.transaction(() => zetVerpakking(db, idVan(req), { stuks: req.body?.stuks, omrekenen: !!req.body?.omrekenen }))());
}));
r.get('/artikelen/:id/partijen', metFouten((req, res) => {
  // herkomst: aankoop, of (stap 6c) de printopdracht/het dossier dat de stuks maakte
  res.json(getDb().prepare(`SELECT p.*, ak.nummer AS aankoop_nummer, ak.id AS aankoop_id, pd.dossier_id AS productie_dossier_id, pd.dossier_nummer AS productie_dossier_nummer
    FROM voorraad_partijen p
    LEFT JOIN aankoop_regels ar ON ar.id = p.aankoop_regel_id
    LEFT JOIN aankopen ak ON ak.id = ar.aankoop_id
    LEFT JOIN (SELECT m.partij_id, d.id AS dossier_id, d.nummer AS dossier_nummer FROM voorraad_mutaties m
      JOIN printopdrachten o ON o.id = m.bron_id JOIN dossier_regels r ON r.id = o.dossier_regel_id JOIN dossiers d ON d.id = r.dossier_id
      WHERE m.bron_type = 'printopdracht' AND m.reden = 'productie' AND m.aantal > 0) pd ON pd.partij_id = p.id
    WHERE p.artikel_id = ? ORDER BY (p.aantal_resterend > 0) DESC, p.ontvangen_op, p.id`).all(idVan(req)));
}));

// POST { richting: 'in' | 'uit' | 'corrigeer', aantal, reden?, prijs_per_eenheid?, datum?, locatie?, notitie? }
const REDEN_TEKST = { ontvangst: 'ontvangen', productie: 'geproduceerd', gebruik: 'gebruikt', levering: 'geleverd', correctie: 'correctie' };
r.post('/artikelen/:id/boeking', metFouten((req, res) => {
  const db = getDb();
  const id = idVan(req);
  const b = req.body || {};
  const notitie = b.notitie ? String(b.notitie).trim() || null : null;
  const resultaat = db.transaction(() => {
    let tekst;
    let uit;
    if (b.richting === 'in') {
      const reden = b.reden || 'ontvangst';
      if (!REDENEN_IN.includes(reden)) throw new DomeinFout('Ongeldige reden');
      const prijs = b.prijs_per_eenheid === '' || b.prijs_per_eenheid == null ? null : Number(String(b.prijs_per_eenheid).replace(',', '.'));
      uit = boekIn(db, { artikelId: id, aantal: b.aantal, prijs, datum: b.datum || null, locatie: b.locatie || null, reden, notitie });
      tekst = `+${fmt(uit.aantal)} ${REDEN_TEKST[reden]}${prijs != null ? ` aan ${euro(prijs)} per eenheid` : ''}`;
    } else if (b.richting === 'uit') {
      const reden = b.reden || 'gebruik';
      if (!REDENEN_UIT.includes(reden)) throw new DomeinFout('Ongeldige reden');
      uit = boekUit(db, { artikelId: id, aantal: b.aantal, reden, notitie });
      tekst = `−${fmt(uit.aantal)} ${REDEN_TEKST[reden]}`;
    } else if (b.richting === 'corrigeer') {
      uit = corrigeer(db, id, b.aantal, notitie);
      if (!uit.verschil) return { ...uit, ongewijzigd: true };
      tekst = `Aantal aangepast: ${fmt(uit.oud)} → ${fmt(uit.nieuw)}`;
    } else throw new DomeinFout('Richting moet in, uit of corrigeer zijn');
    logGebeurtenis(db, 'artikel', id, 'voorraad', notitie ? `${tekst} (${notitie})` : tekst);
    return uit;
  })();
  res.json(resultaat);
}));

// ── Mutaties (logboek) ───────────────────────────────────────────────────
r.get('/mutaties', metFouten((req, res) => {
  const db = getDb();
  const waar = [];
  const par = [];
  if (req.query.artikel_id) { waar.push('mu.artikel_id = ?'); par.push(Number(req.query.artikel_id)); }
  if (req.query.reden) { waar.push('mu.reden = ?'); par.push(String(req.query.reden)); }
  const limiet = Math.min(Math.max(parseInt(req.query.limiet, 10) || 500, 1), 5000);
  const rijen = db.prepare(`SELECT mu.*, a.type, a.naam, a.eenheid, m.naam merk, mat.naam materiaal, k.naam kleur, k.hex kleur_hex,
      p.prijs_per_eenheid
    FROM voorraad_mutaties mu
    JOIN artikelen a ON a.id = mu.artikel_id
    LEFT JOIN voorraad_partijen p ON p.id = mu.partij_id
    LEFT JOIN filament_types ft ON ft.id = a.filament_type_id
    LEFT JOIN filament_merken m ON m.id = ft.merk_id
    LEFT JOIN filament_materialen mat ON mat.id = ft.materiaal_id
    LEFT JOIN filament_kleuren k ON k.id = a.kleur_id
    ${waar.length ? 'WHERE ' + waar.join(' AND ') : ''}
    ORDER BY mu.tijdstip DESC, mu.id DESC LIMIT ?`).all(...par, limiet);
  const bron = bronZoeker(db);
  res.json(rijen.map(m => ({ ...m, weergave: m.type === 'filament' ? `${m.merk} ${m.materiaal} · ${m.kleur}` : m.naam, bron: bron(m) })));
}));
// 24-12: waar een voorraadbeweging vandaan komt, als { label, pad } (klikbaar)
function bronZoeker(db) {
  const q = {
    aankoop: db.prepare('SELECT id, nummer FROM aankopen WHERE id = ?'),
    verkoop_regel: db.prepare('SELECT v.id, v.nummer FROM verkoop_regels r JOIN verkopen v ON v.id = r.verkoop_id WHERE r.id = ?'),
    levering_regel: db.prepare('SELECT l.nummer, l.dossier_id FROM levering_regels r JOIN leveringen l ON l.id = r.levering_id WHERE r.id = ?'),
    printopdracht: db.prepare('SELECT o.naam, r.dossier_id, d.nummer dossier_nummer FROM printopdrachten o LEFT JOIN dossier_regels r ON r.id = o.dossier_regel_id LEFT JOIN dossiers d ON d.id = r.dossier_id WHERE o.id = ?'),
    printer: db.prepare('SELECT naam FROM printers WHERE id = ?'),
  };
  return m => {
    const z = q[m.bron_type];
    const x = z && m.bron_id != null ? z.get(m.bron_id) : null;
    if (!x) return null;
    switch (m.bron_type) {
      case 'aankoop': return { label: `Aankoop ${x.nummer}`, pad: `/inkoop/aankopen/${x.id}` };
      case 'verkoop_regel': return { label: `Verkoop ${x.nummer}`, pad: `/verkoop/${x.id}` };
      case 'levering_regel': return { label: `Levering ${x.nummer}`, pad: `/dossiers/${x.dossier_id}?tab=leveringen` };
      case 'printopdracht': return { label: x.dossier_nummer ? `Print ${x.dossier_nummer}` : `Print "${x.naam}"`, pad: x.dossier_id ? `/dossiers/${x.dossier_id}?tab=productie` : '/productie/opdrachten' };
      case 'printer': return { label: `Printer ${x.naam}`, pad: '/productie' };
      default: return null;
    }
  };
}

// ── Te bestellen ─────────────────────────────────────────────────────────
r.get('/te-bestellen', metFouten((req, res) => res.json(teBestellen(getDb()))));

// ── Voorraadtelling ──────────────────────────────────────────────────────
// 24-12: hoeveel er van elk artikel gekocht werd (alle bestelde, niet-geannuleerde
// aankopen, ook historische "zonder voorraad") → bij de telling: verbruik = gekocht − geteld
r.get('/telling/gekocht', metFouten((req, res) => {
  const rijen = getDb().prepare(`SELECT r.artikel_id, ROUND(SUM(r.aantal * COALESCE(r.per_verpakking, 1)), 4) AS gekocht, COUNT(DISTINCT a.id) AS aankopen,
      MIN(a.datum) AS eerste, MAX(a.datum) AS laatste,
      (SELECT l.naam FROM aankopen a2 JOIN aankoop_regels r2 ON r2.aankoop_id = a2.id LEFT JOIN leveranciers l ON l.id = a2.leverancier_id
        WHERE r2.artikel_id = r.artikel_id AND a2.besteld_op IS NOT NULL AND a2.geannuleerd_op IS NULL ORDER BY a2.datum DESC, a2.id DESC LIMIT 1) AS leverancier
    FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id
    WHERE r.artikel_id IS NOT NULL AND a.besteld_op IS NOT NULL AND a.geannuleerd_op IS NULL
    GROUP BY r.artikel_id`).all();
  res.json(Object.fromEntries(rijen.map(({ artikel_id, ...x }) => [artikel_id, x])));
}));

// 24-12: startoverzicht — voorraad per post + controlelijst
r.get('/startoverzicht', metFouten((req, res) => res.json(startoverzicht(getDb(), { datum: req.query.datum, open_pct: req.query.open_pct ?? 50 }))));
// 31-12: kostregels in een voorraadpost omzetten naar artikels in voorraad (alles of niets)
r.post('/startoverzicht/artikelen-maken', metFouten((req, res) => {
  const db = getDb();
  res.json({ verslag: db.transaction(() => artikelenUitKostregels(db, req.body?.regel_ids))() });
}));
// 23-11: tellingslijst als Excel (afdrukken of invullen) en terug inlezen
r.get('/telling.xlsx', async (req, res) => {
  try {
    const datum = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
    const { buffer } = await tellingExcel(getDb(), { datum });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="voorraadtelling-${datum}.xlsx"`);
    res.send(buffer);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
const uploadTelling = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
r.post('/telling/inlezen', (req, res) => uploadTelling.single('bestand')(req, res, async fout => {
  try {
    if (fout) throw new DomeinFout(fout.code === 'LIMIT_FILE_SIZE' ? 'Bestand is groter dan 10 MB' : fout.message);
    if (!req.file) throw new DomeinFout('Kies de ingevulde tellingslijst (.xlsx).');
    res.json(await leesTellingExcel(getDb(), req.file.buffer));
  } catch (e) { res.status(e instanceof DomeinFout ? 400 : 500).json({ error: e.message }); }
}));
// POST { regels: [{ artikel_id, geteld }], notitie? } — alles of niets.
r.post('/telling', metFouten((req, res) => {
  const db = getDb();
  const regels = req.body?.regels;
  if (!Array.isArray(regels) || !regels.length) throw new DomeinFout('Geen getelde aantallen ontvangen');
  const notitie = String(req.body?.notitie || '').trim() || 'Voorraadtelling';
  const gezien = new Set();
  let open = 0;
  const uit = db.transaction(() => {
    const aangepast = [];
    for (const r0 of regels) {
      const artikelId = Number(r0?.artikel_id);
      if (!Number.isInteger(artikelId)) throw new DomeinFout('Ongeldig artikel in de telling');
      if (gezien.has(artikelId)) throw new DomeinFout('Een artikel staat twee keer in de telling');
      gezien.add(artikelId);
      if (!(r0.geteld === '' || r0.geteld == null)) {
        const c = corrigeer(db, artikelId, r0.geteld, notitie);
        if (c.verschil) {
          logGebeurtenis(db, 'artikel', artikelId, 'voorraad', `Voorraadtelling: ${fmt(c.oud)} → ${fmt(c.nieuw)}`);
          aangepast.push({ artikel_id: artikelId, ...c });
        }
      }
      // 23-12: rollen open, na het inboeken van de telling (nieuwe voorraad telt)
      if (r0.rollen_open !== undefined && zetRollenOpen(db, artikelId, r0.rollen_open).gewijzigd) open += 1;
    }
    markeerTelling(db);   // 31-12: voor de jaarafsluiting (ook als niets afweek)
    return aangepast;
  })();
  res.json({ aangepast: uit, open });
}));

// ── Voorraadlijst 31/12 voor de boekhouder (23-12) ──────────────────────
const lijstInvoer = q => ({ datum: q.datum, open_pct: q.open_pct ?? 50,
  // 24-12: niet meegegeven = standaard (inventaris niet mee); leeg = alles mee
  uitgesloten: q.uitgesloten === undefined || q.uitgesloten === null ? null : Array.isArray(q.uitgesloten) ? q.uitgesloten : String(q.uitgesloten).split(',').filter(Boolean),
  open: typeof q.open === 'object' && q.open ? q.open : {} });
r.get('/voorraadlijst', metFouten((req, res) => res.json(berekenVoorraadlijst(getDb(), lijstInvoer(req.query)))));
r.get('/voorraadlijsten', metFouten((req, res) => res.json(lijstVastgelegd(getDb()))));
r.post('/voorraadlijst', metFouten((req, res) => { const db = getDb(); res.status(201).json(db.transaction(() => vastleggen(db, lijstInvoer(req.body || {})))()); }));
r.delete('/voorraadlijsten/:jaar', metFouten((req, res) => { wisVastgelegd(getDb(), req.params.jaar); res.json({ ok: true }); }));
const stuurXlsx = (res, buf, naam) => { res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.set('Content-Disposition', `attachment; filename="${naam}"`); res.send(buf); };
// vastgelegde lijst van een jaar, in het formaat van de boekhouder
r.get('/voorraadlijsten/:jaar/excel', metFouten(async (req, res) => {
  const db = getDb();
  const l = leesVastgelegd(db, req.params.jaar);
  if (!l) throw new DomeinFout(`Nog geen voorraadlijst vastgelegd voor ${req.params.jaar}.`);
  stuurXlsx(res, await voorraadlijstExcel(db, l), `Voorraadlijst_${l.datum.split('-').reverse().join('.')}_incl_BTW.xlsx`);
}));
// nog niet vastgelegd: de lijst zoals ze nu op het scherm staat
r.post('/voorraadlijst/excel', metFouten(async (req, res) => {
  const db = getDb();
  const l = berekenVoorraadlijst(db, lijstInvoer(req.body || {}));
  stuurXlsx(res, await voorraadlijstExcel(db, l), `Voorraadlijst_${l.datum.split('-').reverse().join('.')}_incl_BTW.xlsx`);
}));

// ── Categorieën (vrije boom) ─────────────────────────────────────────────
r.get('/categorieen', metFouten((req, res) => {
  const db = getDb();
  const paden = categoriePaden(db);
  const rijen = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM artikelen a WHERE a.categorie_id = c.id) AS artikelen,
      (SELECT COUNT(*) FROM categorieen k WHERE k.ouder_id = c.id) AS kinderen FROM categorieen c`).all();
  res.json(rijen.map(c => ({ ...c, pad: paden.get(c.id) })).sort((a, b) => a.pad.localeCompare(b.pad, 'nl', { sensitivity: 'base' })));
}));

function leesCategorie(db, body, id = null) {
  const naam = String(body?.naam || '').trim();
  if (!naam) throw new DomeinFout('Naam is verplicht');
  if (naam.includes('/')) throw new DomeinFout('Een categorienaam mag geen "/" bevatten');
  let ouder = body?.ouder_id === '' || body?.ouder_id == null ? null : Number(body.ouder_id);
  if (ouder !== null && !Number.isInteger(ouder)) throw new DomeinFout('Ongeldige bovenliggende categorie');
  // geen lus: de nieuwe ouder mag niet de categorie zelf of een van haar kinderen zijn
  for (let o = ouder, stap = 0; o !== null && id !== null; stap++) {
    if (o === id || stap > 50) throw new DomeinFout('Een categorie kan niet onder zichzelf of een eigen subcategorie staan');
    o = db.prepare('SELECT ouder_id FROM categorieen WHERE id = ?').get(o)?.ouder_id ?? null;
  }
  return { naam, ouder };
}

r.post('/categorieen', metFouten((req, res) => {
  const db = getDb();
  const c = leesCategorie(db, req.body);
  const id = db.prepare('INSERT INTO categorieen (naam, ouder_id) VALUES (?, ?)').run(c.naam, c.ouder).lastInsertRowid;
  res.status(201).json({ id, naam: c.naam, pad: categoriePaden(db).get(Number(id)) });
}));

r.put('/categorieen/:id', metFouten((req, res) => {
  const db = getDb();
  const id = idVan(req);
  const c = leesCategorie(db, req.body, id);
  const n = db.prepare('UPDATE categorieen SET naam = ?, ouder_id = ? WHERE id = ?').run(c.naam, c.ouder, id).changes;
  if (!n) return res.status(404).json({ error: 'Categorie niet gevonden' });
  res.json({ ok: true });
}));

r.delete('/categorieen/:id', metFouten((req, res) => {
  const db = getDb();
  const id = idVan(req);
  const c = db.prepare(`SELECT (SELECT COUNT(*) FROM artikelen WHERE categorie_id = ?) a, (SELECT COUNT(*) FROM categorieen WHERE ouder_id = ?) k`).get(id, id);
  if (c.k) throw new DomeinFout('Deze categorie heeft nog subcategorieën. Verplaats of verwijder die eerst.');
  if (c.a) throw new DomeinFout(`${c.a} artikel(en) gebruiken deze categorie. Kies eerst een andere categorie voor die artikelen.`);
  const n = db.prepare('DELETE FROM categorieen WHERE id = ?').run(id).changes;
  if (!n) return res.status(404).json({ error: 'Categorie niet gevonden' });
  res.json({ ok: true });
}));

export default r;
