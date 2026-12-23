import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Chip, Laden, Fout } from '../../schil/Weergaven.jsx';
import { euro } from '../../lib/formaat.js';
import { kostSoortLabel } from './kostsoort.js';

// 23-12: (oude) aankoopfacturen in bulk inlezen. Een hele map PDF's in één
// keer; het ERP leest ze één voor één in de achtergrond (Gemini) en zet ze
// per uitkomst klaar. Enkel wat aandacht vraagt, moet je nakijken.
const UITKOMST = {
  nieuw: ['b-info', 'Nieuw', 'Nog niet in het ERP: alles herkend → "Inboeken…" meteen; anders nakijken (standaard zonder voorraad).'],
  bij_bestelling: ['b-info', 'Bij een bestelling', 'Hoort bij een openstaande bestelling: nakijken en koppelen.'],
  aanwezig_verschil: ['b-warn', 'Al aanwezig, met verschillen', 'Staat al in het ERP maar wijkt af: nakijken, verschillen overnemen of laten.'],
  mogelijk_dubbel: ['b-warn', 'Mogelijk al aanwezig', 'Zelfde leverancier, datum en totaal als een aankoop zonder factuurnummer.'],
  aanwezig_ok: ['b-pos', 'Al aanwezig, klopt', 'Komt overeen: afhandelen (de PDF komt bij de aankoop als die er nog geen heeft).'],
  bestelbon: ['b-neutral', 'Bestelbon', 'Een bestelbon, geen factuur.'],
};
const groep = j => (j.status === 'wacht' || j.status === 'bezig' ? 'bezig' : j.status === 'fout' ? 'fout' : j.uitkomst || 'nieuw');
const VOLGORDE = ['aanwezig_verschil', 'mogelijk_dubbel', 'nieuw', 'bij_bestelling', 'bestelbon', 'aanwezig_ok', 'fout', 'bezig'];

// 23-12: alles herkend → meteen inboeken, zonder nakijkscherm
function InboekKeuze({ j, s, doe }) {
  const enkelKosten = s.kosten?.length && s.kosten.length === (s.regels || 0);
  return (
    <select className="inp klein" aria-label={`Inboeken: ${j.bestandsnaam}`} value="" style={{ width: 'auto', display: 'inline-block', marginRight: 4 }}
      onChange={e => { const v = e.target.value; if (v) doe(`/inkoop/inlezen/wachtrij/${j.id}/inboeken`, v === 'met' ? 'Ingeboekt en in voorraad ontvangen.' : 'Ingeboekt (zonder voorraad).', { voorraad: v === 'met' }); }}>
      <option value="">Inboeken…</option>
      <option value="zonder">{enkelKosten ? 'Inboeken (enkel kosten)' : 'Inboeken zonder voorraad'}</option>
      {!enkelKosten && <option value="met">Inboeken + in voorraad ontvangen</option>}
    </select>
  );
}

// UTC-tijd uit de databank → lokaal uur
const uur = t => new Date(`${String(t).replace(' ', 'T')}Z`).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });

