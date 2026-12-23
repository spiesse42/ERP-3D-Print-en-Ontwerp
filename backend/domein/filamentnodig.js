// ═══════════════════════════════════════════════════════════════════════
// FILAMENT NODIG VOOR DE OPEN PRINTOPDRACHTEN (24-12)
// ═══════════════════════════════════════════════════════════════════════
// Per filament (artikel): hoeveel gram de open printopdrachten nog vragen
// tegenover wat er op voorraad ligt. Zo zie je vóór het printen dat een
// kleur op raakt, i.p.v. halverwege een plaat.
// - nodig: filament van de printregel (dossier) of van de losse opdracht;
//   filament van de klant telt niet mee, een prijsgroep (nog geen kleur) ook niet
// - beschikbaar: volle rollen × rolgewicht + open rollen voor de helft
//   (hoeveel er nog op een open rol zit, weet het ERP niet precies)
// - besteld: wat nog moet binnenkomen (telt mee, apart getoond)
const OPEN_ROL = 0.5;

export function filamentNodig(db) {
  const rijen = db.prepare(`
    SELECT o.id AS opdracht_id, m.artikel_id, m.gram FROM printopdrachten o
      JOIN dossier_regels r ON r.id = o.dossier_regel_id JOIN dossier_regel_materialen m ON m.regel_id = r.id
      WHERE o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL AND m.artikel_id IS NOT NULL AND COALESCE(r.filament_klant, 0) = 0
    UNION ALL
    SELECT o.id, m.artikel_id, m.gram FROM printopdrachten o JOIN printopdracht_materialen m ON m.printopdracht_id = o.id
      WHERE o.dossier_regel_id IS NULL AND o.voltooid_op IS NULL AND o.geannuleerd_op IS NULL AND m.artikel_id IS NOT NULL`).all();
  const per = new Map();
  for (const r of rijen) {
    const x = per.get(r.artikel_id) || { artikel_id: r.artikel_id, nodig_g: 0, opdrachten: new Set() };
    x.nodig_g += Number(r.gram) || 0; x.opdrachten.add(r.opdracht_id);
    per.set(r.artikel_id, x);
  }
  if (!per.size) return new Map();
  const info = db.prepare(`SELECT a.id, a.type, COALESCE(a.rol_g, ft.rolgewicht_g, 1000) AS rol_g, COALESCE(a.rollen_open, 0) AS rollen_open,
      fm.naam AS merk, fmat.naam AS materiaal, k.naam AS kleur,
      (SELECT COALESCE(SUM(aantal_resterend), 0) FROM voorraad_partijen p WHERE p.artikel_id = a.id) AS voorraad,
      (SELECT COALESCE(SUM(MAX(ar.aantal - COALESCE((SELECT SUM(p2.aantal_ontvangen) FROM voorraad_partijen p2 WHERE p2.aankoop_regel_id = ar.id), 0), 0)), 0)
        FROM aankoop_regels ar JOIN aankopen ak ON ak.id = ar.aankoop_id
        WHERE ar.artikel_id = a.id AND ak.besteld_op IS NOT NULL AND ak.geannuleerd_op IS NULL AND ak.zonder_voorraad = 0) AS besteld
    FROM artikelen a LEFT JOIN filament_types ft ON ft.id = a.filament_type_id LEFT JOIN filament_merken fm ON fm.id = ft.merk_id
    LEFT JOIN filament_materialen fmat ON fmat.id = ft.materiaal_id LEFT JOIN filament_kleuren k ON k.id = a.kleur_id WHERE a.id = ?`);
  const uit = new Map();
  for (const x of per.values()) {
    const a = info.get(x.artikel_id);
    if (!a || a.type !== 'filament') continue;
    const open = Math.min(a.rollen_open, a.voorraad);
    const beschikbaar = Math.max(a.voorraad - open, 0) * a.rol_g + open * a.rol_g * OPEN_ROL;
    const nodig = Math.round(x.nodig_g);
    const tekort = Math.max(Math.round(nodig - beschikbaar), 0);
    uit.set(x.artikel_id, { artikel_id: x.artikel_id, naam: `${a.merk} ${a.materiaal} · ${a.kleur}`, nodig_g: nodig,
      beschikbaar_g: Math.round(beschikbaar), tekort_g: tekort, besteld_rollen: a.besteld, rol_g: a.rol_g,
      rollen_bij: tekort > 0 ? Math.ceil(tekort / a.rol_g) : 0, opdrachten: [...x.opdrachten] });
  }
  return uit;
}
// Enkel de filamenten die tekortkomen, grootste tekort eerst.
export function filamentTekorten(db) {
  return [...filamentNodig(db).values()].filter(x => x.tekort_g > 0).sort((a, b) => b.tekort_g - a.tekort_g);
}
