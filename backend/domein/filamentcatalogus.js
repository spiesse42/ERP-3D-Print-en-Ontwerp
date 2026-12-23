// ═══════════════════════════════════════════════════════════════════════
// FILAMENTCATALOGUS (22-12) — één beheerplek voor merken, materialen
// (materiaal + soort, bv. PLA + Matte), kleuren ("Zwart (Black)") en
// dubbele filamentartikelen. Hernoemen, samenvoegen, ongebruikte wissen.
// ═══════════════════════════════════════════════════════════════════════
// Samenvoegen werkt door: merk/materiaal samenvoegen → prijsgroepen met
// dezelfde combinatie worden samengevoegd → artikelen met dezelfde
// prijsgroep + kleur worden samengevoegd (voorraad, aankopen, mutaties,
// dossiers, printopdrachten, printprofielen, historiek gaan mee).
import { DomeinFout } from './hulp.js';
import { logGebeurtenis } from './historiek.js';
import { rolTekst } from './artikelen.js';

const tekst = v => String(v ?? '').trim();
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ── namen samenstellen ──────────────────────────────────────────────────
export const materiaalNaam = (basis, soort) => [tekst(basis), tekst(soort)].filter(Boolean).join(' ');
export function kleurNaam(basis, officieel) {
  const b = tekst(basis), o = tekst(officieel);
  return o && o.toLowerCase() !== b.toLowerCase() ? `${b} (${o})` : b;
}

// ── voorstellen (voor wat nog niet nagekeken is) ────────────────────────
export const MERKEN = ['Anycubic', 'Azurefilm', 'Bambu Lab', 'CaiLab', 'eSUN', 'Polymaker', 'Spectrum', 'Sunlu', '123-3D'];
const MATERIALEN = ['PLA+', 'PLA', 'PETG', 'PCTG', 'ASA', 'ABS', 'TPU', 'PC', 'PA', 'PVA', 'HIPS'];
export function voorstelMateriaal(naam) {
  const n = tekst(naam);
  for (const m of MATERIALEN) {
    const re = new RegExp(`(^|[\\s-])${m.replace('+', '\\+')}(?=$|[\\s-])`, 'i');
    const hit = n.match(re);
    if (!hit) continue;
    const soort = (n.slice(0, hit.index) + ' ' + n.slice(hit.index + hit[0].length)).replace(/[-\s]+/g, ' ').trim();
    return { basis: m, soort: soort || null };
  }
  return null;
}
// Nederlandse kleuren (basis) en Engelse vertalingen (langste eerst)
const NL = ['zwart', 'wit', 'grijs', 'lichtgrijs', 'donkergrijs', 'zilver', 'goud', 'brons', 'koper', 'bruin', 'beige', 'geel', 'oranje', 'rood', 'roze',
  'paars', 'lila', 'lavendel', 'blauw', 'lichtblauw', 'donkerblauw', 'cyaan', 'groen', 'lichtgroen', 'donkergroen', 'limoen', 'olijfgroen', 'mint',
  'transparant', 'naturel', 'perzik', 'ivoor', 'crème', 'turquoise', 'magenta'];
const EN = [['light blue', 'Lichtblauw'], ['sky blue', 'Lichtblauw'], ['ice blue', 'Lichtblauw'], ['baby blue', 'Lichtblauw'], ['dark blue', 'Donkerblauw'], ['navy', 'Donkerblauw'],
  ['light grey', 'Lichtgrijs'], ['light gray', 'Lichtgrijs'], ['dark grey', 'Donkergrijs'], ['dark gray', 'Donkergrijs'], ['dark green', 'Donkergroen'], ['light green', 'Lichtgroen'],
  ['black', 'Zwart'], ['white', 'Wit'], ['grey', 'Grijs'], ['gray', 'Grijs'], ['silver', 'Zilver'], ['gold', 'Goud'], ['bronze', 'Brons'], ['copper', 'Koper'],
  ['brown', 'Bruin'], ['beige', 'Beige'], ['desert', 'Beige'], ['yellow', 'Geel'], ['orange', 'Oranje'], ['red', 'Rood'], ['pink', 'Roze'], ['purple', 'Paars'],
  ['lavender', 'Lavendel'], ['violet', 'Paars'], ['blue', 'Blauw'], ['cyan', 'Cyaan'], ['green', 'Groen'], ['sage', 'Groen'], ['lime', 'Limoen'], ['olive', 'Olijfgroen'],
  ['mint', 'Mint'], ['transparent', 'Transparant'], ['clear', 'Transparant'], ['natural', 'Naturel'], ['peach', 'Perzik'], ['ivory', 'Ivoor'], ['cream', 'Crème'], ['turquoise', 'Turquoise'], ['magenta', 'Magenta']];
