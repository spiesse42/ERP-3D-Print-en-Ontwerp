// Statussen van een aankoop (afgeleid in de backend, domein/aankopen.js).
export const STATUS = {
  concept: ['b-neutral', 'Concept'],
  besteld: ['b-info', 'Besteld'],
  deels: ['b-warn', 'Deels ontvangen'],
  ontvangen: ['b-pos', 'Ontvangen'],
  afgesloten: ['b-neutral', 'Afgesloten (zonder voorraad)'],   // 23-12: oude factuur, voorraad al geteld
  geannuleerd: ['b-crit', 'Geannuleerd'],
};
export const STAPPEN = ['Concept', 'Besteld', 'Deels ontvangen', 'Ontvangen'];
export const STAP_INDEX = { concept: 0, besteld: 1, deels: 2, ontvangen: 3, afgesloten: 3 };

export function AankoopStatus({ status, zonderVoorraad = null }) {
  const [k, l] = STATUS[status] || STATUS.concept;
  // 31-12: afgesloten zonder "zonder voorraad" = enkel kosten (niets te ontvangen)
  return <span className={`badge ${k}`}>{status === 'afgesloten' && zonderVoorraad === false ? 'Afgesloten (enkel kosten)' : l}</span>;
}
