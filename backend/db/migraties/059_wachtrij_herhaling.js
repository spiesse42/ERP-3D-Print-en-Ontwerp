// Migratie 059 (24-12): inleeswachtrij probeert tijdelijke Gemini-fouten
// (overbelast, limiet, time-out) later automatisch opnieuw.
export const versie = 59;
export const naam = 'wachtrij: automatisch opnieuw proberen';
export function up(db) {
  db.exec(`ALTER TABLE inlees_wachtrij ADD COLUMN pogingen INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE inlees_wachtrij ADD COLUMN volgende_poging TEXT;`);
}
