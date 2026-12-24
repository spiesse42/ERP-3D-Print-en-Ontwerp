// ═══════════════════════════════════════════════════════════════════════
// AANKOOPCATEGORIEËN (24-12)
// ═══════════════════════════════════════════════════════════════════════
// Elke aankoopregel krijgt één categorie. Een categorie telt als:
// - voorraad (grondstoffen: filament, onderdelen, verpakking)
// - kost (verzending, software, gereedschap, …)
// - investering (printers: apart in Financiën, niet in de maandwinst)
// - prive (niet zakelijk: telt nergens mee)
// Raden, in volgorde:
//  1. zelf gekozen bij dezelfde omschrijving (het ERP onthoudt elke keuze)
//  2. filament (artikel of plaatshouder) → Filament; ander artikel → wat dat
//     artikel vroeger kreeg, anders Onderdelen
//  3. trefwoorden van de categorieën (het langste trefwoord wint)
//  4. de leverancier: als die bijna altijd dezelfde categorie heeft
//  5. anders: niet ingedeeld (zichtbaar in Inkoop → Indelen)
import { DomeinFout } from './hulp.js';
import { weergaveNaam } from './artikelen.js';

export const TELT_ALS = { voorraad: 'Voorraad', kost: 'Kost', investering: 'Investering', prive: 'Privé' };

export const STANDAARD_CATEGORIEEN = [
  { sleutel: 'filament', naam: 'Filament', telt_als: 'voorraad', trefwoorden: 'filament, pla, petg, abs, asa, tpu, pla+, 1.75mm, 1.75 mm, spool' },
  { sleutel: 'onderdelen', naam: 'Onderdelen voor producten', telt_als: 'voorraad', trefwoorden: 'sleutelring, magneet, magneten, oogschroef, kettinkje, theelicht, batterijlamp, puck verlichting, led strip' },
  { sleutel: 'verpakking', naam: 'Verpakking', telt_als: 'voorraad', trefwoorden: 'verpakking, verpakkingstape, rajapost, doos, dozen, bubbelfolie, bubbel, luchtkussen, opvulchips, draagtas, envelop, zakjes, kraft, fostplus' },
  { sleutel: 'printeronderdelen', naam: 'Printeronderdelen & onderhoud', telt_als: 'kost', trefwoorden: 'pei, nozzle, hotend, extruder, bouwplaat, build plate, polyimide, kapton, ptfe, lampes led, smeermiddel, vervangonderdeel' },
  { sleutel: 'gereedschap', naam: 'Gereedschap & werkmateriaal', telt_als: 'kost', trefwoorden: 'pincet, schuifmaat, messenset, mes, soldeer, soldeerbout, brandpen, schuurspons, schuur, soft pad, plamuur, polyfilla, spatel, lijm, glue, secondelijm, tang, schroevendraaier, hakenset, vijl' },
  { sleutel: 'bureau', naam: 'Bureau & IT', telt_als: 'kost', trefwoorden: 'muis, muismat, usb, hub, sticky notes, stickynotes, stekkerdoos, verlengsnoer, powerbank, thermische, termische rollen, papier, kabel, druklamp' },
  { sleutel: 'inrichting', naam: 'Inrichting werkplaats', telt_als: 'kost', trefwoorden: 'opbergbox, opberg, opbergrek, werkbank, kast, ladeblok, bureaustoel, rek' },
  { sleutel: 'verzending', naam: 'Verzending', telt_als: 'kost', trefwoorden: 'verzending, verzendkosten, verzend, shipping, freight, porto, bezorg, sendcloud, bpost, mondial relay, postnl, dhl, dpd, gls, verzendlabel, transportk, standard, recharge' },
  { sleutel: 'software', naam: 'Software & abonnementen', telt_als: 'kost', trefwoorden: 'licentie, licentiecode, microsoft office, abonnement, subscription, claude, meshy, makerlab, credits, premium, software, extra usage' },
  { sleutel: 'website', naam: 'Website & domein', telt_als: 'kost', trefwoorden: 'netlify, domein, domain, hosting, google workspace, google one' },
  { sleutel: 'modellen', naam: '3D-modellen & licenties', telt_als: 'kost', trefwoorden: 'patreon, membership, lidmaatschap, stl, 3d model, myminifactory, printables, layer & leaf, cults' },
  { sleutel: 'verkoopkosten', naam: 'Verkoopkosten', telt_als: 'kost', trefwoorden: 'commission, commissie, bancontact payments, ideal payments, transactiekost, mollie' },
  { sleutel: 'administratie', naam: 'Administratie', telt_als: 'kost', trefwoorden: 'boekhoud, opstellen resultaat, partena, sociale bijdrage, kbo, inschrijving, ondernemingsloket' },
  { sleutel: 'aangekocht', naam: 'Aangekochte producten', telt_als: 'voorraad', trefwoorden: '' },
  { sleutel: 'investering', naam: 'Investeringen', telt_als: 'investering', trefwoorden: '3d printer, 3d-printer, snapmaker, printer combo, a1 combo, p1s combo, bambu lab a1, bambu lab p1, bambu lab x1, bambu lab h2, laser, droogbox, filament dryer, laptop, computer' },
  { sleutel: 'prive', naam: 'Privé / niet zakelijk', telt_als: 'prive', trefwoorden: '' },
];

