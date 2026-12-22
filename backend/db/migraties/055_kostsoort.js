// Migratie 055 (23-12): soort van een kostregel (verzending, licentie,
// investering, overige). Bestaande kostregels: geraden uit de omschrijving.
import { raadKostSoort } from '../../domein/kostsoort.js';
export const versie = 55;
export const naam = 'aankoop_regels: kost_soort';
export function up(db) {
  db.exec(`ALTER TABLE aankoop_regels ADD COLUMN kost_soort TEXT CHECK (kost_soort IS NULL OR kost_soort IN ('verzending','licentie','investering','overige'));`);
  const upd = db.prepare('UPDATE aankoop_regels SET kost_soort = ? WHERE id = ?');
  for (const r of db.prepare('SELECT id, omschrijving FROM aankoop_regels WHERE artikel_id IS NULL AND plaatshouder_materiaal_id IS NULL').all()) upd.run(raadKostSoort(r.omschrijving), r.id);
}
