// Migratie 053 (23-12): niet "een rol open" (ja/nee) maar HOEVEEL rollen
// open / in gebruik zijn (bv. 5 in stock, 2 open). rol_open_op = sinds
// wanneer er rollen open zijn.
export const versie = 53;
export const naam = 'artikelen: aantal rollen open';
export function up(db) {
  db.exec(`ALTER TABLE artikelen ADD COLUMN rollen_open INTEGER NOT NULL DEFAULT 0 CHECK (rollen_open >= 0);
    UPDATE artikelen SET rollen_open = 1 WHERE rol_open_op IS NOT NULL;`);
}