// standaard kleurcode per basiskleur (voor kleuren die nog grijs #888888 zijn)
const HEX = { zwart: '#1a1a1a', wit: '#f5f5f0', grijs: '#808080', lichtgrijs: '#c0c0c0', donkergrijs: '#4a4a4a', zilver: '#bcc6cc', goud: '#d4af37', brons: '#cd7f32',
  koper: '#b87333', bruin: '#6d4c41', beige: '#e8d9b5', geel: '#fdd835', oranje: '#f57c00', rood: '#d32f2f', roze: '#f48fb1', paars: '#8e24aa', lila: '#c8a2c8',
  lavendel: '#b39ddb', blauw: '#1e88e5', lichtblauw: '#90caf9', donkerblauw: '#1a237e', cyaan: '#00bcd4', groen: '#43a047', lichtgroen: '#9ccc65', donkergroen: '#1b5e20',
  limoen: '#aeea00', olijfgroen: '#6b7c3a', mint: '#98ff98', transparant: '#e0e0e0', naturel: '#e8dcc0', perzik: '#ffcba4', ivoor: '#fffff0', 'crème': '#fff5d6', turquoise: '#40e0d0', magenta: '#d81b60' };
export const standaardHex = basis => HEX[tekst(basis).toLowerCase()] || null;
const NL_LANGST = [...NL].sort((a, b) => b.length - a.length);
const isNl = s => NL.includes(tekst(s).toLowerCase());
const nlIn = s => { const l = tekst(s).toLowerCase(); return NL_LANGST.find(w => l === w || l.endsWith(w) || l.split(/\s+/).includes(w)) || null; };
const enIn = s => { const l = ` ${tekst(s).toLowerCase()} `; return EN.find(([w]) => l.includes(` ${w} `))?.[1] || null; };
export function voorstelKleur(naam) {
  const n = tekst(naam);
  if (!n || !/[a-z]/i.test(n)) return null;
  const m = n.match(/^(.+?)\s*\((.+)\)$/);
  if (m) {
    const [a, b] = [m[1].trim(), m[2].trim()];
    if (nlIn(a) && !enIn(a)) return { basis: cap(a), officieel: b };
    const nb = nlIn(b);
    if (nb) return { basis: isNl(b) ? cap(b) : cap(nb), officieel: a };
    const e = enIn(a);
    return e ? { basis: e, officieel: a } : null;
  }
  if (isNl(n)) return { basis: cap(n), officieel: null };
  // "Matzwart": mat hoort bij de soort (PLA Matte), niet bij de kleur
  const mat = n.match(/^mat\s*(.+)$/i);
  if (mat && isNl(mat[1])) return { basis: cap(mat[1].trim()), officieel: null };
  const e = enIn(n);
  if (e) return { basis: e, officieel: n };
  const w = nlIn(n);
  return w ? { basis: cap(w), officieel: n } : null;
}

