// 24-12: volgorde van de facturen in de wachtrij (Facturen in bulk), ook
// gebruikt om in het nakijkscherm naar de vorige/volgende te bladeren.
export const groep = j => (j.status === 'wacht' || j.status === 'bezig' ? 'bezig' : j.status === 'fout' ? 'fout' : j.uitkomst || 'nieuw');
export const VOLGORDE = ['aanwezig_verschil', 'mogelijk_dubbel', 'dubbel_wachtrij', 'nieuw', 'bij_bestelling', 'bestelbon', 'aanwezig_ok', 'fout', 'bezig'];
export const sorteer = (lijst, filter = null) => lijst.filter(j => !filter || groep(j) === filter)
  .sort((a, b) => VOLGORDE.indexOf(groep(a)) - VOLGORDE.indexOf(groep(b)) || a.id - b.id);
// enkel wat je kan openen (gelezen, nog niet afgehandeld)
export const naTeKijken = (lijst, filter = null) => sorteer(lijst, filter).filter(j => j.status === 'klaar');
