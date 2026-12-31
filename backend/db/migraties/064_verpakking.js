// Migratie 064 (31-12): verpakkingsgrootte. Een artikel kan per verpakking
// gekocht worden (bv. "doos met 100 sleutelringen"): de aankoopregel blijft in
// verpakkingen (zoals op de factuur: 3 dozen à € 4), de voorraad telt in stuks
// (300). aankoop_regels.per_verpakking legt de omrekening per regel vast (NULL
// = 1), zodat een latere wijziging van het artikel oude ontvangsten niet raakt.
// Triggers vullen ze in bij een nieuwe regel of een ander artikel (zolang er
// niets van ontvangen is). Let op: een migratie die aankoop_regels herbouwt,
// moet deze triggers opnieuw aanmaken.
export const versie = 64;
export const naam = 'verpakkingsgrootte per artikel';
export const TRIGGERS = `
  CREATE TRIGGER IF NOT EXISTS ar_verpakking_ins AFTER INSERT ON aankoop_regels
    WHEN NEW.artikel_id IS NOT NULL AND NEW.per_verpakking IS NULL
  BEGIN
    UPDATE aankoop_regels SET per_verpakking = (SELECT stuks_per_verpakking FROM artikelen WHERE id = NEW.artikel_id) WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS ar_verpakking_upd AFTER UPDATE OF artikel_id ON aankoop_regels
    WHEN NEW.artikel_id IS NOT OLD.artikel_id AND NOT EXISTS (SELECT 1 FROM voorraad_partijen WHERE aankoop_regel_id = NEW.id)
  BEGIN
    UPDATE aankoop_regels SET per_verpakking = (SELECT stuks_per_verpakking FROM artikelen WHERE id = NEW.artikel_id) WHERE id = NEW.id;
  END;`;
export function up(db) {
  db.exec(`ALTER TABLE artikelen ADD COLUMN stuks_per_verpakking REAL CHECK (stuks_per_verpakking IS NULL OR stuks_per_verpakking > 0);
    ALTER TABLE aankoop_regels ADD COLUMN per_verpakking REAL CHECK (per_verpakking IS NULL OR per_verpakking > 0);`);
  db.exec(TRIGGERS);
}