// ── overzicht ───────────────────────────────────────────────────────────
export function catalogus(db) {
  const vr = `(SELECT COALESCE(SUM(p.aantal_resterend), 0) FROM voorraad_partijen p WHERE p.artikel_id = a.id AND p.aantal_resterend > 0)`;
  const artikelen = db.prepare(`SELECT a.id, a.gearchiveerd, a.filament_type_id, a.kleur_id, a.rol_g, COALESCE(a.rol_g, t.rolgewicht_g) rolgewicht, t.merk_id, t.materiaal_id, m.naam merk, ma.naam materiaal, ma.basis mat_basis,
      k.naam kleur, k.hex, k.basis kleur_basis, ${vr} voorraad,
      (SELECT COUNT(*) FROM voorraad_partijen p WHERE p.artikel_id = a.id AND p.aantal_resterend > 0 AND p.prijs_per_eenheid IS NULL) zonder_prijs,
      (SELECT COUNT(*) FROM dossier_regel_materialen x WHERE x.artikel_id = a.id) + (SELECT COUNT(*) FROM printopdracht_materialen x WHERE x.artikel_id = a.id) gebruik
    FROM artikelen a JOIN filament_types t ON t.id = a.filament_type_id JOIN filament_merken m ON m.id = t.merk_id
    JOIN filament_materialen ma ON ma.id = t.materiaal_id JOIN filament_kleuren k ON k.id = a.kleur_id WHERE a.type = 'filament'
    ORDER BY m.naam COLLATE NOCASE, ma.naam COLLATE NOCASE, k.naam COLLATE NOCASE`).all()
    .map(a => ({ ...a, weergave: `${a.merk} ${a.materiaal} · ${a.kleur}${a.rol_g ? ` (${rolTekst(a.rol_g)})` : ''}` }));
  const tel = (veld, id) => artikelen.filter(a => a[veld] === id);
  const som = l => Math.round(l.reduce((s, a) => s + a.voorraad, 0) * 1000) / 1000;

  const merken = db.prepare('SELECT id, naam FROM filament_merken ORDER BY naam COLLATE NOCASE').all().map(x => {
    const l = tel('merk_id', x.id);
    const canon = MERKEN.find(c => c.toLowerCase() === x.naam.toLowerCase());
    return { ...x, prijsgroepen: db.prepare('SELECT COUNT(*) n FROM filament_types WHERE merk_id = ?').get(x.id).n, artikelen: l.length, voorraad: som(l),
      voorstel: canon && canon !== x.naam ? canon : null };
  });
  const materialen = db.prepare('SELECT id, naam, basis, soort FROM filament_materialen ORDER BY naam COLLATE NOCASE').all().map(x => {
    const l = tel('materiaal_id', x.id);
    const v = x.basis ? null : voorstelMateriaal(x.naam);
    return { ...x, nagekeken: !!x.basis, prijsgroepen: db.prepare('SELECT COUNT(*) n FROM filament_types WHERE materiaal_id = ?').get(x.id).n, artikelen: l.length, voorraad: som(l),
      voorstel: v ? { ...v, naam: materiaalNaam(v.basis, v.soort) } : null };
  });
  const kleuren = db.prepare('SELECT id, naam, hex, basis, officieel FROM filament_kleuren ORDER BY naam COLLATE NOCASE').all().map(x => {
    const l = tel('kleur_id', x.id);
    const v = x.basis ? null : voorstelKleur(x.naam);
    const zonder = !x.hex || x.hex.toLowerCase() === '#888888';
    return { ...x, nagekeken: !!x.basis, artikelen: l.length, voorraad: som(l), gebruik: l.reduce((s, a) => s + a.gebruik, 0),
      zonder_kleurcode: zonder, hex_voorstel: zonder ? standaardHex(x.basis || v?.basis) : null,
      voorstel: v ? { ...v, naam: kleurNaam(v.basis, v.officieel) } : null };
  });

  // mogelijk dubbele artikelen: zelfde merk, zelfde materiaal (PLA, PETG…) en zelfde basiskleur
  const sleutel = a => {
    const mb = a.mat_basis || voorstelMateriaal(a.materiaal)?.basis || a.materiaal;
    const kb = a.kleur_basis || voorstelKleur(a.kleur)?.basis || a.kleur;
    return `${a.merk_id}|${String(mb).toLowerCase()}|${String(kb).toLowerCase()}|${a.rol_g || ''}`;
  };
  const groepen = new Map();
  for (const a of artikelen) { const k = sleutel(a); groepen.set(k, [...(groepen.get(k) || []), a]); }
  // twee verschillende officiële namen (Cocoa Brown ↔ Latte Brown) = geen dubbel
  const off = a => (a.kleur_basis ? kleuren.find(k => k.id === a.kleur_id)?.officieel : voorstelKleur(a.kleur)?.officieel) || null;
  // enkel echte (Engelse) fabrieksnamen tellen; "Robijnrood" of "Textuur Grijs" kan dezelfde rol zijn
  const verdacht = (a, b) => { const x = off(a), y = off(b); return !(x && y && x.toLowerCase() !== y.toLowerCase() && !nlIn(x) && !nlIn(y)); };
  // 23-12: door David bevestigd als aparte kleuren/producten → niet meer melden
  const apart = new Set(geenDubbel(db));
  const paar = (a, b) => [a.id, b.id].sort((x, y) => x - y).join('-');
  const dubbels = [...groepen.values()].filter(g => g.some((a, i) => g.slice(i + 1).some(b => verdacht(a, b) && !apart.has(paar(a, b)))));
  const prijsgroepen = db.prepare(`SELECT t.id, t.merk_id, t.materiaal_id, m.naam merk, ma.naam materiaal FROM filament_types t JOIN filament_merken m ON m.id = t.merk_id
    JOIN filament_materialen ma ON ma.id = t.materiaal_id ORDER BY m.naam COLLATE NOCASE, ma.naam COLLATE NOCASE`).all()
    .map(t => { const l = artikelen.filter(a => a.filament_type_id === t.id); return { ...t, artikelen: l.length, voorraad: som(l) }; });

  return {
    merken, materialen, kleuren, prijsgroepen, artikelen, dubbels,
    nazicht: {
      merken_voorstel: merken.filter(m => m.voorstel).length,
      merken_ontbreken: MERKEN.filter(c => !merken.some(m => m.naam.toLowerCase() === c.toLowerCase())),
      materialen_open: materialen.filter(m => !m.nagekeken).length,
      kleuren_open: kleuren.filter(k => !k.nagekeken).length,
      kleuren_zonder_code: kleuren.filter(k => k.zonder_kleurcode && k.artikelen).length,
      ongebruikt: merken.filter(m => !m.prijsgroepen).length + materialen.filter(m => !m.prijsgroepen).length + kleuren.filter(k => !k.artikelen).length,
      dubbels: dubbels.length,
      zonder_prijs: artikelen.filter(a => a.zonder_prijs).map(a => ({ id: a.id, weergave: a.weergave, rollen: a.zonder_prijs })),
      verdachte_prijs: verdachtePrijzen(db, artikelen),
    },
  };
}

