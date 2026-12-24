// Migratie 063 (24-12): per artikel kiezen hoe het telt voor de voorraadlijst
// van de boekhouder: NULL = automatisch (volgens de aankoopcategorie),
// 'grondstof' = altijd op de lijst, 'inventaris' = nooit (enkel bijhouden).
export const versie = 63;
export const naam = 'artikelen: grondstof of inventaris';
export function up(db) {
  db.exec(`ALTER TABLE artikelen ADD COLUMN boekhouding TEXT CHECK (boekhouding IS NULL OR boekhouding IN ('grondstof','inventaris'))`);
}