export default function FacturenBulk() {
  const { melding, bevestig, navigeer } = useOmgeving();
  const { data, fout, laden, herlaad } = useData('/inkoop/inlezen/wachtrij');
  const [filter, setFilter] = useState(null);
  const [sleep, setSleep] = useState(false);
  const [bezig, setBezig] = useState(false);
  const invoer = useRef(null);
  const lijst = data?.lijst || [];
  const loopt = lijst.some(j => j.status === 'wacht' || j.status === 'bezig');
  // zolang er gelezen wordt: elke 3 s verversen
  useEffect(() => {
    if (!loopt) return undefined;
    const t = setInterval(() => herlaad(), 3000);
    return () => clearInterval(t);
  }, [loopt, herlaad]);

  async function voegToe(bestanden) {
    const l = [...(bestanden || [])];
    if (!l.length) return;
    setBezig(true);
    try {
      let n = 0;
      for (let i = 0; i < l.length; i += 50) {   // per 50 opladen
        const fd = new FormData();
        l.slice(i, i + 50).forEach(b => fd.append('bestanden', b));
        n += (await api.upload('/inkoop/inlezen/wachtrij', fd)).toegevoegd;
      }
      melding(`${n} bestand${n === 1 ? '' : 'en'} in de wachtrij. Het ERP leest ze één voor één; je kan intussen verder werken.`);
      await herlaad();
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); if (invoer.current) invoer.current.value = ''; }
  }
  const doe = async (pad, tekst, body) => { try { await api.post(pad, body); if (tekst) melding(tekst); await herlaad(); } catch (e) { melding(e.message, 'fout'); } };
  async function alleOkAfhandelen() {
    const ok = lijst.filter(j => j.uitkomst === 'aanwezig_ok' && j.status === 'klaar');
    if (!ok.length || !await bevestig({ titel: 'Alle "klopt" afhandelen', tekst: `${ok.length} factu${ok.length === 1 ? 'ur' : 'ren'} die al in het ERP staan en kloppen, afhandelen? Ontbreekt bij de aankoop de PDF, dan komt ze erbij.`, bevestigLabel: 'Afhandelen' })) return;
    setBezig(true);
    for (const j of ok) { try { await api.post(`/inkoop/inlezen/wachtrij/${j.id}/afhandelen`, { pdf: true }); } catch { /* volgende */ } }
    setBezig(false); melding(`${ok.length} afgehandeld.`); await herlaad();
  }

  const tel = Object.fromEntries(VOLGORDE.map(g => [g, lijst.filter(j => groep(j) === g).length]));
  const zichtbaar = lijst.filter(j => !filter || groep(j) === filter)
    .sort((a, b) => VOLGORDE.indexOf(groep(a)) - VOLGORDE.indexOf(groep(b)) || a.id - b.id);
  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Facturen in bulk' }]}
        acties={tel.aanwezig_ok ? <button type="button" className="btn" disabled={bezig} onClick={alleOkAfhandelen}>Alle "klopt" afhandelen ({tel.aanwezig_ok})</button> : null}
        filters={<>{VOLGORDE.filter(g => tel[g]).map(g => (
          <Chip key={g} aan={filter === g} onClick={() => setFilter(x => (x === g ? null : g))}>{g === 'fout' ? 'Niet gelukt' : g === 'bezig' ? 'Wordt gelezen' : UITKOMST[g][1]} ({tel[g]})</Chip>))}</>}
        teller={data ? `${zichtbaar.length} / ${lijst.length}` : null} />
      <div className="page">
        <label className={`dropzone${sleep ? ' over' : ''}${bezig ? ' bezig' : ''}`} htmlFor="bulkbestanden"
          onDragOver={e => { e.preventDefault(); setSleep(true); }} onDragLeave={() => setSleep(false)}
          onDrop={e => { e.preventDefault(); setSleep(false); voegToe(e.dataTransfer.files); }}>
          <b>{bezig ? 'Opladen…' : 'Sleep hier al je aankoopfacturen (PDF, foto of UBL), of klik om te kiezen'}</b>
          <span className="sub">Meerdere tegelijk, tot 20 MB per bestand. Wat al in het ERP staat, wordt herkend en vergeleken; nieuwe facturen lees je standaard in <b>zonder voorraad</b> (je voorraad is al geteld).</span>
        </label>
        <input ref={invoer} id="bulkbestanden" type="file" multiple className="sr-only" accept="application/pdf,image/*,.xml,application/xml,text/xml" disabled={bezig} onChange={e => voegToe(e.target.files)} />
        {loopt && <p className="note" style={{ margin: '10px 0 0' }}>Bezig met lezen: nog {tel.bezig} bestand{tel.bezig === 1 ? '' : 'en'}. Dit loopt verder, ook als je dit scherm sluit.</p>}
        {fout ? <Fout tekst={fout} /> : !data && laden ? <Laden /> : !lijst.length ? (
          <div className="leeg" style={{ marginTop: 12 }}><b>De wachtrij is leeg.</b>Sleep hierboven je facturen om te beginnen.</div>
        ) : (
          <div className="panel" style={{ marginTop: 12 }}><div className="pbody"><div className="tabelvak">
            <table className="mini">
              <thead><tr><th>Bestand</th><th>Leverancier</th><th>Factuur</th><th className="r">Totaal</th><th>Uitkomst</th><th /></tr></thead>
              <tbody>{zichtbaar.map(j => {
                const s = j.samenvatting || {};
                const g = groep(j);
                return (
                  <tr key={j.id}>
                    <td style={{ overflowWrap: 'anywhere' }}>{j.bestandsnaam}</td>
                    <td>{s.leverancier || <span className="sub">—</span>}</td>
                    <td>{s.factuurnummer || <span className="sub">—</span>}{s.datum && <div className="sub">{s.datum.split('-').reverse().join('/')}</div>}</td>
                    <td className="r num">{s.totaal != null ? euro(s.totaal) : <span className="sub">—</span>}</td>
                    <td>
                      {g === 'bezig' ? (j.volgende_poging
                        ? <><span className="badge b-warn">nieuwe poging om {uur(j.volgende_poging)}</span><div className="sub">{j.fout} (poging {j.pogingen + 1})</div></>
                        : <span className="badge b-neutral">{j.status === 'bezig' ? 'wordt gelezen…' : 'wacht'}</span>)
                        : g === 'fout' ? <><span className="badge b-crit">niet gelukt</span><div className="sub">{j.fout}</div></>
                          : <><span className={`badge ${UITKOMST[g][0]}`} title={UITKOMST[g][2]}>{UITKOMST[g][1]}</span>
                            {s.aankoop && <div className="sub">{s.aankoop}{s.verschillen ? ` · ${s.verschillen} verschil${s.verschillen === 1 ? '' : 'len'}` : ''}{s.zonder_pdf ? ' · nog zonder PDF' : ''}</div>}
                            {s.klopt === false && <div className="sub">regels ≠ totaal</div>}
                            {!!s.kosten?.length && <div className="sub">{[...new Set(s.kosten)].map(kostSoortLabel).join(', ')}</div>}
                            {g === 'nieuw' && !s.inboekbaar && <div className="sub">vraagt een keuze (nieuw artikel/filament)</div>}</>}
                    </td>
                    <td className="r" style={{ whiteSpace: 'nowrap' }}>
                      {j.status === 'klaar' && s.inboekbaar && <InboekKeuze j={j} s={s} doe={doe} />}
                      {j.status === 'klaar' && <button type="button" className={`btn klein${s.inboekbaar ? '' : ' primary'}`} onClick={() => navigeer(`/inkoop/inlezen?wachtrij=${j.id}`)}>Nakijken</button>}
                      {j.status === 'klaar' && g === 'aanwezig_ok' && <button type="button" className="btn klein" onClick={() => doe(`/inkoop/inlezen/wachtrij/${j.id}/afhandelen`, 'Afgehandeld.', { pdf: true })}>Afhandelen</button>}
                      {j.status === 'wacht' && j.volgende_poging && <button type="button" className="btn klein" onClick={() => doe(`/inkoop/inlezen/wachtrij/${j.id}/opnieuw`, 'Wordt nu opnieuw geprobeerd.')}>Nu proberen</button>}
                      {j.status === 'fout' && <button type="button" className="btn klein" onClick={() => doe(`/inkoop/inlezen/wachtrij/${j.id}/opnieuw`, 'Opnieuw in de wachtrij.')}>Opnieuw</button>}
                      {j.status !== 'bezig' && <button type="button" className="btn klein ghost" aria-label="Uit de lijst" title="Uit de lijst halen (niets inlezen)" onClick={async () => {
                        if (await bevestig({ titel: 'Uit de lijst', tekst: `"${j.bestandsnaam}" uit de lijst halen zonder in te lezen?`, bevestigLabel: 'Uit de lijst' })) {
                          try { await api.delete(`/inkoop/inlezen/wachtrij/${j.id}`); await herlaad(); } catch (e) { melding(e.message, 'fout'); }
                        }
                      }}>×</button>}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div></div></div>
        )}
        <p className="note">Volgorde: eerst wat verschilt of mogelijk dubbel is, dan de nieuwe facturen, als laatste wat klopt. Nakijken opent het gewone inleesscherm; na bevestigen kom je hier terug.</p>
      </div>
    </>
  );
}
