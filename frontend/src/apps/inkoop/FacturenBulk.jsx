import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Chip, Laden, Fout } from '../../schil/Weergaven.jsx';
import { euro } from '../../lib/formaat.js';
import { Link } from '../../schil/Schil.jsx';
import { groep, VOLGORDE, filterWachtrij, leverancierVan, datumVan, KENMERKEN, SORTERING, naarQuery, uitParams, FILTER_SLEUTELS } from './wachtrijVolgorde.js';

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
  dubbel_wachtrij: ['b-warn', 'Dubbel in de lijst', 'Dezelfde factuur staat al eerder in deze lijst (bv. twee keer in de export): uit de lijst halen.'],
};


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
const uur = t => {
  const d = new Date(`${String(t).replace(' ', 'T')}Z`);
  const u = d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
  const dag = x => x.toDateString();
  const morgen = new Date(Date.now() + 864e5);
  return dag(d) === dag(new Date()) ? u : dag(d) === dag(morgen) ? `morgen ${u}` : `${d.toLocaleDateString('nl-BE')} ${u}`;
};

export default function FacturenBulk() {
  const { melding, bevestig, navigeer } = useOmgeving();
  const { data, fout, laden, herlaad } = useData('/inkoop/inlezen/wachtrij');
  // 24-12: filters in de adresbalk (blijven bewaard als je terugkomt uit het nakijkscherm)
  const [params, setParams] = useSearchParams();
  const f = useMemo(() => uitParams(params), [params]);
  const zetF = w => setParams(Object.fromEntries(FILTER_SLEUTELS.map(k => [k, k in w ? w[k] : f[k]]).filter(([, v]) => v)), { replace: true });
  const [perLev, setPerLev] = useState(true);
  const [sleep, setSleep] = useState(false);
  const [bezig, setBezig] = useState(false);
  const invoer = useRef(null);
  const lijst = useMemo(() => data?.lijst || [], [data]);
  const loopt = lijst.some(j => j.status === 'wacht' || j.status === 'bezig');
  // zolang er gelezen wordt: elke 3 s verversen
  useEffect(() => {
    if (!loopt) return undefined;
    const t = setInterval(() => herlaad(), 3000);
    return () => clearInterval(t);
  }, [loopt, herlaad]);

  // tellingen binnen de andere filters (zodat de cijfers op de knoppen kloppen)
  const zonder = k => filterWachtrij(lijst, { ...f, [k]: null });
  const tel = Object.fromEntries(VOLGORDE.map(g => [g, zonder('groep').filter(j => groep(j) === g).length]));
  const telK = Object.fromEntries(KENMERKEN.map(([k, , t]) => [k, zonder('kenmerk').filter(t).length]));
  const zichtbaar = filterWachtrij(lijst, f);
  // overzicht per leverancier (binnen de filters, behalve de leverancier zelf)
  const leveranciers = useMemo(() => {
    const m = new Map();
    for (const j of filterWachtrij(lijst, { ...f, lev: null })) {
      const naam = leverancierVan(j);
      const x = m.get(naam.toLowerCase()) || { naam, facturen: 0, totaal: 0, nieuw: 0, aanwezig: 0, aandacht: 0, fout: 0, bezig: 0 };
      const g = groep(j);
      x.facturen += 1; x.totaal += j.samenvatting?.totaal || 0;
      if (g === 'nieuw' || g === 'bij_bestelling') x.nieuw += 1; else if (g === 'aanwezig_ok') x.aanwezig += 1;
      else if (g === 'fout') x.fout += 1; else if (g === 'bezig') x.bezig += 1; else x.aandacht += 1;
      m.set(naam.toLowerCase(), x);
    }
    return [...m.values()].sort((a, b) => b.facturen - a.facturen || a.naam.localeCompare(b.naam, 'nl'));
  }, [lijst, f]);
  const maanden = useMemo(() => [...new Set(lijst.map(j => String(datumVan(j) || '').slice(0, 7)).filter(Boolean))].sort().reverse(), [lijst]);
  const maandNaam = m => new Date(`${m}-01`).toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' });

  async function voegToe(bestanden) {
    const l = [...(bestanden || [])];
    if (!l.length) return;
    setBezig(true);
    try {
      let n = 0;
      // 24-12: export van Accountable (zip) → in één keer
      for (const z of l.filter(b => /\.zip$/i.test(b.name) || /zip/.test(b.type))) {
        const fd = new FormData(); fd.append('bestand', z);
        const r = await api.upload('/inkoop/inlezen/wachtrij/zip', fd);
        n += r.toegevoegd;
        if (r.al_in_wachtrij || r.overgeslagen_verkopen) melding(`${z.name}: ${r.toegevoegd} aankoopfacturen in de wachtrij${r.al_in_wachtrij ? `, ${r.al_in_wachtrij} stond${r.al_in_wachtrij === 1 ? '' : 'en'} er al in` : ''}${r.overgeslagen_verkopen ? `, ${r.overgeslagen_verkopen} verkoopfacturen overgeslagen` : ''}.`);
      }
      const losse = l.filter(b => !(/\.zip$/i.test(b.name) || /zip/.test(b.type)));
      for (let i = 0; i < losse.length; i += 50) {   // per 50 opladen
        const fd = new FormData();
        losse.slice(i, i + 50).forEach(b => fd.append('bestanden', b));
        n += (await api.upload('/inkoop/inlezen/wachtrij', fd)).toegevoegd;
      }
      melding(`${n} bestand${n === 1 ? '' : 'en'} in de wachtrij. Het ERP leest ze één voor één; je kan intussen verder werken.`);
      await herlaad();
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); if (invoer.current) invoer.current.value = ''; }
  }
  const doe = async (pad, tekst, body) => { try { await api.post(pad, body); if (tekst) melding(tekst); await herlaad(); } catch (e) { melding(e.message, 'fout'); } };
  async function alleOkAfhandelen() {
    const ok = zichtbaar.filter(j => j.uitkomst === 'aanwezig_ok' && j.status === 'klaar');
    if (!ok.length || !await bevestig({ titel: 'Alle "klopt" afhandelen', tekst: `${ok.length} factu${ok.length === 1 ? 'ur' : 'ren'} die al in het ERP staan en kloppen, afhandelen? Ontbreekt bij de aankoop de PDF, dan komt ze erbij.`, bevestigLabel: 'Afhandelen' })) return;
    setBezig(true);
    for (const j of ok) { try { await api.post(`/inkoop/inlezen/wachtrij/${j.id}/afhandelen`, { pdf: true }); } catch { /* volgende */ } }
    setBezig(false); melding(`${ok.length} afgehandeld.`); await herlaad();
  }

  // 24-12: alle herkende nieuwe facturen in één keer inboeken (zonder voorraad); dubbels uit de lijst
  const inboekbaar = zichtbaar.filter(j => j.status === 'klaar' && j.uitkomst === 'nieuw' && j.samenvatting?.inboekbaar);
  async function alleInboeken() {
    if (!inboekbaar.length || !await bevestig({ titel: 'Alle nieuwe inboeken', tekst: `${inboekbaar.length} factu${inboekbaar.length === 1 ? 'ur' : 'ren'} waarvan alles herkend is, inboeken zonder voorraad (je voorraad is al geteld)? Categorieën kan je daarna nakijken in Inkoop → Indelen.`, bevestigLabel: 'Inboeken' })) return;
    setBezig(true); let n = 0;
    for (const j of inboekbaar) { try { await api.post(`/inkoop/inlezen/wachtrij/${j.id}/inboeken`, { voorraad: false }); n += 1; } catch { /* volgende */ } }
    setBezig(false); melding(`${n} factu${n === 1 ? 'ur' : 'ren'} ingeboekt.`); await herlaad();
  }
  async function dubbelsWeg() {
    const d = zichtbaar.filter(j => j.uitkomst === 'dubbel_wachtrij' && j.status === 'klaar');
    if (!d.length || !await bevestig({ titel: 'Dubbels uit de lijst', tekst: `${d.length} bestand${d.length === 1 ? '' : 'en'} met een factuur die al eerder in de lijst staat, weghalen (er wordt niets ingeboekt)?`, bevestigLabel: 'Weghalen' })) return;
    setBezig(true);
    for (const j of d) { try { await api.delete(`/inkoop/inlezen/wachtrij/${j.id}`); } catch { /* volgende */ } }
    setBezig(false); await herlaad();
  }

  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Facturen in bulk' }]}
        acties={<>
          {inboekbaar.length > 0 && <button type="button" className="btn primary" disabled={bezig} onClick={alleInboeken}>Alle nieuwe inboeken ({inboekbaar.length})</button>}
          {tel.dubbel_wachtrij > 0 && <button type="button" className="btn" disabled={bezig} onClick={dubbelsWeg}>Dubbels weghalen ({tel.dubbel_wachtrij})</button>}
          {tel.aanwezig_ok > 0 && <button type="button" className="btn" disabled={bezig} onClick={alleOkAfhandelen}>Alle "klopt" afhandelen ({tel.aanwezig_ok})</button>}
          <Link naar="/inkoop/indelen" className="btn ghost">Indelen</Link>
        </>}
        filters={<>{VOLGORDE.filter(g => tel[g]).map(g => (
          <Chip key={g} aan={f.groep === g} onClick={() => zetF({ groep: f.groep === g ? null : g })}>{g === 'fout' ? 'Niet gelukt' : g === 'bezig' ? 'Wordt gelezen' : UITKOMST[g][1]} ({tel[g]})</Chip>))}</>}
        teller={data ? `${zichtbaar.length} / ${lijst.length}` : null} />
      <div className="page">
        <label className={`dropzone${sleep ? ' over' : ''}${bezig ? ' bezig' : ''}`} htmlFor="bulkbestanden"
          onDragOver={e => { e.preventDefault(); setSleep(true); }} onDragLeave={() => setSleep(false)}
          onDrop={e => { e.preventDefault(); setSleep(false); voegToe(e.dataTransfer.files); }}>
          <b>{bezig ? 'Opladen…' : 'Sleep hier al je aankoopfacturen (PDF, foto, UBL of de zip-export van Accountable), of klik om te kiezen'}</b>
          <span className="sub">Meerdere tegelijk, tot 20 MB per bestand. Wat al in het ERP staat, wordt herkend en vergeleken; nieuwe facturen lees je standaard in <b>zonder voorraad</b> (je voorraad is al geteld).</span>
        </label>
        <input ref={invoer} id="bulkbestanden" type="file" multiple className="sr-only" accept="application/pdf,image/*,.xml,application/xml,text/xml,.zip,application/zip" disabled={bezig} onChange={e => voegToe(e.target.files)} />
        {loopt && <p className="note" style={{ margin: '10px 0 0' }}>Bezig met lezen: nog {tel.bezig} bestand{tel.bezig === 1 ? '' : 'en'}. Dit loopt verder, ook als je dit scherm sluit.</p>}
        {fout ? <Fout tekst={fout} /> : !data && laden ? <Laden /> : !lijst.length ? (
          <div className="leeg" style={{ marginTop: 12 }}><b>De wachtrij is leeg.</b>Sleep hierboven je facturen om te beginnen.</div>
        ) : (
          <>
          {/* 24-12: overzicht per leverancier — klik om te filteren */}
          <div className="panel" style={{ marginTop: 12 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start' }}>
              <button type="button" className="btn ghost klein" aria-expanded={perLev} onClick={() => setPerLev(x => !x)}>{perLev ? '▾' : '▸'}</button>
              Per leverancier <span className="sub">({leveranciers.length})</span>
              {f.lev && <button type="button" className="btn klein" onClick={() => zetF({ lev: null })}>Alle leveranciers</button>}
            </h3>
            {perLev && <div className="tabelvak"><table className="mini">
              <thead><tr><th>Leverancier</th><th className="r">Facturen</th><th className="r">Totaal</th><th className="r">Nieuw</th><th className="r">Aandacht</th><th className="r">Klopt al</th><th className="r">Niet gelukt</th>{loopt && <th className="r">Bezig</th>}</tr></thead>
              <tbody>{leveranciers.map(l => {
                const aan = f.lev && l.naam.toLowerCase() === f.lev.toLowerCase();
                return (
                  <tr key={l.naam} className={`clk${aan ? ' gekozen' : ''}`} tabIndex={0} onClick={() => zetF({ lev: aan ? null : l.naam })} onKeyDown={e => { if (e.key === 'Enter') zetF({ lev: aan ? null : l.naam }); }}>
                    <td><b>{l.naam}</b></td><td className="r num">{l.facturen}</td><td className="r num">{l.totaal ? euro(Math.round(l.totaal * 100) / 100) : <span className="sub">—</span>}</td>
                    <td className="r num">{l.nieuw || ''}</td><td className="r num">{l.aandacht ? <span className="badge b-warn">{l.aandacht}</span> : ''}</td>
                    <td className="r num">{l.aanwezig || ''}</td><td className="r num">{l.fout ? <span className="badge b-crit">{l.fout}</span> : ''}</td>{loopt && <td className="r num">{l.bezig || ''}</td>}
                  </tr>
                );
              })}</tbody>
            </table></div>}
          </div>
          <div className="filterbalk">
            <select className="inp klein" aria-label="Leverancier" value={f.lev || ''} onChange={e => zetF({ lev: e.target.value || null })}>
              <option value="">Alle leveranciers</option>{leveranciers.map(l => <option key={l.naam} value={l.naam}>{l.naam} ({l.facturen})</option>)}
            </select>
            <select className="inp klein" aria-label="Maand" value={f.maand || ''} onChange={e => zetF({ maand: e.target.value || null })}>
              <option value="">Alle maanden</option>{maanden.map(m => <option key={m} value={m}>{maandNaam(m)}</option>)}
            </select>
            <select className="inp klein" aria-label="Sorteren" value={f.sort || 'standaard'} onChange={e => zetF({ sort: e.target.value === 'standaard' ? null : e.target.value })}>
              {SORTERING.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {KENMERKEN.filter(([k]) => telK[k] || f.kenmerk === k).map(([k, l]) => <Chip key={k} aan={f.kenmerk === k} onClick={() => zetF({ kenmerk: f.kenmerk === k ? null : k })}>{l} ({telK[k]})</Chip>)}
            {FILTER_SLEUTELS.some(k => f[k]) && <button type="button" className="btn ghost klein" onClick={() => setParams({}, { replace: true })}>Filters wissen</button>}
          </div>
          <div className="panel" style={{ marginTop: 8 }}><div className="pbody"><div className="tabelvak">
            <table className="mini">
              <thead><tr><th>Bestand</th><th>Leverancier</th><th>Factuur</th><th className="r">Totaal</th><th>Uitkomst</th><th /></tr></thead>
              <tbody>{zichtbaar.map(j => {
                const s = j.samenvatting || {};
                const g = groep(j);
                return (
                  <tr key={j.id}>
                    <td style={{ overflowWrap: 'anywhere' }}>{j.bestandsnaam}</td>
                    <td>{s.leverancier || (leverancierVan(j) !== 'Onbekend' ? <span className="sub">{leverancierVan(j)}</span> : <span className="sub">—</span>)}</td>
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
                            {s.dubbel_van && <div className="sub">zelfde factuur als {s.dubbel_van}</div>}
                            {s.creditnota && <div className="sub" style={{ color: 'var(--warn)' }}>creditnota (bedragen negatief)</div>}
                            {s.geen_btw && <div className="sub" style={{ color: 'var(--warn)' }}>geen btw op de factuur</div>}
                            {s.munt && <div className="sub" style={{ color: 'var(--warn)' }}>in {s.munt}: nakijken (omrekenen naar EUR)</div>}
                            {s.btw_bijgerekend && <div className="sub">btw bijgerekend ({s.btw_bijgerekend.join('/')}%)</div>}
                            {s.nieuwe_categorieen?.length > 0 && <div className="sub">nieuwe categorie voorgesteld: <b>{s.nieuwe_categorieen.join(', ')}</b></div>}
                            {s.niet_ingedeeld > 0 && !s.nieuwe_categorieen?.length && <div className="sub">{s.niet_ingedeeld} regel{s.niet_ingedeeld === 1 ? '' : 's'} zonder categorie</div>}
                            {g === 'nieuw' && !s.inboekbaar && !s.munt && <div className="sub">vraagt een keuze (nieuw artikel/filament)</div>}</>}
                    </td>
                    <td className="r" style={{ whiteSpace: 'nowrap' }}>
                      {j.status === 'klaar' && s.inboekbaar && g !== 'dubbel_wachtrij' && <InboekKeuze j={j} s={s} doe={doe} />}
                      {j.status === 'klaar' && <button type="button" className={`btn klein${s.inboekbaar ? '' : ' primary'}`} onClick={() => navigeer(`/inkoop/inlezen?wachtrij=${j.id}${naarQuery(f)}`)}>Nakijken</button>}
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
          </>
        )}
        <p className="note">Volgorde: eerst wat verschilt of mogelijk dubbel is, dan de nieuwe facturen, als laatste wat klopt. Nakijken opent het gewone inleesscherm; na bevestigen kom je hier terug.</p>
      </div>
    </>
  );
}
