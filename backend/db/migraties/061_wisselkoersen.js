// Migratie 061 (24-12): wisselkoersen (ECB) per dag en munt, om facturen in
// vreemde munt (bv. USD) om te rekenen naar EUR. Eén keer opgehaald, bewaard.
import { deelAllesIn } from '../../domein/aankoopcategorieen.js';
export const versie = 61;
export const naam = 'wisselkoersen + trefwoord filament';
export function up(db) {
  db.exec(`CREATE TABLE wisselkoersen (
      datum  TEXT NOT NULL,          -- gevraagde datum (factuurdatum)
      munt   TEXT NOT NULL,          -- ISO-code, bv. USD
      koers  REAL NOT NULL,          -- 1 eenheid munt = koers EUR
      koersdatum TEXT,               -- de ECB-dag die gebruikt werd (weekend → vrijdag)
      PRIMARY KEY (datum, munt)
    );`);
  // en: trefwoord "1,75 mm" van Filament werd op de komma gesplitst in "1" en "75 mm" (migratie 060)
  db.prepare(`UPDATE aankoop_categorieen SET trefwoorden = REPLACE(trefwoorden, '1,75 mm', '1.75 mm') WHERE sleutel = 'filament'`).run();
  deelAllesIn(db);   // geraden categorieën opnieuw (zelf gekozen blijven)
}
