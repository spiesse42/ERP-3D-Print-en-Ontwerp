// Migratie 050 (16-12): klantenmap op Google Drive (map "klanten" in
// Andere computers → 3D plezier). Het ERP zoekt of maakt de map van de
// klant en toont de bestanden erin als links op de klantenfiche.
export const versie = 50;
export const naam = 'klanten: Google Drive-map';
export function up(db) {
  db.exec(`ALTER TABLE klanten ADD COLUMN drive_map_id TEXT;
    ALTER TABLE klanten ADD COLUMN drive_map_url TEXT;`);
}
