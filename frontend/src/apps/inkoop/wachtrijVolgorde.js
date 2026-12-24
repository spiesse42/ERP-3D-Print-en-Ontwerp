// 24-12: volgorde en filters van de facturen in de wachtrij (Facturen in bulk),
// ook gebruikt om in het nakijkscherm naar de vorige/volgende te bladeren
// (zelfde filters en sortering als in de lijst).
export const groep = j => (j.status === 'wacht' || j.status === 'bezig' ? 'bezig' : j.status === 'fout' ? 'fout' : j.uitkomst || 'nieuw');
export const VOLGORDE = ['aanwezig_verschil', 'mogelijk_dubbel', 'dubbel_wachtrij', 'nieuw', 'bij_bestelling', 'bestelbon', 'aanwezig_ok', 'fout', 'bezig'];

// Bestandsnaam van een Accountable-export: "20261023_NV Supra - Center_762.pdf"
const UIT_NAAM = /^(\d{4})(\d{2})(\d{2})_(.+)_[^_]+\.[a-z0-9]+$/i;
// leverancier: gelezen, anders uit de bestandsnaam (zolang hij nog gelezen wordt of niet gelukt is)
export const leverancierVan = j => j.samenvatting?.leverancier || (j.bestandsnaam.match(UIT_NAAM)?.[4] ?? null) || 'Onbekend';
export const datumVan = j => j.samenvatting?.datum || (() => { const m = j.bestandsnaam.match(UIT_NAAM); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; })();
const levSleutel = n => String(n || '').toLowerCase().replace(/\b(b\.?v\.?|n\.?v\.?|bvba|gmbh|ltd|limited|inc|pbc|sas|s\.?a\.?)\b/g, '').replace(/[^a-z0-9]/g, '') || 'onbekend';
export const zelfdeLeverancier = (j, naam) => levSleutel(leverancierVan(j)) === levSleutel(naam);

// kenmerken om op te filteren
export const KENMERKEN = [
  ['verschil', 'Regels ≠ totaal', j => j.samenvatting?.klopt === false],
  ['geen_btw', 'Geen btw', j => !!j.samenvatting?.geen_btw],
  ['munt', 'Vreemde munt', j => !!j.samenvatting?.munt],
  ['creditnota', 'Creditnota', j => !!j.samenvatting?.creditnota],
  ['korting', 'Met korting', j => j.samenvatting?.korting != null],
  ['nieuwe_cat', 'Nieuwe categorie', j => j.samenvatting?.nieuwe_categorieen?.length > 0],
  ['zonder_cat', 'Zonder categorie', j => j.samenvatting?.niet_ingedeeld > 0],
  ['inboekbaar', 'In één klik in te boeken', j => j.status === 'klaar' && j.uitkomst === 'nieuw' && !!j.samenvatting?.inboekbaar],
  ['keuze', 'Vraagt een keuze', j => j.status === 'klaar' && j.uitkomst === 'nieuw' && !j.samenvatting?.inboekbaar],
];
export const SORTERING = [['standaard', 'Op uitkomst'], ['datum', 'Op datum'], ['leverancier', 'Op leverancier'], ['bedrag', 'Op bedrag']];

// f: { groep, lev, kenmerk, maand, sort }
export function filterWachtrij(lijst, f = {}) {
  const k = KENMERKEN.find(([s]) => s === f.kenmerk)?.[2];
  const uit = lijst.filter(j => (!f.groep || groep(j) === f.groep) && (!f.lev || zelfdeLeverancier(j, f.lev))
    && (!k || k(j)) && (!f.maand || String(datumVan(j) || '').startsWith(f.maand)));
  const standaard = (a, b) => VOLGORDE.indexOf(groep(a)) - VOLGORDE.indexOf(groep(b)) || a.id - b.id;
  const sorteer = {
    datum: (a, b) => String(datumVan(a) || '9').localeCompare(String(datumVan(b) || '9')) || a.id - b.id,
    leverancier: (a, b) => leverancierVan(a).localeCompare(leverancierVan(b), 'nl', { sensitivity: 'base' }) || String(datumVan(a) || '').localeCompare(String(datumVan(b) || '')) || a.id - b.id,
    bedrag: (a, b) => (b.samenvatting?.totaal ?? -1) - (a.samenvatting?.totaal ?? -1) || a.id - b.id,
  }[f.sort] || standaard;
  return uit.sort(sorteer);
}
export const sorteer = (lijst, groepFilter = null) => filterWachtrij(lijst, { groep: groepFilter });
// enkel wat je kan openen (gelezen, nog niet afgehandeld)
export const naTeKijken = (lijst, f = {}) => filterWachtrij(lijst, typeof f === 'string' || f === null ? { groep: f } : f).filter(j => j.status === 'klaar');
// filters ↔ zoekparameters (lijst → nakijkscherm en terug)
export const FILTER_SLEUTELS = ['groep', 'lev', 'kenmerk', 'maand', 'sort'];
export const naarQuery = f => FILTER_SLEUTELS.filter(k => f[k]).map(k => `&${k}=${encodeURIComponent(f[k])}`).join('');
export const uitParams = p => Object.fromEntries(FILTER_SLEUTELS.map(k => [k, p.get(k) || null]).concat(p.get('filter') ? [['groep', p.get('filter')]] : []));
