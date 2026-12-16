// Klantenmap op Google Drive (16-12). Nieuwe klant → map zoeken in
// "klanten", anders aanmaken. Bestaande klant zonder koppeling → bij het
// openen van "Bestanden" zoeken (niet aanmaken). Bestanden die je via de
// Verkenner in die map zet, komen zo als link op de klantenfiche.
import { driveVraag, driveIngesteld } from '../integraties/drive.js';
import { DomeinFout } from './hulp.js';

const leesKlant = (db, id) => {
  const k = db.prepare('SELECT * FROM klanten WHERE id = ?').get(Number(id));
  if (!k) throw Object.assign(new DomeinFout('Klant niet gevonden'), { status: 404 });
  return k;
};
// mapnaam zoals het ERP de klant noemt: bedrijf, anders "Voornaam Naam"
export function mapNaam(k) {
  if (k.type === 'zakelijk' && k.bedrijfsnaam?.trim()) return k.bedrijfsnaam.trim();
  return [k.voornaam, k.naam].map(x => (x || '').trim()).filter(Boolean).join(' ');
}
// namen waaronder de map al kan bestaan (beide volgordes, bedrijf, enkel naam)
export function mapNamen(k) {
  const v = (k.voornaam || '').trim(), n = (k.naam || '').trim(), b = (k.bedrijfsnaam || '').trim();
  return [...new Set([mapNaam(k), [v, n].filter(Boolean).join(' '), [n, v].filter(Boolean).join(' '), b, n].filter(Boolean))];
}
const bewaar = (db, id, m) => db.prepare('UPDATE klanten SET drive_map_id = ?, drive_map_url = ? WHERE id = ?').run(m?.id || null, m?.url || null, id);

export async function koppelMap(db, klantId, { maak = false } = {}) {
  const k = leesKlant(db, klantId);
  const naam = mapNaam(k);
  if (!naam) throw new DomeinFout('De klant heeft nog geen naam.');
  const m = await driveVraag('zoek', { namen: mapNamen(k), naam, maak });
  if (m.geen) return null;
  bewaar(db, k.id, m);
  return m;
}

// link uit Drive plakken ("Bestaande map koppelen"): …/folders/<id> of ?id=<id>
export function idUitLink(link) {
  const t = String(link || '').trim();
  const m = t.match(/\/folders\/([\w-]{10,})/) || t.match(/[?&]id=([\w-]{10,})/) || t.match(/^([\w-]{20,})$/);
  if (!m) throw new DomeinFout('Plak de link van de map (uit de adresbalk van Google Drive).');
  return m[1];
}
export async function koppelLink(db, klantId, link) {
  const k = leesKlant(db, klantId);
  const m = await driveVraag('info', { id: idUitLink(link) });
  bewaar(db, k.id, m);
  return m;
}
export function ontkoppel(db, klantId) { bewaar(db, leesKlant(db, klantId).id, null); }

export async function klantBestanden(db, klantId) {
  const k = leesKlant(db, klantId);
  const basis = { ingesteld: driveIngesteld(), naam: mapNaam(k) };
  if (!basis.ingesteld) return { ...basis, map: null };
  let id = k.drive_map_id;
  if (!id) {
    const m = await koppelMap(db, k.id, { maak: false });
    if (!m) return { ...basis, map: null };
    id = m.id;
  }
  const l = await driveVraag('lijst', { id });
  if (l.weg) { bewaar(db, k.id, null); return { ...basis, map: null, weg: true }; }
  if (l.map?.url && l.map.url !== k.drive_map_url) bewaar(db, k.id, l.map);
  return { ...basis, map: l.map, items: l.items || [] };
}
