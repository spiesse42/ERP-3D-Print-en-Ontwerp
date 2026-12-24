// Migratie 062 (24-12): een korting op het totaal van een factuur is een
// aparte regel met een negatief bedrag. Negatieve prijzen mogen enkel bij een
// kostregel (geen artikel, geen filament): voorraad heeft altijd een prijs ≥ 0.
// SQLite kan een CHECK niet wijzigen → de tabel herbouwen (zelfde kolommen).
export const versie = 62;
export const naam = 'aankoopregels: korting als negatieve kostregel';
export const fkUit = true;   // voorraad_partijen verwijst naar aankoop_regels
export function up(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'aankoop_regels'").get().sql;
  const oudCheck = /prijs_per_eenheid\s+REAL CHECK \(prijs_per_eenheid IS NULL OR prijs_per_eenheid >= 0\)/;
  if (!oudCheck.test(sql)) throw new Error('aankoop_regels: onverwachte definitie van prijs_per_eenheid');
  const nieuw = sql.replace(/^CREATE TABLE aankoop_regels/, 'CREATE TABLE aankoop_regels_nieuw')
    .replace(oudCheck, 'prijs_per_eenheid REAL CHECK (prijs_per_eenheid IS NULL OR prijs_per_eenheid >= 0 OR (artikel_id IS NULL AND plaatshouder_materiaal_id IS NULL))');
  const indexen = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'aankoop_regels' AND sql IS NOT NULL").all().map(r => r.sql);
  db.exec(nieuw);
  db.exec(`INSERT INTO aankoop_regels_nieuw SELECT * FROM aankoop_regels;
    DROP TABLE aankoop_regels;
    ALTER TABLE aankoop_regels_nieuw RENAME TO aankoop_regels;`);
  for (const i of indexen) db.exec(i);
  const fout = db.prepare('PRAGMA foreign_key_check').all();
  if (fout.length) throw new Error(`Verwijzingen kloppen niet na het herbouwen van aankoop_regels (${fout.length})`);
}
