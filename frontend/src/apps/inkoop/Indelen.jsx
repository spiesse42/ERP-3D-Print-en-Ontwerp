// 24-12: Inkoop → Indelen. Elke aankoopregel krijgt een categorie. Filter op
// "niet ingedeeld", leverancier of categorie; kies per regel of voor
// meerdere regels tegelijk. Wat je kiest, onthoudt het ERP voor later.
import { useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Chip, Laden, Fout } from '../../schil/Weergaven.jsx';
import { euro, datum } from '../../lib/formaat.js';
import { Link } from '../../schil/Schil.jsx';
import AankoopCategorie, { teltLabel } from '../../components/AankoopCategorie.jsx';

export default function Indelen() {
  const [jaar, setJaar] = useState('');
  const { data, fout, laden, herlaad } = useData(`/inkoop/categorieen/regels${jaar ? `?jaar=${jaar}` : ''}`);
  const { melding } = useOmgeving();
  const [zoek, setZoek] = useState('');
  const [filter, setFilter] = useState('leeg');   // 'leeg' | 'alle' | categorie-id
  const [kies, setKies] = useState({});
  const [bulk, setBulk] = useState({ categorie_id: null, nieuw: null });
  const regels = useMemo(() => data?.regels || [], [data]);
  const cats = useMemo(() => data?.categorieen || [], [data]);
  const catNaam = useMemo(() => new Map(cats.map(c => [c.id, c])), [cats]);
  const jaren = useMemo(() => [...new Set(regels.map(r => String(r.datum).slice(0, 4)))].sort().reverse(), [regels]);
  const tel = useMemo(() => { const m = new Map(); for (const r of regels) m.set(r.categorie_id ?? 'leeg', (m.get(r.categorie_id ?? 'leeg') || 0) + 1); return m; }, [regels]);
  const rijen = useMemo(() => {
    const q = zoek.trim().toLowerCase();
    return regels.filter(r => (filter === 'alle' || (filter === 'leeg' ? !r.categorie_id : r.categorie_id === filter))
      && (!q || `${r.weergave || ''} ${r.leverancier || ''} ${r.nummer} ${r.extern_factuurnummer || ''}`.toLowerCase().includes(q)));
  }, [regels, filter, zoek]);
  const gekozen = rijen.filter(r => kies[r.id]).map(r => r.id);

  async function zet(ids, { categorie_id, nieuw }) {
    try {
      const r = await api.post('/inkoop/categorieen/regels', { regel_ids: ids, ...(nieuw ? { nieuwe_categorie: nieuw } : { categorie_id }) });
      melding(`${r.aangepast} regel${r.aangepast === 1 ? '' : 's'} ingedeeld${r.categorie ? ` in nieuwe categorie "${r.categorie.naam}"` : ''}.`);
      setKies({}); setBulk({ categorie_id: null, nieuw: null });
      await herlaad();
    } catch (e) { melding(e.message, 'fout'); }
  }
  const alles = rijen.length > 0 && rijen.every(r => kies[r.id]);

  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Indelen' }]} zoek={zoek} onZoek={setZoek}
        filters={<>
          <select className="inp klein" aria-label="Jaar" value={jaar} onChange={e => setJaar(e.target.value)}>
            <option value="">Alle jaren</option>{jaren.map(j => <option key={j} value={j}>{j}</option>)}
          </select>
          <Chip aan={filter === 'leeg'} onClick={() => setFilter('leeg')}>Niet ingedeeld ({tel.get('leeg') || 0})</Chip>
          <Chip aan={filter === 'alle'} onClick={() => setFilter('alle')}>Alle ({regels.length})</Chip>
        </>}
        teller={data ? `${rijen.length} regels` : null}
        rechts={<Link naar="/inkoop/categorieen" className="btn">Categorieën beheren</Link>} />
      <div className="page">
        {fout ? <Fout tekst={fout} /> : !data && laden ? <Laden /> : (<>
          <div className="catchips">
            {cats.filter(c => tel.get(c.id)).map(c => <Chip key={c.id} aan={filter === c.id} onClick={() => setFilter(x => (x === c.id ? 'alle' : c.id))}>{c.naam} ({tel.get(c.id)})</Chip>)}
          </div>
          {gekozen.length > 0 && (
            <div className="catvoorstel">
              <b>{gekozen.length} regel{gekozen.length === 1 ? '' : 's'} gekozen</b>
              <AankoopCategorie categorieen={cats} waarde={bulk.categorie_id} nieuw={bulk.nieuw} label="Categorie voor de gekozen regels" onKies={setBulk} />
              <button type="button" className="btn primary klein" disabled={!bulk.categorie_id && !bulk.nieuw} onClick={() => zet(gekozen, bulk)}>Toepassen</button>
              <button type="button" className="btn ghost klein" onClick={() => setKies({})}>Niets kiezen</button>
            </div>
          )}
          <div className="panel"><div className="tabelvak">
            {rijen.length === 0 ? <div className="leeg"><b>{filter === 'leeg' ? 'Alles is ingedeeld.' : 'Niets gevonden.'}</b>{filter === 'leeg' ? ' Elke aankoopregel heeft een categorie.' : ''}</div> : (
              <table className="mini indelen">
                <thead><tr>
                  <th><input type="checkbox" aria-label="Alle zichtbare regels kiezen" checked={alles} onChange={() => setKies(alles ? {} : Object.fromEntries(rijen.map(r => [r.id, true])))} /></th>
                  <th>Datum</th><th>Leverancier</th><th>Omschrijving</th><th className="r">Bedrag</th><th>Categorie</th>
                </tr></thead>
                <tbody>{rijen.map(r => {
                  const c = catNaam.get(r.categorie_id);
                  return (
                    <tr key={r.id}>
                      <td><input type="checkbox" aria-label={`Regel ${r.weergave} kiezen`} checked={!!kies[r.id]} onChange={e => setKies(k => ({ ...k, [r.id]: e.target.checked }))} /></td>
                      <td className="num">{datum(r.datum)}</td>
                      <td>{r.leverancier || <span className="sub">—</span>}<div className="sub"><Link naar={`/inkoop/aankopen/${r.aankoop_id}`}>{r.nummer}</Link>{r.extern_factuurnummer ? ` · ${r.extern_factuurnummer}` : ''}</div></td>
                      <td style={{ overflowWrap: 'anywhere' }}>{r.weergave || <span className="sub">—</span>}{r.aantal !== 1 && <span className="sub"> × {String(r.aantal).replace('.', ',')}</span>}</td>
                      <td className="r num">{euro(r.bedrag)}</td>
                      <td>
                        <AankoopCategorie klein categorieen={cats} waarde={r.categorie_id} label={`Categorie ${r.weergave}`} onKies={k => zet([r.id], k)} />
                        {c && <div className="sub">{teltLabel(c.telt_als)}{r.categorie_zelf ? '' : ' · geraden'}</div>}
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            )}
          </div></div>
          <p className="note">Een keuze geldt ook voor later: dezelfde omschrijving krijgt voortaan dezelfde categorie. "Geraden" = het ERP koos op basis van trefwoorden of de leverancier; kies zelf om het vast te zetten.</p>
        </>)}
      </div>
    </>
  );
}
