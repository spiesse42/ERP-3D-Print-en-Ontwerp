// 24-12: waarschuwing bij een open printopdracht als het filament niet
// volstaat voor alle open opdrachten samen (open rollen voor de helft geteld).
const kg = g => (g >= 1000 ? `${(g / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 1 })} kg` : `${g} g`);
export default function FilamentTekort({ o }) {
  const lijst = o?.filament_tekort || [];
  if (!lijst.length) return null;
  const tekst = lijst.map(x => `${x.naam}: ${kg(x.nodig_g)} nodig voor alle open opdrachten, ± ${kg(x.beschikbaar_g)} op voorraad${x.besteld_rollen ? ` (${x.besteld_rollen} rol${x.besteld_rollen === 1 ? '' : 'len'} besteld)` : ''}`).join('\n');
  return <span className="badge b-warn" style={{ marginLeft: 6 }} title={tekst}>{lijst.length === 1 ? `te weinig ${lijst[0].naam.split(' · ').pop()}` : `te weinig filament (${lijst.length})`}</span>;
}