export const normOms = t => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9+&]+/g, ' ').trim().slice(0, 120);
// trefwoorden van minstens 2 tekens en niet enkel cijfers (een los "1" zou overal passen)
const woorden = t => String(t || '').split(',').map(x => normOms(x)).filter(x => x.length >= 2 && !/^[\d ]+$/.test(x));
// trefwoord als heel woord (of woordgroep) in de omschrijving
// of (vanaf 4 letters) als einde van een samengesteld woord: alleslijm → lijm, secondelijm → lijm
const bevat = (tekst, w) => (` ${tekst} `).includes(` ${w} `) || (w.length >= 6 && tekst.includes(w))
  || (w.length >= 4 && !w.includes(' ') && tekst.split(' ').some(x => x.length > w.length && x.endsWith(w)));

const GELEERD = 'aankoop_categorie_geleerd';   // instelling: { genormaliseerde omschrijving: categorie_id }
function geleerd(db) {
  try { return JSON.parse(db.prepare('SELECT waarde FROM instellingen WHERE sleutel = ?').get(GELEERD)?.waarde || '{}'); } catch { return {}; }
}
export function onthoud(db, omschrijving, categorieId) {
  const k = normOms(omschrijving);
  if (!k) return;
  const l = geleerd(db);
  if (categorieId == null) delete l[k]; else l[k] = Number(categorieId);
  db.prepare(`INSERT INTO instellingen (sleutel, waarde, label) VALUES (?, ?, 'Aankoopcategorie per omschrijving (geleerd)')
    ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde`).run(GELEERD, JSON.stringify(l));
}

