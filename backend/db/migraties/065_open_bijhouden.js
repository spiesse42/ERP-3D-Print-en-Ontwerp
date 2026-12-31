// Migratie 065 (31-12): ook bij gewone artikels (verpakkingstape, bubbelfolie,
// …) bijhouden hoeveel rollen/verpakkingen aangebroken zijn, zoals bij
// filament. Bestaande artikels worden op hun naam nagekeken en aangevinkt
// als ze er een rol of aangebroken verpakking van lijken (lijktOpenTeGaan).
import { lijktOpenTeGaan } from '../../domein/artikelen.js';
export const versie = 65;
export const naam = 'artikelen: aangebroken bijhouden';
export function up(db) {
  db.exec(`ALTER TABLE artikelen ADD COLUMN open_bijhouden INTEGER NOT NULL DEFAULT 0 CHECK (open_bijhouden IN (0,1))`);
  const zet = db.prepare('UPDATE artikelen SET open_bijhouden = 1 WHERE id = ?');
  for (const a of db.prepare(`SELECT id, naam FROM artikelen WHERE type = 'artikel'`).all()) {
    if (lijktOpenTeGaan(a.naam)) zet.run(a.id);
  }
}
