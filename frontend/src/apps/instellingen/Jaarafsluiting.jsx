import { useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { Laden, Fout } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';

// 31-12: Jaarafsluiting. Het ERP schakelt zelf over naar het nieuwe jaar
// (nummering per jaar, financiën op datum); hier zie je welke stappen je zelf
// nog moet doen voor het gekozen jaar, met een knop naar de juiste plek.
export default function Jaarafsluiting() {
  const [jaar, setJaar] = useState(null);
  const { data, fout, laden, setData } = useData(`/instellingen/jaarafsluiting${jaar ? `?jaar=${jaar}` : ''}`);
  const { melding } = useOmgeving();
  if (fout) return <Fout tekst={fout} />;
  if (!data) return laden ? <Laden /> : null;
  const gedaan = data.stappen.filter(s => s.klaar).length;
  const jaren = [data.standaard, data.standaard - 1, data.standaard - 2];

  const vinkAf = async aan => {
    try { setData(await api.post(`/instellingen/jaarafsluiting/${data.jaar}/nummering`, { nagekeken: aan })); melding(aan ? 'Nummering afgevinkt.' : 'Terug op "na te kijken".'); } catch (e) { melding(e.message, 'fout'); }
  };

  return (
    <div className="panel">
      <h3 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        Jaarafsluiting
        <select className="inp" aria-label="Jaar" style={{ width: 'auto' }} value={data.jaar} onChange={e => setJaar(Number(e.target.value))}>
          {jaren.map(j => <option key={j} value={j}>{j} → {j + 1}</option>)}
        </select>
        <span className={`badge ${data.klaar ? 'b-pos' : 'b-warn'}`}>{data.klaar ? 'Klaar' : `${gedaan} / ${data.stappen.length}`}</span>
      </h3>
      <div className="pbody">
        <p className="sub" style={{ marginTop: 0 }}>
          Het ERP begint vanzelf aan {data.jaar + 1}: de nummering start opnieuw bij 1 en Financiën werkt per jaar. Deze stappen doe je zelf, bij voorkeur in deze volgorde.
        </p>
        <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {data.stappen.map((s, i) => (
            <li key={s.id} className="panel" style={{ margin: 0 }}>
              <div className="pbody" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <span className={`badge ${s.klaar ? 'b-pos' : 'b-warn'}`} style={{ minWidth: 28, textAlign: 'center' }} aria-label={s.klaar ? 'Gedaan' : 'Nog te doen'}>{s.klaar ? '✓' : i + 1}</span>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <b>{s.titel}</b>
                  <div>{s.tekst}</div>
                  {s.info && <div className="sub">{s.info}</div>}
                  {s.reeksen?.length > 0 && <div className="sub">Volgende nummers: {s.reeksen.map(r => `${r.naam} ${r.voorbeeld.replace(`${r.naam} `, '')}`).join(' · ')}</div>}
                  <div className="sub" style={{ marginTop: 4 }}>{s.uitleg}</div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Link naar={s.naar} className={`btn klein${!s.klaar ? ' primary' : ''}`}>{s.knop}</Link>
                  {s.afvinkbaar && (s.klaar
                    ? <button type="button" className="btn klein" onClick={() => vinkAf(false)}>Toch nog nakijken</button>
                    : <button type="button" className="btn klein" onClick={() => vinkAf(true)}>Nagekeken</button>)}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