export function leesCategorieen(db, { alle = false } = {}) {
  return db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM aankoop_regels r WHERE r.categorie_id = c.id) AS regels,
      (SELECT ROUND(COALESCE(SUM(r.aantal * COALESCE(r.prijs_per_eenheid, 0)), 0), 2) FROM aankoop_regels r WHERE r.categorie_id = c.id) AS bedrag
    FROM aankoop_categorieen c ${alle ? '' : 'WHERE c.gearchiveerd = 0'} ORDER BY c.volgorde, c.id`).all();
}
const sleutelId = (db, s) => db.prepare('SELECT id FROM aankoop_categorieen WHERE sleutel = ?').get(s)?.id ?? null;

// Hulp om veel regels na elkaar te raden (één keer de gegevens lezen).
export function rader(db) {
  const cats = db.prepare('SELECT id, sleutel, naam, telt_als, trefwoorden FROM aankoop_categorieen WHERE gearchiveerd = 0').all()
    .map(c => ({ ...c, w: woorden(c.trefwoorden) }));
  const actief = new Set(cats.map(c => c.id));
  const kennis = geleerd(db);
  const filament = sleutelId(db, 'filament'), onderdelen = sleutelId(db, 'onderdelen');
  const artikelType = db.prepare('SELECT type, naam FROM artikelen WHERE id = ?');
  const artikelCat = db.prepare(`SELECT categorie_id, COUNT(*) n FROM aankoop_regels WHERE artikel_id = ? AND categorie_id IS NOT NULL GROUP BY categorie_id ORDER BY n DESC LIMIT 1`);
  const levNaam = db.prepare('SELECT naam FROM leveranciers WHERE id = ?');
  const levCats = db.prepare(`SELECT r.categorie_id, COUNT(*) n FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id
    WHERE a.leverancier_id = ? AND r.categorie_id IS NOT NULL GROUP BY r.categorie_id ORDER BY n DESC`);
  return ({ omschrijving, artikel_id = null, plaatshouder_materiaal_id = null, leverancier_id = null, leverancier_naam = null }) => {
    // 24-12: een artikelregel heeft vaak geen eigen omschrijving → de naam van het artikel
    const k = normOms(omschrijving || (artikel_id ? artikelType.get(artikel_id)?.naam : ''));
    if (k && kennis[k] && actief.has(kennis[k])) return { id: kennis[k], via: 'geleerd' };
    if (plaatshouder_materiaal_id && filament) return { id: filament, via: 'filament' };
    if (artikel_id) {
      if (artikelType.get(artikel_id)?.type === 'filament' && filament) return { id: filament, via: 'filament' };
      const v = artikelCat.get(artikel_id);
      if (v && actief.has(v.categorie_id)) return { id: v.categorie_id, via: 'artikel' };
    }
    const zoek = t => { let best = null; for (const c of cats) for (const w of c.w) if (bevat(t, w) && (!best || w.length > best.len)) best = { id: c.id, len: w.length }; return best; };
    const best = zoek(k);
    if (best) return { id: best.id, via: 'trefwoord' };
    if (artikel_id && onderdelen) return { id: onderdelen, via: 'artikel' };
    if (leverancier_id || leverancier_naam) {
      // trefwoorden in de naam van de leverancier (bpost, Netlify, Meshy, Patreon, Mollie, …); ook een nieuwe leverancier (naam van de factuur)
      const ln = (leverancier_id && levNaam.get(leverancier_id)?.naam) || leverancier_naam;
      const viaNaam = ln && zoek(normOms(ln));
      if (viaNaam) return { id: viaNaam.id, via: 'leveranciernaam' };   // sterker dan het voorstel van Gemini
      const l = leverancier_id ? levCats.all(leverancier_id) : [];
      const tot = l.reduce((t, x) => t + x.n, 0);
      if (l[0] && tot >= 2 && l[0].n / tot >= 0.8 && actief.has(l[0].categorie_id)) return { id: l[0].categorie_id, via: 'leverancier' };
    }
    return { id: null, via: null };
  };
}
export const raadCategorie = (db, regel) => rader(db)(regel);

// kost_soort (oud, voor Financiën en de wachtrij) afgeleid uit de categorie
export function kostSoortVoor(db, categorieId, fallback = null) {
  if (!categorieId) return fallback;
  const c = db.prepare('SELECT sleutel, telt_als FROM aankoop_categorieen WHERE id = ?').get(categorieId);
  if (!c) return fallback;
  if (c.telt_als === 'investering') return 'investering';
  if (c.sleutel === 'verzending') return 'verzending';
  if (['software', 'website', 'modellen'].includes(c.sleutel)) return 'licentie';
  return 'overige';
}

// Regels van één aankoop (of alle) zonder zelf gekozen categorie opnieuw raden.
export function deelAankoopIn(db, aankoopId) {
  const raad = rader(db);
  const rijen = db.prepare(`SELECT r.id, r.omschrijving, r.artikel_id, r.plaatshouder_materiaal_id, r.categorie_id, r.categorie_zelf, r.kost_soort, a.leverancier_id
    FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id WHERE ${aankoopId == null ? '1' : 'r.aankoop_id = ?'}`).all(...(aankoopId == null ? [] : [aankoopId]));
  const upd = db.prepare('UPDATE aankoop_regels SET categorie_id = ?, kost_soort = ? WHERE id = ?');
  for (const r of rijen) {
    const cat = r.categorie_zelf && r.categorie_id ? r.categorie_id : (raad(r).id ?? r.categorie_id ?? null);
    const kost = r.artikel_id || r.plaatshouder_materiaal_id ? null : kostSoortVoor(db, cat, r.kost_soort);
    if (cat !== r.categorie_id || kost !== r.kost_soort) upd.run(cat, kost, r.id);
  }
}
export const deelAllesIn = db => deelAankoopIn(db, null);

// Zelf gekozen (nazicht, aankoop, inlezen): bewaren + onthouden voor later.
export function zetCategorie(db, regelIds, categorieId) {
  const cat = categorieId == null || categorieId === '' ? null : Number(categorieId);
  if (cat != null && !db.prepare('SELECT 1 FROM aankoop_categorieen WHERE id = ?').get(cat)) throw new DomeinFout('Onbekende categorie');
  const lijst = (Array.isArray(regelIds) ? regelIds : [regelIds]).map(Number).filter(Number.isInteger);
  if (!lijst.length) throw new DomeinFout('Kies minstens één regel');
  const lees = db.prepare('SELECT id, omschrijving, artikel_id, plaatshouder_materiaal_id, kost_soort FROM aankoop_regels WHERE id = ?');
  const upd = db.prepare('UPDATE aankoop_regels SET categorie_id = ?, categorie_zelf = ?, kost_soort = ? WHERE id = ?');
  let n = 0;
  for (const id of lijst) {
    const r = lees.get(id);
    if (!r) continue;
    upd.run(cat, cat == null ? 0 : 1, r.artikel_id || r.plaatshouder_materiaal_id ? null : kostSoortVoor(db, cat, r.kost_soort), id);
    onthoud(db, r.omschrijving, cat);
    n += 1;
  }
  return { aangepast: n };
}

// ── beheer ──────────────────────────────────────────────────────────────
function leesInvoer(body, oud = {}) {
  const naam = String(body?.naam ?? oud.naam ?? '').trim();
  if (!naam) throw new DomeinFout('Geef de categorie een naam');
  if (naam.length > 60) throw new DomeinFout('Naam is te lang (max. 60 tekens)');
  const telt = body?.telt_als ?? oud.telt_als ?? 'kost';
  if (!TELT_ALS[telt]) throw new DomeinFout('Telt als: voorraad, kost, investering of privé');
  const tref = body?.trefwoorden !== undefined ? String(body.trefwoorden || '').split(',').map(x => x.trim()).filter(Boolean).join(', ') : oud.trefwoorden ?? '';
  return { naam, telt_als: telt, trefwoorden: tref };
}
export function maakCategorie(db, body) {
  const c = leesInvoer(body);
  if (db.prepare('SELECT 1 FROM aankoop_categorieen WHERE naam = ? COLLATE NOCASE').get(c.naam)) throw new DomeinFout(`Categorie "${c.naam}" bestaat al`);
  const volg = (db.prepare('SELECT MAX(volgorde) m FROM aankoop_categorieen').get().m ?? 0) + 10;
  const id = Number(db.prepare('INSERT INTO aankoop_categorieen (naam, telt_als, trefwoorden, volgorde) VALUES (?,?,?,?)').run(c.naam, c.telt_als, c.trefwoorden, volg).lastInsertRowid);
  return db.prepare('SELECT * FROM aankoop_categorieen WHERE id = ?').get(id);
}
// Bestaat er al een (ook gearchiveerde) categorie met die naam: die; anders nieuw.
export function zoekOfMaakCategorie(db, naam, { telt_als = 'kost', trefwoord = null } = {}) {
  const n = String(naam || '').trim();
  if (!n) return null;
  const b = db.prepare('SELECT * FROM aankoop_categorieen WHERE naam = ? COLLATE NOCASE').get(n);
  if (b) { if (b.gearchiveerd) db.prepare('UPDATE aankoop_categorieen SET gearchiveerd = 0 WHERE id = ?').run(b.id); return b; }
  return maakCategorie(db, { naam: n, telt_als, trefwoorden: trefwoord || '' });
}
export function wijzigCategorie(db, id, body) {
  const oud = db.prepare('SELECT * FROM aankoop_categorieen WHERE id = ?').get(Number(id));
  if (!oud) throw new DomeinFout('Categorie niet gevonden');
  const c = leesInvoer(body, oud);
  if (db.prepare('SELECT 1 FROM aankoop_categorieen WHERE naam = ? COLLATE NOCASE AND id <> ?').get(c.naam, oud.id)) throw new DomeinFout(`Categorie "${c.naam}" bestaat al`);
  const arch = body?.gearchiveerd === undefined ? oud.gearchiveerd : (body.gearchiveerd ? 1 : 0);
  db.prepare('UPDATE aankoop_categorieen SET naam = ?, telt_als = ?, trefwoorden = ?, gearchiveerd = ? WHERE id = ?').run(c.naam, c.telt_als, c.trefwoorden, arch, oud.id);
  // telt-als gewijzigd → kost_soort van die regels mee
  if (c.telt_als !== oud.telt_als) for (const r of db.prepare('SELECT id, artikel_id, plaatshouder_materiaal_id, kost_soort FROM aankoop_regels WHERE categorie_id = ?').all(oud.id))
    if (!r.artikel_id && !r.plaatshouder_materiaal_id) db.prepare('UPDATE aankoop_regels SET kost_soort = ? WHERE id = ?').run(kostSoortVoor(db, oud.id, r.kost_soort), r.id);
  return db.prepare('SELECT * FROM aankoop_categorieen WHERE id = ?').get(oud.id);
}
// Samenvoegen: alle regels van `vanId` naar `naarId`; `vanId` verdwijnt.
export function voegCategorieSamen(db, vanId, naarId) {
  const van = Number(vanId), naar = Number(naarId);
  if (van === naar) throw new DomeinFout('Kies een andere categorie');
  const a = db.prepare('SELECT * FROM aankoop_categorieen WHERE id = ?').get(van), b = db.prepare('SELECT * FROM aankoop_categorieen WHERE id = ?').get(naar);
  if (!a || !b) throw new DomeinFout('Categorie niet gevonden');
  db.prepare('UPDATE aankoop_regels SET categorie_id = ? WHERE categorie_id = ?').run(naar, van);
  const l = geleerd(db); let v = false;
  for (const k of Object.keys(l)) if (l[k] === van) { l[k] = naar; v = true; }
  if (v) db.prepare('UPDATE instellingen SET waarde = ? WHERE sleutel = ?').run(JSON.stringify(l), GELEERD);
  const tref = [...new Set([...woorden(b.trefwoorden), ...woorden(a.trefwoorden)])].join(', ');
  db.prepare('UPDATE aankoop_categorieen SET trefwoorden = ? WHERE id = ?').run(tref, naar);
  db.prepare('DELETE FROM aankoop_categorieen WHERE id = ?').run(van);
  deelAllesIn(db);
  return { ok: true };
}

// Alle aankoopregels voor het nazicht (Inkoop → Indelen).
export function leesRegelsVoorNazicht(db, { jaar = null } = {}) {
  return db.prepare(`SELECT r.id, r.aankoop_id, a.nummer, a.datum, a.extern_factuurnummer, l.naam AS leverancier, a.leverancier_id,
      r.omschrijving, r.aantal, r.prijs_per_eenheid, ROUND(r.aantal * COALESCE(r.prijs_per_eenheid, 0), 2) AS bedrag,
      r.artikel_id, r.plaatshouder_materiaal_id, r.categorie_id, r.categorie_zelf,
      ar.type AS artikel_type, ar.naam AS artikel_naam, ar.rol_g, m.naam AS merk, mat.naam AS materiaal, k.naam AS kleur, pm.naam AS ph_materiaal, pk.naam AS ph_kleur
    FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id LEFT JOIN leveranciers l ON l.id = a.leverancier_id
    LEFT JOIN artikelen ar ON ar.id = r.artikel_id LEFT JOIN filament_types ft ON ft.id = ar.filament_type_id
    LEFT JOIN filament_merken m ON m.id = ft.merk_id LEFT JOIN filament_materialen mat ON mat.id = ft.materiaal_id
    LEFT JOIN filament_kleuren k ON k.id = ar.kleur_id
    LEFT JOIN filament_materialen pm ON pm.id = r.plaatshouder_materiaal_id LEFT JOIN filament_kleuren pk ON pk.id = r.plaatshouder_kleur_id
    WHERE a.geannuleerd_op IS NULL ${jaar ? 'AND substr(a.datum, 1, 4) = ?' : ''}
    ORDER BY a.datum DESC, a.id DESC, r.volgorde`).all(...(jaar ? [String(jaar)] : []))
    .map(({ artikel_type, artikel_naam, rol_g, merk, materiaal, kleur, ph_materiaal, ph_kleur, ...r }) => ({ ...r,
      weergave: r.artikel_id ? weergaveNaam({ type: artikel_type, naam: artikel_naam, merk, materiaal, kleur, rol_g })
        : r.plaatshouder_materiaal_id ? `${ph_materiaal}${ph_kleur ? ` · ${ph_kleur}` : ''}` : r.omschrijving }));
}

// ── bij het inlezen van een factuur ─────────────────────────────────────
// Per voorgestelde regel: categorie (geraden) en, als niets past en Gemini
// een naam voorstelt die nog niet bestaat, `nieuwe_categorie` (voorstel).
export function deelVoorstelIn(db, regels, { leverancierId = null, leverancierNaam = null, gemini = [] } = {}) {
  const raad = rader(db);
  const perNaam = new Map(db.prepare('SELECT id, naam, gearchiveerd FROM aankoop_categorieen').all().map(c => [c.naam.toLowerCase(), c]));
  const filament = sleutelId(db, 'filament');
  const nieuw = new Set();
  regels.forEach((r, i) => {
    const g = String((r._gcat !== undefined ? r._gcat : gemini[i]?.categorie) ?? '').trim();
    let v = r.soort === 'nieuw_filament' ? { id: filament, via: 'filament' }
      : raad({ omschrijving: r.omschrijving, artikel_id: r.artikel_id || null, leverancier_id: leverancierId, leverancier_naam: leverancierNaam });
    const bestaand = g ? perNaam.get(g.toLowerCase()) : null;
    if (bestaand && !bestaand.gearchiveerd && (!v.id || v.via === 'leverancier')) v = { id: bestaand.id, via: 'gemini' };
    r.categorie_id = v.id ?? null;
    r.categorie_via = v.via ?? null;
    r.nieuwe_categorie = !v.id && g && !bestaand ? g.slice(0, 60) : null;
    if (r.nieuwe_categorie) nieuw.add(r.nieuwe_categorie);
  });
  return [...nieuw];
}
// Invoer van een regel bij het bevestigen: gekozen categorie of een nieuwe.
export function categorieUitInvoer(db, r) {
  const nc = r?.nieuwe_categorie;
  if (nc && typeof nc === 'object' && String(nc.naam || '').trim()) {
    const c = zoekOfMaakCategorie(db, nc.naam, { telt_als: TELT_ALS[nc.telt_als] ? nc.telt_als : 'kost', trefwoord: nc.trefwoord || null });
    return { categorie_id: c.id, categorie_zelf: true };
  }
  const id = r?.categorie_id == null || r.categorie_id === '' ? null : Number(r.categorie_id);
  if (id != null && !db.prepare('SELECT 1 FROM aankoop_categorieen WHERE id = ?').get(id)) throw new DomeinFout('Onbekende categorie');
  return { categorie_id: id, categorie_zelf: id != null && !!r.categorie_zelf };
}
