// Migratie 066 (02-01): printregels in groepen samenvoegen op een offerte
// (bv. een print die uit 3 printplaten bestaat → één regel met één prijs).
// JSON-lijst [{ omschrijving, regel_ids: [..] }]. Het totaal blijft gelijk.
export const versie = 66;
export const naam = 'offertes: groepen van printregels';
export function up(db) {
  db.exec('ALTER TABLE offertes ADD COLUMN groepen TEXT');
}
