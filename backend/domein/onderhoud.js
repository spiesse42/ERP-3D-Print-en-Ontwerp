// ═══════════════════════════════════════════════════════════════════════
// ONDERHOUD (stap 8) — backups van de databank
// ═══════════════════════════════════════════════════════════════════════
// - automatisch: bij het opstarten en daarna elke 24 u (controle elk uur, op
//   basis van de datum van de laatste automatische backup: robuust tegen
//   herstarts, zoals het oude pakket); de laatste 14 blijven bewaard
// - met de hand: Instellingen → Onderhoud → "Nu een backup maken"; de
//   laatste 20 blijven bewaard
// - map: "backups" naast de databank (in de add-on: /data/backups, dus ook
//   mee in de back-ups van Home Assistant). Bijlagen staan in /data/bijlagen.
// - terugzetten: niet met een knop in de app, wel door een bestand
//   "terugzetten.db" in de add-on-map te leggen en te herstarten (run.sh, README)
// BACKUP=uit schakelt de automatische backup uit (bv. lokaal).
import fs from 'fs';
import path from 'path';
import { getDb, databankPad, huidigeVersie, bijlagenMap } from '../db/index.js';
import { logGebeurtenis } from './historiek.js';
import { DomeinFout } from './hulp.js';

const BEWAAR = { automatisch: 14, manueel: 20 };
export const backupMap = () => {
  const p = databankPad();
  if (!p || p === ':memory:') return process.env.BACKUP_PAD || null;
  return process.env.BACKUP_PAD || path.join(path.dirname(path.resolve(p)), 'backups');
};
const NAAM = /^erp-(\d{4}-\d{2}-\d{2}_\d{6})-(automatisch|manueel)\.db$/;
// lokale tijd (in de add-on: de ingestelde tijdzone), bv. 2026-09-24_190420
const stempel = (d = new Date()) => {
  const t = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}_${t(d.getHours())}${t(d.getMinutes())}${t(d.getSeconds())}`;
};

export function lijstBackups() {
  const map = backupMap();
  if (!map || !fs.existsSync(map)) return [];
  return fs.readdirSync(map).filter(f => NAAM.test(f)).map(f => {
    const st = fs.statSync(path.join(map, f));
    return { naam: f, soort: f.match(NAAM)[2], grootte: st.size, gemaakt_op: st.mtime.toISOString() };
  }).sort((a, b) => b.naam.localeCompare(a.naam));
}

export async function maakBackup(soort = 'manueel') {
  const map = backupMap();
  if (!map) throw new DomeinFout('Geen backupmap (databank in het geheugen)');
  fs.mkdirSync(map, { recursive: true });
  const naam = `erp-${stempel()}-${soort}.db`;
  await getDb().backup(path.join(map, naam));   // consistente kopie, ook terwijl de app draait
  // opruimen: enkel de laatste N van dit soort
  lijstBackups().filter(b => b.soort === soort).slice(BEWAAR[soort]).forEach(b => { try { fs.unlinkSync(path.join(map, b.naam)); } catch { /* al weg */ } });
  return naam;
}

export function backupBestand(naam) {
  if (!NAAM.test(naam || '')) throw Object.assign(new DomeinFout('Onbekende backup'), { status: 404 });
  const p = path.join(backupMap(), naam);
  if (!fs.existsSync(p)) throw Object.assign(new DomeinFout('Backup niet gevonden'), { status: 404 });
  return p;
}

export function info(versie) {
  return { versie, db_versie: huidigeVersie(), db_pad: databankPad(), backup_map: backupMap(), automatisch: process.env.BACKUP !== 'uit', node: process.version };
}

const uurGeleden = () => {
  const auto = lijstBackups().filter(b => b.soort === 'automatisch');
  return auto.length ? (Date.now() - Date.parse(auto[0].gemaakt_op)) / 3600e3 : Infinity;
};
let timer = null;
export function startAutoBackup() {
  if (timer || process.env.BACKUP === 'uit' || !backupMap()) return;
  const check = () => { if (uurGeleden() >= 24) maakBackup('automatisch').then(n => console.log(`[backup] ${n}`)).catch(e => console.error('[backup]', e.message)); };
  check();
  timer = setInterval(check, 3600e3);
  timer.unref?.();
}
export function stopAutoBackup() { if (timer) clearInterval(timer); timer = null; }

// ── Bijlagen: ruimte en opruimen (29-09) ───────────────────────────────
// Foto's, PDF's en slicerbestanden (tot 200 MB per stuk) staan in de map
// "bijlagen" naast de databank en zitten mee in de back-ups van Home
// Assistant. Slicerbestanden van dossiers die al lang afgesloten zijn
// (afgerekend, gratis geleverd, geannuleerd of samengevoegd) kunnen weg:
// de regels verliezen dan enkel hun downloadlink (ON DELETE SET NULL).
const SOORT_SQL = `CASE WHEN mimetype LIKE 'image/%' THEN 'fotos' WHEN mimetype = 'application/pdf' THEN 'pdf'
  WHEN mimetype IN ('model/3mf', 'text/x-gcode') THEN 'slicer' ELSE 'overig' END`;
const OUD_SLICER = `SELECT b.id, b.pad, b.bestandsnaam, b.grootte, b.entiteit_id FROM bijlagen b JOIN dossiers d ON d.id = b.entiteit_id
  WHERE b.entiteit = 'dossier' AND b.mimetype IN ('model/3mf', 'text/x-gcode')
    AND COALESCE(d.afgerekend_op, d.gratis_op, d.geannuleerd_op, d.samengevoegd_op) IS NOT NULL
    AND substr(COALESCE(d.afgerekend_op, d.gratis_op, d.geannuleerd_op, d.samengevoegd_op), 1, 10) < date('now', ?)`;
const maandenTerug = m => `-${Math.max(1, Math.min(120, Math.round(Number(m) || 6)))} months`;

export function bijlagenInfo(maanden = 6) {
  const db = getDb();
  const per = Object.fromEntries(['fotos', 'pdf', 'slicer', 'overig'].map(k => [k, { aantal: 0, grootte: 0 }]));
  for (const r of db.prepare(`SELECT ${SOORT_SQL} soort, COUNT(*) n, COALESCE(SUM(grootte), 0) g FROM bijlagen GROUP BY soort`).all()) per[r.soort] = { aantal: r.n, grootte: r.g };
  const oud = db.prepare(OUD_SLICER).all(maandenTerug(maanden));
  return { per, totaal: Object.values(per).reduce((t, x) => t + x.grootte, 0),
    opruimbaar: { maanden: Number(maanden) || 6, aantal: oud.length, grootte: oud.reduce((t, x) => t + (x.grootte || 0), 0) } };
}

export function ruimSlicerbestandenOp(maanden = 6) {
  const db = getDb();
  const oud = db.prepare(OUD_SLICER).all(maandenTerug(maanden));
  const map = bijlagenMap();
  db.transaction(() => {
    for (const b of oud) {
      db.prepare('DELETE FROM bijlagen WHERE id = ?').run(b.id);
      logGebeurtenis(db, 'dossier', b.entiteit_id, 'gewijzigd', `Slicerbestand ${b.bestandsnaam} opgeruimd (Instellingen → Onderhoud)`);
    }
  })();
  for (const b of oud) { try { fs.unlinkSync(path.join(map, b.pad)); } catch { /* al weg */ } }
  return { aantal: oud.length, grootte: oud.reduce((t, x) => t + (x.grootte || 0), 0) };
}

// ── Databank: grootte per tabel en oude wattmetingen dunnen (24-12) ─────
// De printerwachter bewaart elke 15 s het verbruik van een lopende print.
// Na afloop staat de kWh in de run; de fijne metingen dienen dan enkel nog
// voor de grafiek en "run splitsen". Runs die al langer dan DUN_DAGEN
// afgelopen zijn: één meting per minuut volstaat (≈ 4× kleiner).
export const DUN_DAGEN = 60;
const DUNBAAR = `FROM wattmetingen w JOIN printruns r ON r.id = w.run_id
  WHERE r.geeindigd_op IS NOT NULL AND r.geeindigd_op < datetime('now', ?)
  AND w.rowid NOT IN (SELECT MIN(w2.rowid) FROM wattmetingen w2 JOIN printruns r2 ON r2.id = w2.run_id
    WHERE r2.geeindigd_op IS NOT NULL AND r2.geeindigd_op < datetime('now', ?) GROUP BY w2.run_id, substr(w2.tijdstip, 1, 16))`;
export function databankInfo() {
  const db = getDb();
  const pad = databankPad();
  let grootte = null;
  try { grootte = pad && pad !== ':memory:' ? fs.statSync(pad).size : null; } catch { /* onbekend */ }
  let tabellen = [];
  try {
    tabellen = db.prepare(`SELECT name, SUM(pgsize) grootte FROM dbstat GROUP BY name ORDER BY grootte DESC LIMIT 8`).all();
  } catch { /* dbstat niet beschikbaar */ }
  const grens = `-${DUN_DAGEN} days`;
  return { grootte, tabellen, wattmetingen: db.prepare('SELECT COUNT(*) n FROM wattmetingen').get().n,
    dunbaar: db.prepare(`SELECT COUNT(*) n ${DUNBAAR}`).get(grens, grens).n, dun_dagen: DUN_DAGEN };
}
export function ruimDatabankOp() {
  const db = getDb();
  const voor = databankInfo().grootte;
  const grens = `-${DUN_DAGEN} days`;
  const weg = db.prepare(`DELETE FROM wattmetingen WHERE rowid IN (SELECT w.rowid ${DUNBAAR})`).run(grens, grens).changes;
  db.exec('VACUUM');
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* geen WAL */ }
  return { verwijderd: weg, voor, na: databankInfo().grootte };
}
