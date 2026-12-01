// Migratie 048 (01-12): filament aangeleverd door de klant, per printregel.
// Filament blijft gekozen (kleur, gram: voor de printopdracht en de offerte),
// maar kost niets: niet in de prijs en niet in de productiekost (marges).
export const versie = 48;
export const naam = 'dossierregels: filament van de klant';
export function up(db) {
  db.exec('ALTER TABLE dossier_regels ADD COLUMN filament_klant INTEGER NOT NULL DEFAULT 0;');
}
