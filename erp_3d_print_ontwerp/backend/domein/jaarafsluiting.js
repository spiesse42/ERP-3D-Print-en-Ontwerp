// ═══════════════════════════════════════════════════════════════════════
// JAARAFSLUITING (31-12): één overzicht van wat er rond de jaarwissel moet
// gebeuren, met per stap of het voor het gekozen jaar al gedaan is.
// ═══════════════════════════════════════════════════════════════════════
// Het ERP schakelt zelf over naar het nieuwe jaar (nummering per jaar,
// financiën op datum); deze stappen doe je zelf:
//   1. telling      voorraad geteld in december (of later)
//   2. controle     controlelijst van het startoverzicht afgewerkt
//   3. ingedeeld    alle aankoopregels van het jaar hebben een categorie
//   4. voorraadlijst  voorraadlijst 31/12 vastgelegd (en niet ouder dan de telling)
//   5. nummering    begin januari: volgende nummer bonnetjes/facturen nagekeken
//                   tegen Accountable (enkel zelf af te vinken)
import { startoverzicht } from './startoverzicht.js';
import { leesVastgelegd } from './voorraadlijst.js';
import { overzicht as nummeringOverzicht } from './nummering.js';
import { DomeinFout } from './hulp.js';

export const TELLING_SLEUTEL = 'laatste_telling_op';
const NUMMERING_SLEUTEL = jaar => `jaarafsluiting_${jaar}_nummering`;
const be = d => String(d || '').slice(0, 10).split('-').reverse().join('/');   // 2026-12-31 → 31/12/2026
const instelling = (db, s) => db.prepare('SELECT waarde FROM instellingen WHERE sleutel = ?').get(s)?.waarde || null;
const zetInstelling = (db, s, w) => db.prepare(`INSERT INTO instellingen (sleutel, waarde) VALUES (?, ?)
  ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde`).run(s, w);

// Door "Telling verwerken" opgeroepen (ook als niets afweek: geteld is geteld).
export function markeerTelling(db) { zetInstelling(db, TELLING_SLEUTEL, new Date().toISOString().slice(0, 10)); }

// In december gaat het over dit jaar, daarna over het vorige.
export function standaardJaar(nu = new Date()) { return nu.getMonth() === 11 ? nu.getFullYear() : nu.getFullYear() - 1; }

function laatsteTelling(db) {
  const zelf = instelling(db, TELLING_SLEUTEL);
  // tellingen van vóór deze pagina: correcties met de standaardnotitie
  const mut = db.prepare(`SELECT MAX(date(tijdstip)) d FROM voorraad_mutaties WHERE reden = 'correctie' AND notitie LIKE 'Voorraadtelling%'`).get().d;
  return [zelf, mut].filter(Boolean).sort().at(-1) || null;
}

export function jaarafsluiting(db, jaar) {
  const j = Number(jaar) || standaardJaar();
  if (j < 2000 || j > 2100) throw new DomeinFout('Ongeldig jaar');
  const stappen = [];

  const telling = laatsteTelling(db);
  stappen.push({ id: 'telling', titel: 'Voorraad tellen', klaar: !!telling && telling >= `${j}-12-01`,
    tekst: telling ? `Laatste telling: ${be(telling)}.` : 'Nog geen telling verwerkt.',
    uitleg: 'Tel filament én artikels (ook de open rollen) in de Voorraadtelling en kies "Telling verwerken".', naar: '/voorraad/telling', knop: 'Naar de voorraadtelling' });

  const s = startoverzicht(db, { datum: `${j}-12-31` });
  const kost = s.controles.gekocht_niet_in_voorraad.length;
  stappen.push({ id: 'controle', titel: 'Controlelijst afwerken', klaar: s.klaar,
    tekst: s.klaar ? 'Alles nagekeken.' : `Nog ${s.nog_te_doen} na te kijken (geen prijs, verdachte prijs of zonder post).`,
    info: kost ? `${kost} regel${kost === 1 ? '' : 's'} gekocht als kost in een voorraadpost (ter info).` : null,
    uitleg: 'Elk artikel een prijs en een post, zodat de voorraadlijst klopt.', naar: '/voorraad/start', knop: 'Naar het startoverzicht' });

  const niet = db.prepare(`SELECT COUNT(*) n FROM aankoop_regels r JOIN aankopen a ON a.id = r.aankoop_id
    WHERE r.categorie_id IS NULL AND a.besteld_op IS NOT NULL AND a.geannuleerd_op IS NULL AND substr(a.datum, 1, 4) = ?`).get(String(j)).n;
  stappen.push({ id: 'ingedeeld', titel: 'Aankopen indelen', klaar: niet === 0,
    tekst: niet === 0 ? `Alle aankoopregels van ${j} hebben een categorie.` : `${niet} aankoopregel${niet === 1 ? '' : 's'} van ${j} zonder categorie.`,
    uitleg: 'Elke regel in een categorie (voorraad, kost, investering, privé): nodig voor Financiën en de voorraadlijst.', naar: '/inkoop/indelen', knop: 'Naar Inkoop → Indelen' });

  const v = leesVastgelegd(db, j);
  const verouderd = !!v && !!telling && telling > String(v.aangemaakt_op || '').slice(0, 10);
  stappen.push({ id: 'voorraadlijst', titel: `Voorraadlijst 31/12/${j} vastleggen`, klaar: !!v && !verouderd,
    tekst: !v ? 'Nog niet vastgelegd.' : verouderd ? `Vastgelegd op ${be(v.aangemaakt_op)}, maar daarna nog geteld: leg ze opnieuw vast.` : `Vastgelegd op ${be(v.aangemaakt_op)}: € ${String(v.totaal.toFixed(2)).replace('.', ',')}.`,
    uitleg: `Voor je boekhoudster, en meteen de beginvoorraad van ${j + 1}.`, naar: '/voorraad/voorraadlijst', knop: 'Naar de voorraadlijst' });

  const volgend = j + 1;
  const nagekeken = instelling(db, NUMMERING_SLEUTEL(volgend));
  const reeksen = nummeringOverzicht(db, volgend).filter(r => ['BON', 'KB', 'FAC'].includes(r.reeks)).map(r => ({ reeks: r.reeks, naam: r.naam, voorbeeld: r.voorbeeld }));
  stappen.push({ id: 'nummering', titel: `Nummering ${volgend} nakijken`, klaar: !!nagekeken, afvinkbaar: true,
    tekst: nagekeken ? `Nagekeken op ${be(nagekeken)}.` : `Begin januari: klopt het volgende nummer met wat Accountable in ${volgend} gebruikt?`,
    reeksen, uitleg: `De nummering begint vanzelf opnieuw bij 1 in ${volgend}. Wijkt Accountable af, zet het recht in Instellingen → Nummering.`, naar: '/instellingen/nummering', knop: 'Naar de nummering' });

  return { jaar: j, standaard: standaardJaar(), stappen, klaar: stappen.every(x => x.klaar) };
}

export function vinkNummeringAf(db, jaar, aan = true) {
  const j = Number(jaar);
  if (!Number.isInteger(j)) throw new DomeinFout('Ongeldig jaar');
  if (aan) zetInstelling(db, NUMMERING_SLEUTEL(j + 1), new Date().toISOString().slice(0, 10));
  else db.prepare('DELETE FROM instellingen WHERE sleutel = ?').run(NUMMERING_SLEUTEL(j + 1));
}
