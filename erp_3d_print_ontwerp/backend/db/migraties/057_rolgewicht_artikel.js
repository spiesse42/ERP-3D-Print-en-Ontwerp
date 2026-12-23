// Migratie 057 (23-12): rolgewicht per filamentartikel (bv. CaiLab-rolletjes
// van 200 g naast rollen van 1 kg in dezelfde prijsgroep). Leeg = het
// rolgewicht van de prijsgroep. Dezelfde kleur mag nu als 1 kg én als 200 g.
export const versie = 57;
export const naam = 'artikelen: eigen rolgewicht';
export function up(db) {
  db.exec(`ALTER TABLE artikelen ADD COLUMN rol_g REAL CHECK (rol_g IS NULL OR rol_g > 0);
    DROP INDEX IF EXISTS uq_artikelen_filament;
    CREATE UNIQUE INDEX uq_artikelen_filament ON artikelen(filament_type_id, kleur_id, COALESCE(rol_g, 0)) WHERE type = 'filament';`);
}
