import { useEffect, useMemo, useState } from 'react';
import { api, BASE } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Laden, Fout } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';
import PrijsInvullen from '../../components/PrijsInvullen.jsx';
import { useKolomFilter, KolomFilterBalk } from '../../components/KolomFilter.jsx';
import { euro, aantal, naarInvoer, uitInvoer, datum as fmtDatum } from '../../lib/formaat.js';

// 23-12: voorraadlijst op 31/12 voor de boekhouder: grondstoffen tegen
// aankoopprijs incl. btw. Open/begonnen rollen apart aan een deel van de prijs.
// Vastleggen per jaar; Financiën rekent er de voorraadwijziging mee.
// 31-12: kolomfilters (zoals Excel)
const KF_LIJST = [
  { id: 'omschrijving', kop: 'Omschrijving', waarde: r => r.omschrijving },
  { id: 'categorie', kop: 'Categorie', waarde: r => r.categorie_naam || null },
  { id: 'aantal', kop: 'Aantal', getal: true, waarde: r => r.aantal },
  { id: 'open', kop: 'Waarvan open', getal: true, waarde: r => (r.type === 'filament' ? r.open : null) },
  { id: 'prijs', kop: 'Eenheidsprijs incl. btw', getal: true, waarde: r => r.prijs ?? null },
  { id: 'waarde', kop: 'Totaal incl. btw', getal: true, waarde: r => r.waarde },
];
const standaardDatum = () => { const n = new Date(); return `${n.getMonth() >= 10 ? n.getFullYear() : n.getFullYear() - 1}-12-31`; };