// ── aanmaken in de nieuwe structuur (23-12) ─────────────────────────────
// Geeft { id, naam, …, bestond } terug: bestaat de (samengestelde) naam al,
// dan die. Gebruikt door de keuzelijsten en door factuur inlezen.
export function maakMateriaal(db, { naam, basis, soort } = {}) {
  const getypt = tekst(naam);
  const v = tekst(basis) ? { basis: tekst(basis), soort: tekst(soort) || null } : voorstelMateriaal(getypt) || { basis: getypt, soort: null };
  if (!v.basis) throw new DomeinFout('Materiaal is verplicht (bv. PLA, PETG, ASA)');
  const n = materiaalNaam(v.basis, v.soort);
  const b = db.prepare('SELECT id, naam, basis, soort FROM filament_materialen WHERE naam = ? COLLATE NOCASE').get(n);
  if (b) return { ...b, bestond: true };
  const id = Number(db.prepare('INSERT INTO filament_materialen (naam, basis, soort) VALUES (?,?,?)').run(n, v.basis, v.soort).lastInsertRowid);
  return { id, naam: n, basis: v.basis, soort: v.soort, bestond: false };
}
export function maakKleur(db, { naam, basis, officieel, hex } = {}) {
  const getypt = tekst(naam);
  const v = tekst(basis) ? { basis: tekst(basis), officieel: tekst(officieel) || null } : voorstelKleur(getypt) || { basis: getypt, officieel: null };
  if (!v.basis) throw new DomeinFout('Kleurnaam is verplicht');
  let h = tekst(hex);
  if (h && !/^#[0-9a-f]{6}$/i.test(h)) throw new DomeinFout('Kleurcode moet een geldige hex-code zijn, bv. #FF8800');
  const b0 = cap(v.basis);
  if (!h || ['#888888', '#c9c2b2'].includes(h.toLowerCase())) h = standaardHex(b0) || h || '#888888';
  const n = kleurNaam(b0, v.officieel);
  const b = db.prepare('SELECT id, naam, hex, basis, officieel FROM filament_kleuren WHERE naam = ? COLLATE NOCASE').get(n);
  if (b) return { ...b, bestond: true };
  const id = Number(db.prepare('INSERT INTO filament_kleuren (naam, hex, basis, officieel) VALUES (?,?,?,?)').run(n, h, b0, v.officieel).lastInsertRowid);
  return { id, naam: n, hex: h, basis: b0, officieel: v.officieel, bestond: false };
}
export const canoniekMerk = naam => MERKEN.find(c => c.toLowerCase() === tekst(naam).toLowerCase()) || tekst(naam);

// ── verdachte prijs per kg (23-12) ──────────────────────────────────────
// Aankoopprijs per rol ÷ rolgewicht: onder € 8/kg of boven € 60/kg is
// verdacht — meestal een rolletje van 200 g dat als 1 kg ingeboekt staat,
// of een prijs per kg/per verpakking. Per partij te bevestigen ("klopt").
export const PRIJS_KG = { min: 8, max: 60 };
const PRIJS_OK = 'filament_prijs_ok';   // instelling: [partij-id, …]
const prijsOk = db => { try { return new Set(JSON.parse(db.prepare('SELECT waarde FROM instellingen WHERE sleutel = ?').get(PRIJS_OK)?.waarde || '[]')); } catch { return new Set(); } };
export function verdachtePrijzen(db, artikelen) {
  const ok = prijsOk(db);
  const q = db.prepare('SELECT id, ontvangen_op, prijs_per_eenheid, aantal_ontvangen, aantal_resterend FROM voorraad_partijen WHERE artikel_id = ? AND prijs_per_eenheid IS NOT NULL ORDER BY ontvangen_op');
  const uit = [];
  for (const a of artikelen) {
    if (!a.rolgewicht) continue;
    const p = q.all(a.id).map(x => ({ ...x, per_kg: Math.round(x.prijs_per_eenheid / a.rolgewicht * 1000 * 100) / 100 }))
      .filter(x => !ok.has(x.id) && (x.per_kg < PRIJS_KG.min || x.per_kg > PRIJS_KG.max));
    if (p.length) uit.push({ id: a.id, weergave: a.weergave, rolgewicht: a.rolgewicht, eigen_rol: !!a.rol_g, partijen: p, te_laag: p.some(x => x.per_kg < PRIJS_KG.min) });
  }
  return uit;
}
export function bevestigPrijsOk(db, partijen) {
  const s = prijsOk(db);
  for (const id of (partijen || []).map(Number).filter(Boolean)) s.add(id);
  db.prepare('INSERT INTO instellingen (sleutel, waarde) VALUES (?, ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde').run(PRIJS_OK, JSON.stringify([...s]));
}

// ── geen dubbel (bevestigd) ─────────────────────────────────────────────
const GEEN_DUBBEL = 'filament_geen_dubbel';   // instelling: ["12-58", …] (artikel-id's, kleinste eerst)
export function geenDubbel(db) {
  try { return JSON.parse(db.prepare('SELECT waarde FROM instellingen WHERE sleutel = ?').get(GEEN_DUBBEL)?.waarde || '[]'); } catch { return []; }
}
export function bevestigGeenDubbel(db, ids) {
  const l = [...new Set((ids || []).map(Number).filter(Boolean))];
  if (l.length < 2) throw new DomeinFout('Kies minstens twee artikelen.');
  const s = new Set(geenDubbel(db));
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) s.add([l[i], l[j]].sort((x, y) => x - y).join('-'));
  db.prepare('INSERT INTO instellingen (sleutel, waarde) VALUES (?, ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde').run(GEEN_DUBBEL, JSON.stringify([...s]));
}

