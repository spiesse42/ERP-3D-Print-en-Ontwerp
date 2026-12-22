// Migratie 051 (22-12): filamentcatalogus volgens merk · materiaal · soort
// (zoals 3dfilamentprofiles.com: PLA + Matte) en kleuren als
// "Nederlands (officiële naam)". De samengestelde naam blijft in `naam`
// (alle bestaande schermen en berekeningen werken daarmee); de delen staan
// apart om te bewerken. Leeg = nog niet nagekeken (scherm doet een voorstel).
export const versie = 51;
export const naam = 'filamentcatalogus: materiaal/soort, kleur basis/officieel';
export function up(db) {
  db.exec(`ALTER TABLE filament_materialen ADD COLUMN basis TEXT;
    ALTER TABLE filament_materialen ADD COLUMN soort TEXT;
    ALTER TABLE filament_kleuren ADD COLUMN basis TEXT;
    ALTER TABLE filament_kleuren ADD COLUMN officieel TEXT;`);
  // merk dat David in voorraad heeft maar nog niet in de lijst stond
  if (!db.prepare(`SELECT 1 FROM filament_merken WHERE naam = '123-3D' COLLATE NOCASE`).get()) db.prepare(`INSERT INTO filament_merken (naam) VALUES ('123-3D')`).run();
}
