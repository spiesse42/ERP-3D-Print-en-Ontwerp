// Migratie 052 (23-12): per filamentartikel aanduiden dat er een rol open /
// in gebruik is (Voorraadtelling, kolom "Open"). Datum = sinds wanneer.
export const versie = 52;
export const naam = 'artikelen: rol open';
export function up(db) {
  db.exec('ALTER TABLE artikelen ADD COLUMN rol_open_op TEXT;');
}
