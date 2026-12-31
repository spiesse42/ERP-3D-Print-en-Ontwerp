// 31-12: tabblad Aankopen van een artikel: op welke facturen/aankopen staat
// het, hoeveel werd er ontvangen (in voorraad), plus de verpakkingsgrootte
// (1 doos = 100 stuks) zodat 3 dozen 300 stuks in voorraad geven.
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving, Dialoog } from '../../schil/Omgeving.jsx';
import { Link } from '../../schil/Schil.jsx';
import { Laden, Fout } from '../../schil/Weergaven.jsx';
import { FilterTabel } from '../../components/KolomFilter.jsx';
import { euro, aantal, datum } from '../../lib/formaat.js';

const STATUS = {
  ontvangen: ['in voorraad', 'b-pos'], deels: ['deels ontvangen', 'b-warn'], besteld: ['besteld', 'b-info'],
  zonder_voorraad: ['zonder voorraad', 'b-neutral'], concept: ['concept', 'b-neutral'], geannuleerd: ['geannuleerd', 'b-neutral'],
};
const UITLEG_ZONDER = 'Ingeboekt als oude factuur "zonder voorraad": de aankoop staat in de boekhouding, maar er kwam niets in voorraad bij (de voorraad werd geteld).';

export default function ArtikelAankopen({ art, onGewijzigd }) {
  const { data, fout, herlaad } = useData(`/voorraad/artikelen/${art.id}/aankopen`);
  const [dialoog, setDialoog] = useState(false);
  const f = art.stuks_per_verpakking > 0 ? art.stuks_per_verpakking : 1;
  if (fout) return <Fout tekst={fout} />;
  if (!data) return <Laden />;
  const geldig = data.filter(r => r.status !== 'geannuleerd' && r.status !== 'concept');
  const tot = k => Math.round(geldig.reduce((s, r) => s + (r[k] || 0), 0) * 10000) / 10000;
  const zonder = geldig.filter(r => r.status === 'zonder_voorraad');

  const kolommen = [
    { id: 'datum', kop: 'Datum', klasse: 'num', waarde: r => r.datum, label: v => datum(v) },
    { id: 'aankoop', kop: 'Aankoop', waarde: r => r.nummer, cel: r => <><Link naar={`/inkoop/aankopen/${r.aankoop_id}`}>{r.nummer}</Link>{r.factuurnummer && <div className="sub mono">{r.factuurnummer}</div>}</> },
    { id: 'leverancier', kop: 'Leverancier', waarde: r => r.leverancier || null },
    { id: 'aantal', kop: 'Gekocht', getal: true, klasse: 'r num', waarde: r => r.stuks,
      cel: r => <>{aantal(r.aantal)}{r.per_verpakking !== 1 && <div className="sub">× {aantal(r.per_verpakking)} = {aantal(r.stuks)} st.</div>}</> },
    { id: 'prijs', kop: 'Prijs', getal: true, klasse: 'r num', waarde: r => r.prijs_per_eenheid,
      cel: r => (r.prijs_per_eenheid == null ? <span className="sub">—</span> : <>{euro(r.prijs_per_eenheid)}{r.per_verpakking !== 1 && <div className="sub">{euro(r.prijs_per_stuk)}/st.</div>}</>) },
    { id: 'subtotaal', kop: 'Bedrag', getal: true, klasse: 'r num', waarde: r => r.subtotaal, label: v => (v == null ? '—' : euro(v)) },
    { id: 'ontvangen', kop: 'In voorraad gekomen', getal: true, klasse: 'r num', waarde: r => r.ontvangen_stuks, label: v => aantal(v) },
    { id: 'status', kop: 'Status', waarde: r => STATUS[r.status]?.[0] || r.status,
      cel: r => <span className={`badge ${STATUS[r.status]?.[1] || 'b-neutral'}`} title={r.status === 'zonder_voorraad' ? UITLEG_ZONDER : undefined}>{STATUS[r.status]?.[0] || r.status}</span> },
  ];

  return (
    <>
      <div className="fgrid" style={{ marginBottom: 10 }}>
        <div>
          <span className="lbl">Verpakking bij aankoop</span>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <b>{f === 1 ? 'Per stuk' : `1 verpakking = ${aantal(f)} stuks`}</b>
            {art.type === 'artikel' && <button type="button" className="btn klein" onClick={() => setDialoog(true)}>Wijzigen…</button>}
          </div>
          <p className="sub" style={{ margin: '4px 0 0' }}>{f === 1
            ? 'Koop je dit per doos of zakje (bv. 100 sleutelringen)? Stel de verpakking in: op de factuur blijft "3 dozen", in voorraad komen 300 stuks.'
            : `Op een aankoop tel je in verpakkingen; bij ontvangst komen er ${aantal(f)} stuks per verpakking in voorraad, aan de prijs per stuk.`}</p>
        </div>
        <div>
          <span className="lbl">Samen (zonder concept/geannuleerd)</span>
          <div><b>{aantal(tot('stuks'))}</b> gekocht op {geldig.length} aankoop{geldig.length === 1 ? '' : 'regels'} · <b>{aantal(tot('ontvangen_stuks'))}</b> in voorraad gekomen · {euro(tot('subtotaal'))}</div>
          <div className="sub">Nu in voorraad: {aantal(art.voorraad)} {art.eenheid || 'stuks'}</div>
        </div>
      </div>
      {zonder.length > 0 && <div className="waarschuwing" style={{ marginBottom: 10 }}>{zonder.length} aankoop{zonder.length === 1 ? '' : 'regels'} {zonder.length === 1 ? 'is' : 'zijn'} ingeboekt <b>zonder voorraad</b> (oude factuur, voorraad geteld): die tellen niet mee in de voorraad. Klopt de voorraad niet? Corrigeer ze in de Voorraadtelling of met een boeking op het tabblad Voorraad.</div>}
      {data.length === 0 ? <p className="sub">Nog op geen enkele aankoop.</p>
        : <FilterTabel rijen={data} kolommen={kolommen} opslag="artikel-aankopen" sleutel={r => r.regel_id} />}
      {dialoog && <VerpakkingDialoog art={art} onSluit={() => setDialoog(false)} onKlaar={() => { setDialoog(false); herlaad(); onGewijzigd?.(); }} />}
    </>
  );
}