export default function Voorraadlijst() {
  const { melding, bevestig } = useOmgeving();
  const [datum, setDatum] = useState(standaardDatum);
  const [pct, setPct] = useState('50');
  const [uit, setUit] = useState(null);        // uitgesloten categorieën (null = standaard: inventaris niet mee)
  const [open, setOpen] = useState({});        // artikel_id → tekst (aangepast aantal open)
  const [bezig, setBezig] = useState(false);
  const pctGetal = uitInvoer(pct);
  const pad = `/voorraad/voorraadlijst?datum=${datum}&open_pct=${Number.isFinite(pctGetal) ? pctGetal : 50}${uit === null ? '' : `&uitgesloten=${uit.join(',')}`}`;
  const { data: l, fout, laden, herlaad } = useData(/^\d{4}-\d{2}-\d{2}$/.test(datum) ? pad : null);
  const { data: vast, herlaad: herlaadVast } = useData('/voorraad/voorraadlijsten');
  const jaar = datum.slice(0, 4);
  const bestaand = (vast || []).find(v => String(v.jaar) === jaar);
  useEffect(() => { setOpen({}); }, [datum]);

  // waarde met de aangepaste open rollen (zelfde formule als de backend)
  const p = Number.isFinite(pctGetal) ? pctGetal : 50;
  const openVan = r => (r.artikel_id in open ? Math.max(0, Math.min(Math.floor(uitInvoer(open[r.artikel_id]) || 0), Math.ceil(r.aantal))) : r.open);
  const regels = useMemo(() => (l?.regels || []).map(r => {
    const o = r.type === 'filament' ? openVan(r) : 0;
    return { ...r, open: o, vol: Math.max(0, r.aantal - o), waarde: r.prijs == null ? 0 : Math.round(((r.aantal - o) * r.prijs + o * r.prijs * p / 100) * 100) / 100 };
  }), [l, open, p]); // eslint-disable-line react-hooks/exhaustive-deps
  const mee = regels.filter(r => r.meegeteld);
  const totaal = Math.round(mee.reduce((s, r) => s + r.waarde, 0) * 100) / 100;
  const kf = useKolomFilter(mee, KF_LIJST, 'voorraad-lijst');
  const subtotaal = Math.round(kf.rijen.reduce((s, r) => s + r.waarde, 0) * 100) / 100;
  const body = () => ({ datum, open_pct: p, uitgesloten: uit ?? (l?.uitgesloten || []).map(String), open: Object.fromEntries(regels.filter(r => r.type === 'filament').map(r => [r.artikel_id, r.open])) });

  async function excel() {
    setBezig(true);
    try {
      const res = await fetch(`${BASE}/voorraad/voorraadlijst/excel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body()) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Excel maken mislukt');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a'); a.href = url; a.download = `Voorraadlijst_${datum.split('-').reverse().join('.')}_incl_BTW.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { melding(e.message, 'fout'); }
    setBezig(false);
  }
  async function leggVast() {
    if (bestaand && !await bevestig({ titel: `Voorraadlijst ${jaar} vervangen`, tekst: `Er is al een voorraadlijst ${jaar} vastgelegd (${euro(bestaand.totaal)}). Vervangen door deze (${euro(totaal)})?`, bevestigLabel: 'Vervangen' })) return;
    setBezig(true);
    try { const r = await api.post('/voorraad/voorraadlijst', body()); melding(`Voorraadlijst ${r.jaar} vastgelegd: ${euro(r.totaal)}.`); await herlaadVast(); }
    catch (e) { melding(e.message, 'fout'); }
    setBezig(false);
  }

  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Voorraadlijst 31/12' }]}
        acties={<>
          <button type="button" className="btn" disabled={bezig || !l} onClick={excel}>Excel voor de boekhouder</button>
          <button type="button" className="btn primary" disabled={bezig || !l} onClick={leggVast}>{bestaand ? `Voorraadlijst ${jaar} vervangen` : `Voorraadlijst ${jaar} vastleggen`}</button>
        </>} />
      <div className="page">
        <div className="panel"><div className="pbody">
          <div className="fgrid">
            <div><label htmlFor="vl-datum">Opname op</label><input id="vl-datum" type="date" className="inp" value={datum} onChange={e => setDatum(e.target.value)} /></div>
            <div><label htmlFor="vl-pct">Waarde van een open / begonnen rol</label><div className="unit"><input id="vl-pct" className="inp num" inputMode="decimal" value={pct} onChange={e => setPct(e.target.value)} /><span>% van de aankoopprijs</span></div></div>
          </div>
          {l && <div style={{ marginTop: 10 }}>
            <span className="lbl">Grondstoffen</span>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {l.categorieen.map(c => (
                <label key={c.sleutel} className="vinkje" title={c.inventaris ? 'Inventaris (gekocht als kost, bv. gereedschap): standaard niet op de voorraadlijst' : undefined}><input type="checkbox" checked={!(uit ?? (l.uitgesloten || []).map(String)).includes(String(c.sleutel))}
                  onChange={e => setUit(u0 => { const u = u0 ?? (l.uitgesloten || []).map(String); return e.target.checked ? u.filter(x => x !== String(c.sleutel)) : [...u, String(c.sleutel)]; })} /> {c.naam} <span className="sub">({c.artikelen}{c.inventaris ? ', inventaris' : ''})</span></label>
              ))}
            </div>
          </div>}
          <p className="note" style={{ marginBottom: 0 }}>Tegen aankoopprijs incl. btw (per rol of stuk het gemiddelde van wat er op die datum nog lag). De voorraad wordt teruggerekend naar de gekozen datum: wat je daarna kocht of verbruikte, telt niet. Zelf geprinte producten en diensten zijn geen grondstof en staan er niet in. Inventaris (artikels gekocht als kost: gereedschap, bureau, inrichting) staat standaard niet aangevinkt.</p>
        </div></div>

        {l?.waarschuwingen?.later_gemaakt && <div className="waarschuwing" style={{ marginTop: 10 }}>Je maakt deze lijst na de datum: het aantal <b>open rollen</b> is de stand van vandaag. Pas het per rol aan als dat op {fmtDatum(datum)} anders was.</div>}
        {!!l?.waarschuwingen?.zonder_prijs?.length && (
          <div className="waarschuwing" style={{ marginTop: 10 }}>
            <b>{l.waarschuwingen.zonder_prijs.length} artikel(en) zonder aankoopprijs</b> — die tellen als € 0. Vul de prijs per rol of stuk incl. btw hier in:
            <ul style={{ margin: '4px 0 0 18px' }}>{l.waarschuwingen.zonder_prijs.map(x => <li key={x.artikel_id} style={{ margin: '4px 0' }}><Link naar={`/voorraad/artikelen/${x.artikel_id}`}>{x.omschrijving}</Link> <span className="sub">({aantal(x.aantal)} zonder prijs)</span> <PrijsInvullen artikelId={x.artikel_id} label={`Prijs ${x.omschrijving}`} onKlaar={herlaad} /></li>)}</ul>
          </div>
        )}

        {fout ? <Fout tekst={fout} /> : !l && laden ? <Laden /> : l && (
          <div className="panel" style={{ marginTop: 10 }}><div className="pbody"><KolomFilterBalk kf={kf} /><div className="tabelvak">
            <table className="mini">
              <thead><tr><th>{kf.kop('omschrijving')} <span className="sub">·</span> {kf.kop('categorie')}</th><th className="r">{kf.kop('aantal')}</th><th className="r" title="Open / begonnen rollen (filament)">{kf.kop('open')}</th><th className="r">{kf.kop('prijs')}</th><th className="r">{kf.kop('waarde')}</th></tr></thead>
              <tbody>
                {kf.rijen.map(r => (
                  <tr key={r.artikel_id}>
                    <td>{r.omschrijving}<div className="sub">{r.categorie_naam}</div></td>
                    <td className="r num">{aantal(r.aantal)} <span className="sub">{r.eenheid}</span></td>
                    <td className="r">{r.type === 'filament'
                      ? <input className="inp num" inputMode="numeric" style={{ width: 60, textAlign: 'right' }} aria-label={`Open rollen ${r.omschrijving}`} value={r.artikel_id in open ? open[r.artikel_id] : naarInvoer(r.open)} onChange={e => setOpen(o => ({ ...o, [r.artikel_id]: e.target.value }))} />
                      : <span className="sub">—</span>}</td>
                    <td className="r num">{r.prijs == null ? <span className="badge b-warn">geen prijs</span> : euro(r.prijs)}</td>
                    <td className="r num">{euro(r.waarde)}</td>
                  </tr>
                ))}
                {kf.aantalActief > 0 && <tr><td colSpan={4} className="r">Zichtbaar ({kf.rijen.length} van {mee.length})</td><td className="r num">{euro(subtotaal)}</td></tr>}
                <tr><td colSpan={4} className="r"><b>TOTAAL</b></td><td className="r num"><b>{euro(totaal)}</b></td></tr>
              </tbody>
            </table>
          </div></div></div>
        )}

        {!!vast?.length && (
          <div className="panel" style={{ marginTop: 10 }}><h3>Vastgelegde voorraadlijsten</h3><div className="pbody">
            <table className="mini"><thead><tr><th>Jaar</th><th>Opname op</th><th className="r">Totaal</th><th /></tr></thead>
              <tbody>{vast.map(v => (
                <tr key={v.jaar}><td><b>{v.jaar}</b></td><td>{fmtDatum(v.datum)}</td><td className="r num">{euro(v.totaal)}</td>
                  <td className="r"><a className="btn klein" href={`${BASE}/voorraad/voorraadlijsten/${v.jaar}/excel`} download>Excel</a></td></tr>
              ))}</tbody></table>
            <p className="note" style={{ marginBottom: 0 }}>Financiën → Overzicht rekent hiermee de voorraadwijziging: enkel wat in het jaar verbruikt werd, is kost (eindvoorraad − beginvoorraad), zoals je boekhouder het doet.</p>
          </div></div>
        )}
      </div>
    </>
  );
}
