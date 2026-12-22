// Migratie 056 (23-12): vastgelegde voorraadlijsten per jaar (31/12) voor de
// boekhouder; Financiën rekent er de voorraadwijziging grondstoffen mee.
export const versie = 56;
export const naam = 'voorraadlijsten per jaar';
export function up(db) {
  db.exec(`CREATE TABLE voorraadlijsten (
    jaar          INTEGER PRIMARY KEY,
    datum         TEXT NOT NULL,
    open_pct      REAL NOT NULL DEFAULT 50,
    totaal        REAL NOT NULL,
    uitgesloten   TEXT,
    regels        TEXT NOT NULL,
    aangemaakt_op TEXT NOT NULL DEFAULT (datetime('now'))
  );`);
}
