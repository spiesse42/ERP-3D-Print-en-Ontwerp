// Fase van een dossier, AFGELEID uit gebeurtenissen met een datum
// (domeinmodel → "Statussen"). Nooit een los statusveld dat uit sync raakt.
// nieuw → offerte verstuurd → akkoord → in productie → klaar → deels
// geleverd → geleverd → afgerekend → betaald (of geannuleerd).
// `lever` = 'geen' | 'deels' | 'geleverd' | null (niets te leveren).
// `prod` = 'geen' | 'gepland' | 'productie' | 'klaar' | null (geen printregels) — stap 6b:
// 'gepland' zodra er printopdrachten zijn maar nog geen run (13-10), in
// productie zodra er een run gekoppeld is; klaar als elke printregel
// genoeg goede stuks heeft uit voltooide printopdrachten.
// `offerte` = de laatst verstuurde offerteversie (of null), `werkbon` = de
// werkbon van het dossier (of null).

export const FASES = {
  nieuw:       'Nieuw',
  offerte:     'Offerte verstuurd',
  akkoord:     'Akkoord',
  gepland:     'Klaar voor productie',   // 13-10: gestart, nog geen run gekoppeld
  productie:   'In productie',
  klaar:       'Klaar',
  afgerond:    'Afgerond',               // 13-10: eigen product / intern, alles geprint
  deels:       'Deels geleverd',
  geleverd:    'Geleverd',
  afgerekend:  'Afgerekend',
  betaald:     'Betaald',
  gratis:      'Gratis geleverd',
  geannuleerd: 'Geannuleerd',
  samengevoegd: 'Samengevoegd',
};
const VOOR_AFREKENING = ['nieuw', 'offerte', 'akkoord', 'gepland', 'productie', 'klaar', 'afgerond', 'deels', 'geleverd'];

export function faseVan(d, { offerte = null, lever = null, prod = null } = {}) {
  // samengevoegd in een ander dossier (29-09): ligt vast, niets meer te doen
  if (d.samengevoegd_op) return 'samengevoegd';
  if (d.geannuleerd_op) return 'geannuleerd';
  if (d.betaald_op) return 'betaald';
  if (d.gratis_op) return 'gratis';
  if (d.afgerekend_op) return 'afgerekend';
  if (lever === 'geleverd') return 'geleverd';
  if (lever === 'deels') return 'deels';
  // 13-10: eigen product / intern is af als alles geprint is (geen levering of afrekening)
  if (prod === 'klaar') return d.soort === 'klant' ? 'klaar' : 'afgerond';
  if (prod === 'productie') return 'productie';
  // 13-10: gestart (werkbon/printopdrachten klaar), maar nog geen run gekoppeld
  if (prod === 'gepland' || (d.gestart_op && prod === 'geen')) return 'gepland';
  if (offerte?.aanvaard_op) return 'akkoord';
  if (offerte?.verstuurd_op && !offerte.geweigerd_op) return 'offerte';
  return 'nieuw';
}

// De stappen in de statusbalk. Eigen producten en interne dossiers worden
// niet afgerekend en krijgen geen offerte.
export function stappenVan(d, { lever = null, prod = null } = {}) {
  const print = prod ? ['gepland', 'productie', 'klaar'] : [];
  const einde = d.gratis_op ? ['gratis'] : ['afgerekend', 'betaald'];
  return d.soort === 'klant' ? ['nieuw', 'offerte', 'akkoord', ...print, lever === 'deels' ? 'deels' : 'geleverd', ...einde]
    : ['nieuw', ...(prod ? ['gepland', 'productie', 'afgerond'] : [])];
}

// Welke acties nu toegelaten zijn; de backend controleert ze, de frontend
// toont enkel de knoppen die hier "true" zijn.
// 18-11: waarom afrekenen (nog) niet kan bij een digitaal ontwerp
export const WACHT_OP_BESTAND = 'Bezorg eerst het digitale bestand aan de klant ("Bestand mailen" of "Bestand bezorgd"). Daarna kan je afrekenen.';
export const wachtOpBestand = d => d?.soort === 'klant' && !!d.digitaal && !d.bezorgd_op;

export function actiesVan(d, { aantalRegels = 0, offerte = null, werkbon = null, verstuurdeOffertes = 0, lever = null, leveringen = 0, prod = null, printopdrachten = 0, digitaal = false } = {}) {
  const fase = faseVan(d, { offerte, lever, prod });
  const klant = d.soort === 'klant';
  const open = VOOR_AFREKENING.includes(fase);
  const wachtOpBestand = klant && digitaal && !d.bezorgd_op;
  return {
    bewerken: open,                                           // kop + regels
    // nieuwe offerte(versie); ook als er al geprint wordt zonder akkoord
    offerte: klant && (fase === 'nieuw' || fase === 'offerte' || ((fase === 'gepland' || fase === 'productie' || fase === 'klaar') && !offerte?.aanvaard_op)),
    werkbon: open && !werkbon,
    // Starten (25-09): werkbon (klant) + printopdrachten; eenmalig
    starten: open && !d.gestart_op && aantalRegels > 0 && (klant || prod != null),
    // zonder werkbon maakt afrekenen hem eerst zelf aan (25-09)
    // 18-11: digitaal ontwerp → pas na "bestand bezorgd"
    afrekenen: klant && open && aantalRegels > 0 && !wachtOpBestand,
    // gratis geleverd (25-09): klant betaalt niets; geen omzet, wel kost in Marges
    gratis: klant && open && aantalRegels > 0 && !wachtOpBestand,
    // 18-11: digitaal bestand bezorgen (mailen of met de hand aanduiden)
    bezorgen: klant && open && digitaal && !d.bezorgd_op,
    // 05-12: voorschot ingeven/aanpassen zolang er niet afgerekend is
    voorschot: klant && open,
    bezorgd_ongedaan: klant && open && digitaal && !!d.bezorgd_op,
    gratis_ongedaan: fase === 'gratis',
    betaald: fase === 'afgerekend',
    betaling_ongedaan: fase === 'betaald' && d.afgerekend_soort === 'factuur',
    afrekening_ongedaan: fase === 'afgerekend' || fase === 'betaald',
    annuleren: open && leveringen === 0,
    // andere open dossiers (zelfde klant en soort) hierin samenvoegen (29-09)
    samenvoegen: open,
    heropenen: fase === 'geannuleerd',
    verwijderen: (open || fase === 'geannuleerd') && verstuurdeOffertes === 0 && leveringen === 0 && printopdrachten === 0,
    // printopdracht plannen voor een printregel (Productie-tabblad); kan ook
    // na afrekenen (bv. betaald op de markt, nog te printen)
    printopdracht: fase !== 'geannuleerd' && fase !== 'samengevoegd',
    // leveren kan ook na afrekenen (bv. betaald op de markt, later geleverd)
    leveren: klant && fase !== 'geannuleerd' && fase !== 'samengevoegd' && (lever === 'geen' || lever === 'deels'),
  };
}
