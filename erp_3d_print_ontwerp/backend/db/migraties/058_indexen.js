// Migratie 058 (24-12): ontbrekende indexen (nazicht): voorraadlijst en
// voorraadgeschiedenis per partij, filamentgebruik per artikel, pakbonregels.
export const versie = 58;
export const naam = 'extra indexen';
export function up(db) {
  db.exec(`CREATE INDEX IF NOT EXISTS idx_mutaties_partij ON voorraad_mutaties(partij_id, tijdstip);
    CREATE INDEX IF NOT EXISTS idx_regelmat_artikel ON dossier_regel_materialen(artikel_id);
    CREATE INDEX IF NOT EXISTS idx_opdrachtmat_artikel ON printopdracht_materialen(artikel_id);
    CREATE INDEX IF NOT EXISTS idx_leveringregels_levering ON levering_regels(levering_id);`);
}
