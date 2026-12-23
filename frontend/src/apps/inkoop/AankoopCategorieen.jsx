// 24-12: Inkoop → Categorieën. Beheer van de categorieën voor aankoopregels:
// naam, telt als (voorraad, kost, investering, privé), trefwoorden om te
// raden, archiveren en samenvoegen.
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving, Dialoog } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Laden, Fout } from '../../schil/Weergaven.jsx';
import { euro } from '../../lib/formaat.js';
import { Link } from '../../schil/Schil.jsx';
import { TELT_ALS, teltLabel } from '../../components/AankoopCategorie.jsx';

export default function AankoopCategorieen() {
  const { data, fout, laden, herlaad } = useData('/inkoop/categorieen');
  const { melding, bevestig } = useOmgeving();
  const [open, setOpen] = useState(null);   // 'nieuw' | categorie
  const [form, setForm] = useState({ naam: '', telt_als: 'kost', trefwoorden: '' });
  const [naar, setNaar] = useState('');
  const [toonArchief, setToonArchief] = useState(false);
  const lijst = (data?.categorieen || []).filter(c => toonArchief || !c.gearchiveerd);

  const openen = c => { setOpen(c); setNaar(''); setForm(c === 'nieuw' ? { naam: '', telt_als: 'kost', trefwoorden: '' } : { naam: c.naam, telt_als: c.telt_als, trefwoorden: c.trefwoorden || '' }); };
  async function doe(fn, tekst) { try { await fn(); await herlaad(); setOpen(null); if (tekst) melding(tekst); } catch (e) { melding(e.message, 'fout'); } }
  const opslaan = () => doe(() => (open === 'nieuw' ? api.post('/inkoop/categorieen', form) : api.put(`/inkoop/categorieen/${open.id}`, form)), 'Categorie opgeslagen.');
  async function samenvoegen() {
    const doel = data.categorieen.find(c => String(c.id) === naar);
    if (!await bevestig({ titel: 'Samenvoegen', tekst: `Alle ${open.regels} regel${open.regels === 1 ? '' : 's'} van "${open.naam}" gaan naar "${doel.naam}"; "${open.naam}" verdwijnt. De trefwoorden gaan mee.`, bevestigLabel: 'Samenvoegen', gevaarlijk: true })) return;
    doe(() => api.post(`/inkoop/categorieen/${open.id}/samenvoegen`, { naar: doel.id }), `Samengevoegd in "${doel.naam}".`);
  }

  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Categorieën' }]}
        filters={<label className="sub" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={toonArchief} onChange={e => setToonArchief(e.target.checked)} /> ook gearchiveerd</label>}
        rechts={<>
          <button type="button" className="btn" onClick={() => doe(() => api.post('/inkoop/categorieen/opnieuw-raden', {}), 'Alle geraden categorieën opnieuw bepaald (zelf gekozen blijven).')}>Opnieuw raden</button>
          <button type="button" className="btn primary" onClick={() => openen('nieuw')}>Nieuw</button>
        </>} />
      <div className="page">
        {fout ? <Fout tekst={fout} /> : !data && laden ? <Laden /> : (
          <div className="panel"><div className="pbody">
            <div className="tabelvak">
              <table className="mini">
                <thead><tr><th>Categorie</th><th>Telt als</th><th>Trefwoorden</th><th className="r">Regels</th><th className="r">Bedrag</th></tr></thead>
                <tbody>{lijst.map(c => (
                  <tr key={c.id} className="clk" tabIndex={0} onClick={() => openen(c)} onKeyDown={e => { if (e.key === 'Enter') openen(c); }}>
                    <td><b>{c.naam}</b>{c.gearchiveerd ? <span className="badge b-neutral" style={{ marginLeft: 6 }}>gearchiveerd</span> : null}</td>
                    <td><span className={`badge ${c.telt_als === 'voorraad' ? 'b-info' : c.telt_als === 'investering' ? 'b-warn' : c.telt_als === 'prive' ? 'b-neutral' : 'b-pos'}`}>{teltLabel(c.telt_als)}</span></td>
                    <td className="sub" style={{ maxWidth: 360, overflowWrap: 'anywhere' }}>{c.trefwoorden || '—'}</td>
                    <td className="r num">{c.regels || <span className="sub">—</span>}</td>
                    <td className="r num">{c.regels ? euro(c.bedrag) : <span className="sub">—</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p className="note" style={{ marginBottom: 0 }}><b>Voorraad</b>: grondstoffen (in Financiën bij materiaal). <b>Kost</b>: gewone bedrijfskost. <b>Investering</b>: apart, niet in de maandwinst. <b>Privé</b>: telt nergens mee.
              Met trefwoorden (komma's ertussen) raadt het ERP de categorie van een nieuwe regel; zelf gekozen omschrijvingen onthoudt het sowieso. <Link naar="/inkoop/indelen">Naar Indelen</Link></p>
          </div></div>
        )}
      </div>
      {open && (
        <Dialoog titel={open === 'nieuw' ? 'Nieuwe categorie' : open.naam} onSluit={() => setOpen(null)}
          voet={<>
            {open !== 'nieuw' && <button type="button" className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => doe(() => api.put(`/inkoop/categorieen/${open.id}`, { gearchiveerd: !open.gearchiveerd }), open.gearchiveerd ? 'Weer actief.' : 'Gearchiveerd.')}>{open.gearchiveerd ? 'Terugzetten' : 'Archiveren'}</button>}
            <button type="button" className="btn" onClick={() => setOpen(null)}>Annuleren</button>
            <button type="button" className="btn primary" disabled={!form.naam.trim()} onClick={opslaan}>Opslaan</button>
          </>}>
          <div className="fgrid">
            <div><label htmlFor="ac-naam">Naam</label><input id="ac-naam" className="inp" autoFocus value={form.naam} onChange={e => setForm(f => ({ ...f, naam: e.target.value }))} /></div>
            <div><label htmlFor="ac-telt">Telt als</label>
              <select id="ac-telt" className="inp" value={form.telt_als} onChange={e => setForm(f => ({ ...f, telt_als: e.target.value }))}>{TELT_ALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div style={{ gridColumn: '1 / -1' }}><label htmlFor="ac-tref">Trefwoorden</label>
              <textarea id="ac-tref" className="inp" rows={3} placeholder="bv. doos, bubbelfolie, tape" value={form.trefwoorden} onChange={e => setForm(f => ({ ...f, trefwoorden: e.target.value }))} /></div>
          </div>
          {open !== 'nieuw' && open.regels > 0 && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
              <span className="sub">Samenvoegen met</span>
              <select className="inp" style={{ width: 'auto' }} aria-label="Samenvoegen met" value={naar} onChange={e => setNaar(e.target.value)}>
                <option value="">kies…</option>{data.categorieen.filter(c => c.id !== open.id && !c.gearchiveerd).map(c => <option key={c.id} value={c.id}>{c.naam}</option>)}
              </select>
              <button type="button" className="btn klein" disabled={!naar} onClick={samenvoegen}>Samenvoegen</button>
            </div>
          )}
        </Dialoog>
      )}
    </>
  );
}