function VerpakkingDialoog({ art, onSluit, onKlaar }) {
  const { melding } = useOmgeving();
  const oud = art.stuks_per_verpakking > 0 ? art.stuks_per_verpakking : 1;
  const [stuks, setStuks] = useState(oud === 1 ? '' : String(oud).replace('.', ','));
  const [omrekenen, setOmrekenen] = useState(null);   // true / false: verplicht kiezen als er voorraad is
  const [bezig, setBezig] = useState(false);
  const n = stuks.trim() === '' ? 1 : Number(stuks.replace(',', '.'));
  const geldig = Number.isFinite(n) && n > 0;
  const k = geldig ? n / oud : 1;
  const vraagVoorraad = geldig && k !== 1 && art.voorraad > 0;
  async function bewaar() {
    setBezig(true);
    try {
      const r = await api.post(`/voorraad/artikelen/${art.id}/verpakking`, { stuks: stuks.trim() === '' ? 1 : stuks, omrekenen: vraagVoorraad && omrekenen === true });
      melding(`Verpakking bewaard${r.omgerekend ? ': voorraad omgerekend naar stuks' : ''}.`);
      onKlaar();
    } catch (e) { melding(e.message, 'fout'); setBezig(false); }
  }
  return (
    <Dialoog titel="Verpakking bij aankoop" onSluit={onSluit} voet={<>
      <button type="button" className="btn" onClick={onSluit}>Annuleren</button>
      <button type="button" className="btn primary" disabled={!geldig || bezig || (vraagVoorraad && omrekenen === null)} onClick={bewaar}>Bewaren</button>
    </>}>
      <label htmlFor="vp-stuks">Stuks per verpakking (leeg of 1 = per stuk)</label>
      <div className="unit"><input id="vp-stuks" className="inp num" inputMode="decimal" autoFocus value={stuks} onChange={e => { setStuks(e.target.value); setOmrekenen(null); }} placeholder="1" /><span>stuks per doos / zakje</span></div>
      {vraagVoorraad && (
        <fieldset style={{ border: 0, padding: 0, margin: '14px 0 0' }}>
          <legend style={{ fontWeight: 700, marginBottom: 6 }}>Nu in voorraad: {aantal(art.voorraad)}. Wat zijn dat?</legend>
          <label className="vinkje"><input type="radio" name="vp-omr" checked={omrekenen === true} onChange={() => setOmrekenen(true)} /> {oud === 1 ? 'Verpakkingen' : `Verpakkingen van ${aantal(oud)}`}: omrekenen naar <b>{aantal(Math.round(art.voorraad * k * 10000) / 10000)} stuks</b> (prijs per stuk, minimum en maximum mee)</label>
          <label className="vinkje"><input type="radio" name="vp-omr" checked={omrekenen === false} onChange={() => setOmrekenen(false)} /> Al stuks (bv. geteld): laten zoals het is</label>
        </fieldset>
      )}
      <p className="note" style={{ marginBottom: 0 }}>Aankopen die al ontvangen zijn, houden hun omrekening{vraagVoorraad ? ' (tenzij je omrekent)' : ''}; nieuwe en nog niet ontvangen aankopen rekenen met de nieuwe verpakking.</p>
    </Dialoog>
  );
}
