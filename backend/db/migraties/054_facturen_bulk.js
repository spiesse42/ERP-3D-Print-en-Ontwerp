// Migratie 054 (23-12): oude aankoopfacturen opnieuw inlezen.
// - aankopen.zonder_voorraad: historische factuur, voorraad al geteld → geen
//   ontvangst, telt niet als "besteld" (status "afgesloten")
// - inlees_wachtrij: meerdere facturen tegelijk, gelezen in de achtergrond
export const versie = 54;
export const naam = 'aankopen zonder voorraad + inleeswachtrij';
export function up(db) {
  db.exec(`ALTER TABLE aankopen ADD COLUMN zonder_voorraad INTEGER NOT NULL DEFAULT 0 CHECK (zonder_voorraad IN (0,1));
    CREATE TABLE inlees_wachtrij (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      token          TEXT NOT NULL UNIQUE,
      bestandsnaam   TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'wacht' CHECK (status IN ('wacht','bezig','klaar','fout','afgehandeld')),
      uitkomst       TEXT,
      samenvatting   TEXT,
      fout           TEXT,
      aankoop_id     INTEGER REFERENCES aankopen(id) ON DELETE SET NULL,
      aangemaakt_op  TEXT NOT NULL DEFAULT (datetime('now')),
      gelezen_op     TEXT,
      afgehandeld_op TEXT
    );`);
}