// ── hernoemen ───────────────────────────────────────────────────────────
function uniek(db, tabel, naam, id, wat) {
  const b = db.prepare(`SELECT id, naam FROM ${tabel} WHERE naam = ? COLLATE NOCASE AND id <> ?`).get(naam, id);
  if (b) throw new DomeinFout(`${wat} "${b.naam}" bestaat al. Gebruik "Samenvoegen" om ze samen te brengen.`);
}
function bestaat(db, tabel, id, wat) {
  const r = db.prepare(`SELECT * FROM ${tabel} WHERE id = ?`).get(Number(id));
  if (!r) throw Object.assign(new DomeinFout(`${wat} niet gevonden`), { status: 404 });
  return r;
}
export function zetMerk(db, id, { naam }) {
  bestaat(db, 'filament_merken', id, 'Merk');
  const n = tekst(naam);
  if (!n) throw new DomeinFout('Vul een naam in.');
  uniek(db, 'filament_merken', n, Number(id), 'Merk');
  db.prepare('UPDATE filament_merken SET naam = ? WHERE id = ?').run(n, Number(id));
}
export function maakMerk(db, { naam }) {
  const n = tekst(naam);
  if (!n) throw new DomeinFout('Vul een naam in.');
  uniek(db, 'filament_merken', n, 0, 'Merk');
  return Number(db.prepare('INSERT INTO filament_merken (naam) VALUES (?)').run(n).lastInsertRowid);
}
export function zetMateriaal(db, id, { basis, soort }) {
  bestaat(db, 'filament_materialen', id, 'Materiaal');
  const b = tekst(basis), s = tekst(soort) || null;
  if (!b) throw new DomeinFout('Vul het materiaal in (bv. PLA, PETG, ASA).');
  const n = materiaalNaam(b, s);
  uniek(db, 'filament_materialen', n, Number(id), 'Materiaal');
  db.prepare('UPDATE filament_materialen SET naam = ?, basis = ?, soort = ? WHERE id = ?').run(n, b, s, Number(id));
}
export function zetKleur(db, id, { basis, officieel, hex }) {
  const k = bestaat(db, 'filament_kleuren', id, 'Kleur');
  const b = tekst(basis), o = tekst(officieel) || null;
  if (!b) throw new DomeinFout('Vul de Nederlandse kleurnaam in.');
  const h = hex === undefined ? k.hex : tekst(hex);
  if (!/^#[0-9a-f]{6}$/i.test(h)) throw new DomeinFout('Kleurcode moet een hex-code zijn, bv. #1A1A1A.');
  const n = kleurNaam(b, o);
  uniek(db, 'filament_kleuren', n, Number(id), 'Kleur');
  db.prepare('UPDATE filament_kleuren SET naam = ?, basis = ?, officieel = ?, hex = ? WHERE id = ?').run(n, cap(b), o, h, Number(id));
}

// ── wissen (enkel ongebruikt) ───────────────────────────────────────────
export function wis(db, wat, id) {
  const T = { merken: ['filament_merken', 'SELECT COUNT(*) n FROM filament_types WHERE merk_id = ?'],
    materialen: ['filament_materialen', 'SELECT (SELECT COUNT(*) FROM filament_types WHERE materiaal_id = @id) + (SELECT COUNT(*) FROM aankoop_regels WHERE plaatshouder_materiaal_id = @id) n'],
    kleuren: ['filament_kleuren', 'SELECT (SELECT COUNT(*) FROM artikelen WHERE kleur_id = @id) + (SELECT COUNT(*) FROM aankoop_regels WHERE plaatshouder_kleur_id = @id) n'] }[wat];
  if (!T) throw new DomeinFout('Onbekende lijst');
  bestaat(db, T[0], id, 'Item');
  const p = T[1].includes('@id') ? { id: Number(id) } : Number(id);
  if (db.prepare(T[1]).get(p).n) throw new DomeinFout('Wordt nog gebruikt: samenvoegen in plaats van wissen.');
  db.prepare(`DELETE FROM ${T[0]} WHERE id = ?`).run(Number(id));
}

// ── samenvoegen ─────────────────────────────────────────────────────────
// Elke functie geeft een verslag terug: { verhuisd, samengevoegd: [tekst] }
function nieuwVerslag() { return { verhuisd: 0, samengevoegd: [] }; }
const artikelNaam = (db, id) => {
  const a = db.prepare(`SELECT m.naam merk, ma.naam materiaal, k.naam kleur, a.naam, a.rol_g FROM artikelen a LEFT JOIN filament_types t ON t.id = a.filament_type_id
    LEFT JOIN filament_merken m ON m.id = t.merk_id LEFT JOIN filament_materialen ma ON ma.id = t.materiaal_id LEFT JOIN filament_kleuren k ON k.id = a.kleur_id WHERE a.id = ?`).get(id);
  return a ? (a.naam || `${a.merk} ${a.materiaal} · ${a.kleur}${a.rol_g ? ` (${rolTekst(a.rol_g)})` : ''}`) : `#${id}`;
};

// printprofielen (JSON in artikelen.printprofiel) en onthouden letterkleuren
function vervangInJson(db, veld, van, naar) {
  for (const r of db.prepare(`SELECT id, printprofiel FROM artikelen WHERE printprofiel LIKE ?`).all(`%"${veld}":${van}%`)) {
    const nieuw = r.printprofiel.replace(new RegExp(`"${veld}":${van}(?=[,}\\]])`, 'g'), `"${veld}":${naar}`);
    if (nieuw !== r.printprofiel) db.prepare('UPDATE artikelen SET printprofiel = ? WHERE id = ?').run(nieuw, r.id);
  }
}

export function voegArtikelSamen(db, vanId, naarId, verslag = nieuwVerslag()) {
  const van = bestaat(db, 'artikelen', vanId, 'Artikel'), naar = bestaat(db, 'artikelen', naarId, 'Artikel');
  if (van.id === naar.id) throw new DomeinFout('Kies twee verschillende artikelen.');
  if (van.type !== 'filament' || naar.type !== 'filament') throw new DomeinFout('Enkel filamentartikelen kunnen hier samengevoegd worden.');
  const tekstVan = artikelNaam(db, van.id), tekstNaar = artikelNaam(db, naar.id);
  const zet = (tabel, kol) => db.prepare(`UPDATE ${tabel} SET ${kol} = ? WHERE ${kol} = ?`).run(naar.id, van.id);
  for (const [t, k] of [['aankoop_regels', 'artikel_id'], ['voorraad_partijen', 'artikel_id'], ['voorraad_mutaties', 'artikel_id'], ['dossier_regel_materialen', 'artikel_id'],
    ['printopdracht_materialen', 'artikel_id'], ['verkoop_regels', 'artikel_id'], ['dossier_regels', 'artikel_id'], ['dossier_regels', 'plaat_van']]) zet(t, k);
  // tabellen met een unieke combinatie: wat al bestaat bij het doel vervalt
  db.prepare(`UPDATE OR IGNORE artikel_leveranciers SET artikel_id = ? WHERE artikel_id = ?`).run(naar.id, van.id);
  db.prepare(`DELETE FROM artikel_leveranciers WHERE artikel_id = ?`).run(van.id);
  db.prepare(`UPDATE OR IGNORE klant_prijzen SET artikel_id = ? WHERE artikel_id = ?`).run(naar.id, van.id);
  db.prepare(`DELETE FROM klant_prijzen WHERE artikel_id = ?`).run(van.id);
  db.prepare(`UPDATE OR IGNORE artikel_onderdelen SET artikel_id = ? WHERE artikel_id = ?`).run(naar.id, van.id);
  db.prepare(`UPDATE OR IGNORE artikel_onderdelen SET onderdeel_id = ? WHERE onderdeel_id = ?`).run(naar.id, van.id);
  db.prepare(`DELETE FROM artikel_onderdelen WHERE artikel_id = ? OR onderdeel_id = ?`).run(van.id, van.id);
  vervangInJson(db, 'artikel_id', van.id, naar.id);
  const lk = db.prepare(`SELECT waarde FROM instellingen WHERE sleutel = 'letter_kleuren'`).get();
  if (lk?.waarde) {
    try {
      const o = JSON.parse(lk.waarde); let gewijzigd = false;
      for (const k of Object.keys(o)) if (Number(o[k]) === van.id) { o[k] = naar.id; gewijzigd = true; }
      if (gewijzigd) db.prepare(`UPDATE instellingen SET waarde = ? WHERE sleutel = 'letter_kleuren'`).run(JSON.stringify(o));
    } catch { /* geen geldige JSON: laten */ }
  }
  // gegevens die het doel nog niet heeft, overnemen
  const vul = ['min_voorraad', 'max_voorraad', 'locatie', 'inkoopprijs', 'notities'].filter(k => naar[k] == null && van[k] != null);
  if (vul.length) db.prepare(`UPDATE artikelen SET ${vul.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...vul.map(k => van[k]), naar.id);
  db.prepare(`UPDATE gebeurtenissen SET entiteit_id = ? WHERE entiteit = 'artikel' AND entiteit_id = ?`).run(naar.id, van.id);
  db.prepare('DELETE FROM artikelen WHERE id = ?').run(van.id);
  logGebeurtenis(db, 'artikel', naar.id, 'gewijzigd', `Samengevoegd: "${tekstVan}" is opgegaan in dit artikel (voorraad, aankopen en gebruik mee)`);
  verslag.samengevoegd.push(`${tekstVan} → ${tekstNaar}`);
  return verslag;
}

// prijsgroep (merk + materiaal) in een andere prijsgroep
export function voegPrijsgroepSamen(db, vanId, naarId, verslag = nieuwVerslag()) {
  const van = bestaat(db, 'filament_types', vanId, 'Prijsgroep'), naar = bestaat(db, 'filament_types', naarId, 'Prijsgroep');
  if (van.id === naar.id) return verslag;
  for (const a of db.prepare(`SELECT id, kleur_id, rol_g FROM artikelen WHERE type = 'filament' AND filament_type_id = ?`).all(van.id)) {
    const doel = db.prepare(`SELECT id FROM artikelen WHERE type = 'filament' AND filament_type_id = ? AND kleur_id = ? AND COALESCE(rol_g, 0) = COALESCE(?, 0)`).get(naar.id, a.kleur_id, a.rol_g);
    if (doel) voegArtikelSamen(db, a.id, doel.id, verslag);
    else { db.prepare('UPDATE artikelen SET filament_type_id = ? WHERE id = ?').run(naar.id, a.id); verslag.verhuisd += 1; }
  }
  for (const t of ['dossier_regel_materialen', 'printopdracht_materialen']) db.prepare(`UPDATE ${t} SET filament_type_id = ? WHERE filament_type_id = ?`).run(naar.id, van.id);
  vervangInJson(db, 'filament_type_id', van.id, naar.id);
  // min/max rollen e.d. die het doel nog niet heeft
  const vul = ['min_rollen', 'max_rollen', 'rolgewicht_g', 'dichtheid_g_per_cm3', 'leverancier', 'notities'].filter(k => k in naar && naar[k] == null && van[k] != null);
  if (vul.length) db.prepare(`UPDATE filament_types SET ${vul.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...vul.map(k => van[k]), naar.id);
  db.prepare('DELETE FROM filament_types WHERE id = ?').run(van.id);
  return verslag;
}

function voegLijstSamen(db, kol, vanId, naarId, verslag) {
  for (const t of db.prepare(`SELECT * FROM filament_types WHERE ${kol} = ?`).all(vanId)) {
    const ander = kol === 'merk_id' ? 'materiaal_id' : 'merk_id';
    const doel = db.prepare(`SELECT id FROM filament_types WHERE ${kol} = ? AND ${ander} = ?`).get(naarId, t[ander]);
    if (doel) voegPrijsgroepSamen(db, t.id, doel.id, verslag);
    else { db.prepare(`UPDATE filament_types SET ${kol} = ? WHERE id = ?`).run(naarId, t.id); verslag.verhuisd += db.prepare('SELECT COUNT(*) n FROM artikelen WHERE filament_type_id = ?').get(t.id).n; }
  }
}
export function voegMerkSamen(db, vanId, naarId) {
  const van = bestaat(db, 'filament_merken', vanId, 'Merk'), naar = bestaat(db, 'filament_merken', naarId, 'Merk');
  if (van.id === naar.id) throw new DomeinFout('Kies een ander merk.');
  const v = nieuwVerslag();
  voegLijstSamen(db, 'merk_id', van.id, naar.id, v);
  db.prepare('DELETE FROM filament_merken WHERE id = ?').run(van.id);
  return v;
}
export function voegMateriaalSamen(db, vanId, naarId) {
  const van = bestaat(db, 'filament_materialen', vanId, 'Materiaal'), naar = bestaat(db, 'filament_materialen', naarId, 'Materiaal');
  if (van.id === naar.id) throw new DomeinFout('Kies een ander materiaal.');
  const v = nieuwVerslag();
  voegLijstSamen(db, 'materiaal_id', van.id, naar.id, v);
  db.prepare('UPDATE aankoop_regels SET plaatshouder_materiaal_id = ? WHERE plaatshouder_materiaal_id = ?').run(naar.id, van.id);
  db.prepare('DELETE FROM filament_materialen WHERE id = ?').run(van.id);
  return v;
}
export function voegKleurSamen(db, vanId, naarId) {
  const van = bestaat(db, 'filament_kleuren', vanId, 'Kleur'), naar = bestaat(db, 'filament_kleuren', naarId, 'Kleur');
  if (van.id === naar.id) throw new DomeinFout('Kies een andere kleur.');
  const v = nieuwVerslag();
  for (const a of db.prepare(`SELECT id, filament_type_id, rol_g FROM artikelen WHERE type = 'filament' AND kleur_id = ?`).all(van.id)) {
    const doel = db.prepare(`SELECT id FROM artikelen WHERE type = 'filament' AND filament_type_id = ? AND kleur_id = ? AND COALESCE(rol_g, 0) = COALESCE(?, 0)`).get(a.filament_type_id, naar.id, a.rol_g);
    if (doel) voegArtikelSamen(db, a.id, doel.id, v);
    else { db.prepare('UPDATE artikelen SET kleur_id = ? WHERE id = ?').run(naar.id, a.id); v.verhuisd += 1; }
  }
  db.prepare('UPDATE aankoop_regels SET plaatshouder_kleur_id = ? WHERE plaatshouder_kleur_id = ?').run(naar.id, van.id);
  db.prepare('DELETE FROM filament_kleuren WHERE id = ?').run(van.id);
  return v;
}

// Alle voorstellen van één lijst toepassen. Twee namen met hetzelfde voorstel
// (bv. "Pink" en "Pink (roze)" → "Roze (Pink)") worden samengevoegd.
export function pasVoorstellenToe(db, lijst) {
  const c = catalogus(db);
  const v = { ...nieuwVerslag(), hernoemd: 0 };
  const tabel = { merken: 'filament_merken', materialen: 'filament_materialen', kleuren: 'filament_kleuren' }[lijst];
  if (!tabel) throw new DomeinFout('Onbekende lijst');
  for (const x of c[lijst]) {
    if (!x.voorstel) continue;
    const naam = lijst === 'merken' ? x.voorstel : x.voorstel.naam;
    const doel = db.prepare(`SELECT id FROM ${tabel} WHERE naam = ? COLLATE NOCASE AND id <> ?`).get(naam, x.id);
    if (doel) {
      const r = { merken: voegMerkSamen, materialen: voegMateriaalSamen, kleuren: voegKleurSamen }[lijst](db, x.id, doel.id);
      v.verhuisd += r.verhuisd; v.samengevoegd.push(`${x.naam} → ${naam}`, ...r.samengevoegd);
      continue;
    }
    if (lijst === 'merken') zetMerk(db, x.id, { naam });
    else if (lijst === 'materialen') zetMateriaal(db, x.id, x.voorstel);
    else zetKleur(db, x.id, { ...x.voorstel, ...(x.zonder_kleurcode && standaardHex(x.voorstel.basis) ? { hex: standaardHex(x.voorstel.basis) } : {}) });
    v.hernoemd += 1;
  }
  return v;
}

// Een samenvoeging eerst "op proef": alles uitvoeren en terugdraaien, enkel het verslag tonen.
class Proef extends Error { constructor(v) { super('proef'); this.verslag = v; } }
export function opProef(db, fn) {
  try { db.transaction(() => { throw new Proef(fn()); })(); } catch (e) { if (e instanceof Proef) return e.verslag; throw e; }
  return null;
}
