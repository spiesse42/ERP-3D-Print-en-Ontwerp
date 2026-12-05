// Migratie 049 (05-12): voorschot per dossier (bedrag, datum, hoe betaald).
// Wordt getoond in het dossier en bij het afrekenen; op de factuur van het
// ERP: voorschot afgetrokken, "nog te betalen" (ook in de betaal-QR).
export const versie = 49;
export const naam = 'dossiers: voorschot';
export function up(db) {
  db.exec(`ALTER TABLE dossiers ADD COLUMN voorschot_bedrag REAL;
    ALTER TABLE dossiers ADD COLUMN voorschot_op TEXT;
    ALTER TABLE dossiers ADD COLUMN voorschot_hoe TEXT;`);
}
