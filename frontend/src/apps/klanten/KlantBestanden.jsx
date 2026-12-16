import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { datumTijd } from '../../lib/formaat.js';

// 16-12: de klantenmap op Google Drive (klanten → <klant>) met de bestanden
// als links. Wat je via de Verkenner in de map zet, staat hier na de sync.
const grootte = b => (b == null ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} kB` : `${(b / 1048576).toFixed(1).replace('.', ',')} MB`);

function Items({ items, diepte = 0 }) {
  if (!items?.length) return diepte ? null : <p className="sub">De map is nog leeg.</p>;
  const lijst = [...items].sort((a, b) => (a.soort === b.soort ? a.naam.localeCompare(b.naam, 'nl') : a.soort === 'map' ? -1 : 1));
  return (
    <ul className="drivelijst" style={{ paddingLeft: diepte ? 18 : 0 }}>
      {lijst.map((x, i) => (
        <li key={i}>
          <a href={x.url} target="_blank" rel="noreferrer">{x.soort === 'map' ? '📁 ' : '📄 '}{x.naam}</a>
          <span className="sub"> {x.soort === 'bestand' ? `${grootte(x.grootte)} · ` : ''}{datumTijd(x.gewijzigd)}</span>
          {x.soort === 'map' && <Items items={x.items} diepte={diepte + 1} />}
        </li>
      ))}
    </ul>
  );
}

export default function KlantBestanden({ klantId }) {
  const { melding, bevestig } = useOmgeving();
  const [d, setD] = useState(null);
  const [fout, setFout] = useState(null);
  const [bezig, setBezig] = useState(false);
  const [link, setLink] = useState(null);
  const laad = useCallback(async () => {
    setFout(null); setBezig(true);
    try { setD(await api.get(`/klanten/${klantId}/drive`)); } catch (e) { setFout(e.message); }
    setBezig(false);
  }, [klantId]);
  useEffect(() => { laad(); }, [laad]);
  async function koppel(body, tekst) {
    setBezig(true);
    try { const r = await api.post(`/klanten/${klantId}/drive`, body); setD(r); setLink(null); melding(r.map ? tekst(r.map) : 'Geen map gevonden.'); } catch (e) { melding(e.message, 'fout'); }
    setBezig(false);
  }
  if (fout) return <div><p className="note">{fout}</p><button type="button" className="btn" onClick={laad}>Opnieuw proberen</button></div>;
  if (!d) return <p className="sub">Map op Google Drive opzoeken…</p>;
  if (!d.ingesteld) return <p className="note">Google Drive is nog niet gekoppeld. Volg de stappen in <span className="mono">tools/drive/LEESMIJ.md</span> (script in je Google-account, daarna de add-on-opties drive_script_url en drive_sleutel).</p>;
  return (
    <div>
      {d.map ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
          <span>Map: <a href={d.map.url} target="_blank" rel="noreferrer"><b>{d.map.naam}</b> ↗</a></span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn klein" disabled={bezig} onClick={laad}>{bezig ? 'Laden…' : 'Vernieuwen'}</button>
          <button type="button" className="btn klein ghost" disabled={bezig} onClick={async () => {
            if (!await bevestig({ titel: 'Map ontkoppelen', tekst: `De koppeling met "${d.map.naam}" weghalen? De map en de bestanden op Google Drive blijven bestaan.`, bevestigLabel: 'Ontkoppelen' })) return;
            try { await api.delete(`/klanten/${klantId}/drive`); setD({ ...d, map: null, items: [] }); } catch (e) { melding(e.message, 'fout'); }
          }}>Andere map…</button>
        </div>
      ) : (
        <div>
          <p style={{ marginTop: 0 }}>{d.weg ? 'De gekoppelde map bestaat niet meer (verwijderd of in de prullenbak). ' : ''}Geen map gevonden voor <b>{d.naam}</b> in <i>klanten</i>.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn primary" disabled={bezig} onClick={() => koppel({ maak: true }, m => (m.nieuw ? `Map "${m.naam}" aangemaakt.` : `Gekoppeld aan bestaande map "${m.naam}".`))}>Map aanmaken</button>
            <button type="button" className="btn" disabled={bezig} onClick={() => setLink('')}>Bestaande map koppelen…</button>
          </div>
          {link != null && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input className="inp" autoFocus placeholder="Link van de map (adresbalk van Google Drive)" value={link} onChange={e => setLink(e.target.value)} aria-label="Link van de map" />
              <button type="button" className="btn primary" disabled={bezig || !link.trim()} onClick={() => koppel({ link }, m => `Gekoppeld aan "${m.naam}".`)}>Koppelen</button>
            </div>
          )}
        </div>
      )}
      {d.map && <Items items={d.items} />}
    </div>
  );
}
