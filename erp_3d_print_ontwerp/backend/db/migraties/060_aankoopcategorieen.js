// Migratie 060 (24-12): categorieën voor aankoopregels. Elke regel van een
// aankoop krijgt één categorie (filament, verpakking, gereedschap, software,
// verzending, …). Per categorie: telt als voorraad, kost, investering of
// privé. Vervangt de 4 kostsoorten (kost_soort blijft, afgeleid).
import { STANDAARD_CATEGORIEEN, deelAllesIn } from '../../domein/aankoopcategorieen.js';
export const versie = 60;
export const naam = 'aankoopcategorieën';
export function up(db) {
  db.exec(`CREATE TABLE aankoop_categorieen (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      sleutel     TEXT UNIQUE,
      naam        TEXT NOT NULL,
      telt_als    TEXT NOT NULL DEFAULT 'kost' CHECK (telt_als IN ('voorraad','kost','investering','prive')),
      trefwoorden TEXT,
      volgorde    INTEGER NOT NULL DEFAULT 0,
      gearchiveerd INTEGER NOT NULL DEFAULT 0 CHECK (gearchiveerd IN (0,1)),
      aangemaakt_op TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX uq_aankoopcat_naam ON aankoop_categorieen(naam COLLATE NOCASE);
    ALTER TABLE aankoop_regels ADD COLUMN categorie_id INTEGER REFERENCES aankoop_categorieen(id) ON DELETE SET NULL;
    ALTER TABLE aankoop_regels ADD COLUMN categorie_zelf INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX idx_aankoopregels_categorie ON aankoop_regels(categorie_id);`);
  const ins = db.prepare('INSERT INTO aankoop_categorieen (sleutel, naam, telt_als, trefwoorden, volgorde) VALUES (?,?,?,?,?)');
  STANDAARD_CATEGORIEEN.forEach((c, i) => ins.run(c.sleutel, c.naam, c.telt_als, c.trefwoorden, (i + 1) * 10));
  deelAllesIn(db);
}
