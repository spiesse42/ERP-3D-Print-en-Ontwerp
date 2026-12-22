import { useState } from 'react';
import { api } from '../lib/api.js';
import { useOmgeving } from '../schil/Omgeving.jsx';

// 23-12: ontbrekende aankoopprijs (incl. btw) meteen invullen: voor alle
// partijen zonder prijs van een artikel, of voor één partij.
export default function PrijsInvullen({ artikelId = null, partijId = null, waarde = '', label = 'Prijs incl. btw', onKlaar }) {
  const { melding } = useOmgeving();
  const [v, setV] = useState(waarde);
  const [bezig, setBezig] = useState(false);
  async function bewaar() {
    if (!String(v).trim()) return;
    setBezig(true);
    try {
      if (partijId) await api.put(`/voorraad/partijen/${partijId}/prijs`, { prijs: v });
      else { const r = await api.put(`/voorraad/artikelen/${artikelId}/prijs-aanvullen`, { prijs: v }); melding(`Prijs ingevuld bij ${r.aangevuld} partij${r.aangevuld === 1 ? '' : 'en'}.`); }
      await onKlaar?.();
    } catch (e) { melding(e.message, 'fout'); }
    setBezig(false);
  }
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
      <span className="unit" style={{ width: 120 }}><input className="inp num" inputMode="decimal" aria-label={label} placeholder="€ per stuk/rol" value={v}
        onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') bewaar(); }} /></span>
      <button type="button" className="btn klein" disabled={bezig || !String(v).trim()} onClick={bewaar}>Bewaren</button>
    </span>
  );
}
