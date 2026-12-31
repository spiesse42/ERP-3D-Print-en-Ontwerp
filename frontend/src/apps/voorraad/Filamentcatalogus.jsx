import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving, Dialoog } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Laden, Fout, Tabs } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';
import { Kleurbol } from '../../components/FilamentKeuze.jsx';
import { aantal, euro, datum } from '../../lib/formaat.js';
import PrijsInvullen from '../../components/PrijsInvullen.jsx';
import { FilterTabel } from '../../components/KolomFilter.jsx';

// 22-12: één beheerplek voor de filamentcatalogus. Merk · materiaal · soort
// (zoals 3dfilamentprofiles.com: Anycubic · PLA · Matte) en kleuren als
// "Nederlands (officiële naam)". Hernoemen, samenvoegen, ongebruikte wissen,
// en dubbele artikelen samenvoegen (voorraad, aankopen en gebruik gaan mee).
const TABS = [['nazicht', 'Nazicht'], ['merken', 'Merken'], ['materialen', 'Materialen'], ['kleuren', 'Kleuren'], ['prijsgroepen', 'Prijsgroepen']];
const r = n => (n ? aantal(n) : <span className="sub">—</span>);

function Verslag({ v }) {
  if (!v) return null;
  const n = (v.hernoemd || 0) + (v.verhuisd || 0) + (v.samengevoegd?.length || 0);
  if (!n) return <p className="sub">Geen gevolgen voor artikelen.</p>;
  return (
    <div className="note">
      {!!v.hernoemd && <div>{v.hernoemd} hernoemd</div>}
      {!!v.verhuisd && <div>{v.verhuisd} artikel{v.verhuisd === 1 ? '' : 'en'} verhuisd</div>}
      {!!v.samengevoegd?.length && <><div><b>Samengevoegd</b> (voorraad, aankopen en gebruik gaan mee):</div><ul style={{ margin: '4px 0 0 18px' }}>{v.samengevoegd.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
    </div>
  );
}

// Samenvoegen: kies het doel, zie eerst wat er gebeurt (proef), dan bevestigen.
function Samenvoegen({ lijst, van, opties, onKlaar, onSluit }) {
  const { melding } = useOmgeving();
  const [naar, setNaar] = useState(opties[0]?.id ? String(opties[0].id) : '');
  const [proef, setProef] = useState(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => {
    if (!naar) return undefined;
    let weg = false;
    setProef(null);
    api.post(`/filament/${lijst}/${van.id}/samenvoegen`, { naar: Number(naar), proef: true }).then(p => { if (!weg) setProef(p); }).catch(e => { if (!weg) setProef({ fout: e.message }); });
    return () => { weg = true; };
  }, [naar, lijst, van.id]);
  async function ok() {
    setBezig(true);
    try { await api.post(`/filament/${lijst}/${van.id}/samenvoegen`, { naar: Number(naar) }); melding(`"${van.naam}" samengevoegd.`); await onKlaar(); }
    catch (e) { melding(e.message, 'fout'); setBezig(false); }
  }
  return (
    <Dialoog titel={`Samenvoegen · ${van.naam}`} onSluit={onSluit}
      voet={<><button type="button" className="btn" onClick={onSluit}>Terug</button><button type="button" className="btn primary" disabled={bezig || !naar || !proef || proef.fout} onClick={ok}>Samenvoegen</button></>}>
      <p style={{ marginTop: 0 }}><b>{van.naam}</b> verdwijnt en gaat op in:</p>
      <select className="inp" value={naar} onChange={e => setNaar(e.target.value)} aria-label="Samenvoegen met">
        {opties.map(o => <option key={o.id} value={o.id}>{o.naam}</option>)}
      </select>
      <div style={{ marginTop: 10 }}>{!proef ? <p className="sub">Gevolgen berekenen…</p> : proef.fout ? <p className="note">{proef.fout}</p> : <Verslag v={proef} />}</div>
    </Dialoog>
  );
}

// Alle voorstellen van een lijst in één keer (eerst tonen wat er gebeurt)
function AlleVoorstellen({ lijst, n, onKlaar }) {
  const { melding, bevestig } = useOmgeving();
  const [bezig, setBezig] = useState(false);
  if (!n) return null;
  return (
    <button type="button" className="btn" disabled={bezig} onClick={async () => {
      setBezig(true);
      try {
        const p = await api.post('/filament/catalogus/voorstellen', { lijst, proef: true });
        const tekst = [`${p.hernoemd} hernoemd`, p.verhuisd ? `${p.verhuisd} artikel(en) verhuisd` : null,
          p.samengevoegd.length ? `samengevoegd: ${p.samengevoegd.join(' · ')}` : null].filter(Boolean).join('. ');
        if (await bevestig({ titel: `Alle voorstellen toepassen (${n})`, tekst: `${tekst}.`, bevestigLabel: 'Toepassen' })) {
          await api.post('/filament/catalogus/voorstellen', { lijst }); melding('Voorstellen toegepast.'); await onKlaar();
        }
      } catch (e) { melding(e.message, 'fout'); }
      setBezig(false);
    }}>Alle voorstellen toepassen ({n})</button>
  );
}

function Bewerk({ lijst, x, data, onKlaar, onSluit }) {
  const { melding, bevestig } = useOmgeving();
  const [f, setF] = useState(() => (lijst === 'merken' ? { naam: x.voorstel || x.naam }
    : lijst === 'materialen' ? { basis: x.basis || x.voorstel?.basis || x.naam, soort: x.soort ?? x.voorstel?.soort ?? '' }
      : { basis: x.basis || x.voorstel?.basis || '', officieel: x.officieel ?? x.voorstel?.officieel ?? '', hex: x.hex_voorstel || x.hex || '#888888' }));
  const [samen, setSamen] = useState(false);
  const [bezig, setBezig] = useState(false);
  const zet = k => e => setF(v => ({ ...v, [k]: e.target.value }));
  const naam = lijst === 'merken' ? f.naam : lijst === 'materialen' ? [f.basis, f.soort].map(s => (s || '').trim()).filter(Boolean).join(' ')
    : (f.officieel?.trim() && f.officieel.trim().toLowerCase() !== f.basis.trim().toLowerCase() ? `${f.basis.trim()} (${f.officieel.trim()})` : f.basis.trim());
  const gebruikt = lijst === 'kleuren' ? x.artikelen : x.prijsgroepen;
  if (samen) {
    const opties = data[lijst].filter(o => o.id !== x.id).map(o => ({ id: o.id, naam: o.naam }));
    return <Samenvoegen lijst={lijst} van={x} opties={opties} onKlaar={onKlaar} onSluit={() => setSamen(false)} />;
  }
  async function opslaan() {
    setBezig(true);
    try { await api.put(`/filament/${lijst}/${x.id}`, f); melding('Bewaard.'); await onKlaar(); } catch (e) { melding(e.message, 'fout'); setBezig(false); }
  }
  return (
    <Dialoog titel={x.naam} onSluit={onSluit}
      voet={<>
        {!gebruikt && <button type="button" className="btn ghost" disabled={bezig} onClick={async () => {
          if (!await bevestig({ titel: 'Wissen', tekst: `"${x.naam}" wordt nergens gebruikt. Wissen?`, bevestigLabel: 'Wissen', gevaarlijk: true })) return;
          try { await api.delete(`/filament/${lijst}/${x.id}`); melding('Gewist.'); await onKlaar(); } catch (e) { melding(e.message, 'fout'); }
        }}>Wissen</button>}
        <button type="button" className="btn ghost" onClick={() => setSamen(true)}>Samenvoegen met…</button>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn" onClick={onSluit}>Terug</button>
        <button type="button" className="btn primary" disabled={bezig || !naam} onClick={opslaan}>Bewaren</button>
      </>}>
      {lijst === 'merken' && <><label className="lbl" htmlFor="fc-naam">Merk</label><input id="fc-naam" className="inp" value={f.naam} onChange={zet('naam')} /></>}
      {lijst === 'materialen' && (
        <div className="fgrid">
          <div><label htmlFor="fc-basis">Materiaal</label><input id="fc-basis" className="inp" value={f.basis} onChange={zet('basis')} placeholder="PLA, PLA+, PETG, ASA…" /></div>
          <div><label htmlFor="fc-soort">Soort</label><input id="fc-soort" className="inp" value={f.soort} onChange={zet('soort')} placeholder="Basic, Matte, Silk, Translucent… (leeg = gewoon)" /></div>
        </div>
      )}
      {lijst === 'kleuren' && (
        <div className="fgrid">
          <div><label htmlFor="fc-nl">Kleur (Nederlands)</label><input id="fc-nl" className="inp" value={f.basis} onChange={zet('basis')} placeholder="bv. Zwart" /></div>
          <div><label htmlFor="fc-off">Officiële naam (factuur)</label><input id="fc-off" className="inp" value={f.officieel} onChange={zet('officieel')} placeholder="bv. Black, Army Beige" /></div>
          <div><label htmlFor="fc-hex">Kleurcode</label>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(f.hex) ? f.hex : '#888888'} onChange={zet('hex')} aria-label="Kleur kiezen" style={{ width: 44, height: 32, padding: 0, border: 'none', background: 'none' }} />
              <input id="fc-hex" className="inp mono" value={f.hex} onChange={zet('hex')} style={{ maxWidth: 110 }} />
            </span></div>
        </div>
      )}
      {lijst !== 'merken' && <p className="sub">Nieuwe naam: <b>{naam || '—'}</b></p>}
      <p className="note" style={{ marginBottom: 0 }}>{lijst === 'kleuren' ? `${x.artikelen} artikel(en) gebruiken deze kleur.` : `${x.prijsgroepen} prijsgroep(en), ${x.artikelen} artikel(en).`} Bestaat de nieuwe naam al? Gebruik dan "Samenvoegen met…".</p>
    </Dialoog>
  );
}

function Voorstel({ v }) { return v ? <span className="badge b-info" title="Voorstel">→ {typeof v === 'string' ? v : v.naam}</span> : null; }

// 31-12: kolomfilters (zoals Excel)
const klik = (onOpen, f = x => x) => x => ({ className: 'clk', tabIndex: 0, onClick: () => onOpen(f(x)), onKeyDown: e => { if (e.key === 'Enter') onOpen(f(x)); } });
const telKol = (id, kop, veld) => ({ id, kop, getal: true, klasse: 'r num', waarde: x => x[veld] || 0, cel: x => r(x[veld]) });
const KF_MERKEN = [
  { id: 'naam', kop: 'Merk', waarde: m => m.naam, cel: m => <b>{m.naam}</b> },
  { id: 'status', kop: 'Status', waarde: m => (m.voorstel ? 'voorstel' : !m.prijsgroepen ? 'ongebruikt' : null), cel: m => <><Voorstel v={m.voorstel} />{!m.prijsgroepen && <span className="badge b-neutral">ongebruikt</span>}</> },
  telKol('prijsgroepen', 'Prijsgroepen', 'prijsgroepen'), telKol('artikelen', 'Artikelen', 'artikelen'), telKol('voorraad', 'Rollen', 'voorraad'),
];
const KF_MATERIALEN = [
  { id: 'naam', kop: 'Naam', waarde: m => m.naam, cel: m => <b>{m.naam}</b> },
  { id: 'basis', kop: 'Materiaal', waarde: m => m.basis || m.voorstel?.basis || null, cel: m => m.basis || <span className="sub">{m.voorstel?.basis || '?'}</span> },
  { id: 'soort', kop: 'Soort', waarde: m => (m.nagekeken ? m.soort : m.voorstel?.soort) || null, cel: m => (m.nagekeken ? (m.soort || <span className="sub">—</span>) : <span className="sub">{m.voorstel?.soort || '—'}</span>) },
  { id: 'status', kop: 'Status', waarde: m => (!m.nagekeken ? (m.voorstel && m.voorstel.naam !== m.naam ? 'voorstel' : 'na te kijken') : !m.prijsgroepen ? 'ongebruikt' : null),
    cel: m => <>{!m.nagekeken && (m.voorstel && m.voorstel.naam !== m.naam ? <Voorstel v={m.voorstel} /> : <span className="badge b-warn">na te kijken</span>)}{!m.prijsgroepen && <span className="badge b-neutral">ongebruikt</span>}</> },
  telKol('prijsgroepen', 'Prijsgroepen', 'prijsgroepen'), telKol('artikelen', 'Artikelen', 'artikelen'), telKol('voorraad', 'Rollen', 'voorraad'),
];
const KF_KLEUREN = [
  { id: 'naam', kop: 'Kleur', waarde: k => k.naam, cel: k => <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><Kleurbol hex={k.zonder_kleurcode ? null : k.hex} /><b>{k.naam}</b></span> },
  { id: 'basis', kop: 'Nederlands', waarde: k => k.basis || k.voorstel?.basis || null, cel: k => k.basis || <span className="sub">{k.voorstel?.basis || '?'}</span> },
  { id: 'officieel', kop: 'Officieel', waarde: k => (k.nagekeken ? k.officieel : k.voorstel?.officieel) || null, cel: k => (k.nagekeken ? (k.officieel || <span className="sub">—</span>) : <span className="sub">{k.voorstel?.officieel || '—'}</span>) },
  { id: 'status', kop: 'Status', waarde: k => (!k.nagekeken ? (k.voorstel && k.voorstel.naam !== k.naam ? 'voorstel' : 'na te kijken') : k.zonder_kleurcode && k.artikelen ? 'geen kleurcode' : !k.artikelen ? 'ongebruikt' : null),
    cel: k => <>{!k.nagekeken && (k.voorstel && k.voorstel.naam !== k.naam ? <Voorstel v={k.voorstel} /> : <span className="badge b-warn">na te kijken</span>)}
      {k.zonder_kleurcode && !!k.artikelen && <span className="badge b-warn">geen kleurcode</span>}{!k.artikelen && <span className="badge b-neutral">ongebruikt</span>}</> },
  telKol('artikelen', 'Artikelen', 'artikelen'), telKol('voorraad', 'Rollen', 'voorraad'),
];
const KF_GROEPEN = [
  { id: 'merk', kop: 'Merk', waarde: t => t.merk, cel: t => <b>{t.merk}</b> },
  { id: 'materiaal', kop: 'Materiaal', waarde: t => t.materiaal },
  telKol('artikelen', 'Artikelen', 'artikelen'), telKol('voorraad', 'Rollen', 'voorraad'),
];

function Lijsten({ tab, data, onOpen, herlaad }) {
  if (tab === 'merken') return (
    <>
      <div className="fc-kop"><AlleVoorstellen lijst="merken" n={data.merken.filter(m => m.voorstel).length} onKlaar={herlaad} /></div>
      <FilterTabel rijen={data.merken} kolommen={KF_MERKEN} opslag="filament-merken" sleutel={m => m.id} rijProps={klik(onOpen)} />
    </>
  );
  if (tab === 'materialen') return (
    <>
      <div className="fc-kop"><AlleVoorstellen lijst="materialen" n={data.materialen.filter(m => m.voorstel).length} onKlaar={herlaad} /></div>
      <FilterTabel rijen={data.materialen} kolommen={KF_MATERIALEN} opslag="filament-materialen" sleutel={m => m.id} rijProps={klik(onOpen)} />
    </>
  );
  if (tab === 'kleuren') return (
    <>
      <div className="fc-kop"><AlleVoorstellen lijst="kleuren" n={data.kleuren.filter(k => k.voorstel).length} onKlaar={herlaad} /></div>
      <FilterTabel rijen={data.kleuren} kolommen={KF_KLEUREN} opslag="filament-kleuren" sleutel={k => k.id} rijProps={klik(onOpen)} />
    </>
  );
  if (tab === 'prijsgroepen') return (
    <>
      <p className="sub" style={{ marginTop: 0 }}>Een prijsgroep = merk + materiaal (prijs per kg en min/max rollen in Instellingen → Materiaalprijzen). Samenvoegen is per merk, bv. "eSUN PLA" in "eSUN PLA Basic".</p>
      <FilterTabel rijen={data.prijsgroepen} kolommen={KF_GROEPEN} opslag="filament-prijsgroepen" sleutel={t => t.id} rijProps={klik(onOpen, t => ({ ...t, naam: `${t.merk} ${t.materiaal}` }))} />
    </>
  );
  return null;
}

function Nazicht({ data, setTab, onSamen, herlaad }) {
  const { melding } = useOmgeving();
  const n = data.nazicht;
  const punt = (aantalX, tekst, tab) => (aantalX ? <li><b>{aantalX}</b> {tekst} {tab && <button type="button" className="btn klein ghost" onClick={() => setTab(tab)}>Bekijken</button>}</li> : null);
  const alles = n.merken_voorstel + n.materialen_open + n.kleuren_open + n.kleuren_zonder_code + n.dubbels + n.zonder_prijs.length + n.merken_ontbreken.length + (n.verdachte_prijs?.length || 0);
  return (
    <div>
      {!alles ? <p><b>Alles in orde.</b> Geen dubbels, alle namen nagekeken.</p> : (
        <ul className="fc-punten">
          {punt(n.dubbels, `groep${n.dubbels === 1 ? '' : 'en'} mogelijk dubbele artikelen (hieronder)`)}
          {punt(n.merken_voorstel, 'merk(en) met een andere schrijfwijze voorgesteld', 'merken')}
          {punt(n.merken_ontbreken.length, `merk(en) nog niet in de lijst: ${n.merken_ontbreken.join(', ')}`, 'merken')}
          {punt(n.materialen_open, 'materiaal/materialen nog na te kijken (materiaal + soort)', 'materialen')}
          {punt(n.kleuren_open, 'kleur(en) nog na te kijken (Nederlands + officiële naam)', 'kleuren')}
          {punt(n.kleuren_zonder_code, 'gebruikte kleur(en) zonder kleurcode', 'kleuren')}
          {punt(n.ongebruikt, 'ongebruikte naam/namen (wissen kan)')}
          {punt(n.zonder_prijs.length, 'artikel(en) met rollen zonder aankoopprijs (tellen als € 0 in de voorraadwaarde)')}
          {punt(n.verdachte_prijs?.length || 0, 'artikel(en) met een verdachte prijs per kg (bv. een 200 g-rol als 1 kg ingeboekt)')}
        </ul>
      )}
      {!!data.dubbels.length && <h4 className="tussenkop">Mogelijk dubbele artikelen</h4>}
      {data.dubbels.map((g) => (
        <div key={g.map(a => a.id).join('-')} className="fc-dubbel">
          {g.map(a => (
            <div key={a.id} className="fc-dubbel-rij">
              <Kleurbol hex={a.hex === '#888888' ? null : a.hex} />
              <Link naar={`/voorraad/artikelen/${a.id}`}>{a.weergave}</Link>
              <span className="sub num">{aantal(a.voorraad)} rol{a.voorraad === 1 ? '' : 'len'} · {a.gebruik}× gebruikt</span>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn klein ghost" onClick={() => onSamen(a, g)}>Opnemen in…</button>
            </div>
          ))}
          <div className="fc-dubbel-voet">
            <button type="button" className="btn klein" onClick={async () => {
              try { await api.post('/filament/catalogus/geen-dubbel', { ids: g.map(a => a.id) }); melding('Bevestigd als aparte artikelen: wordt niet meer gemeld.'); await herlaad(); }
              catch (e) { melding(e.message, 'fout'); }
            }}>Geen dubbel: aparte kleuren</button>
          </div>
        </div>
      ))}
      {!!data.dubbels.length && <p className="note">Zelfde merk, materiaal en basiskleur. Is het dezelfde rol? "Opnemen in…" brengt voorraad, aankopen, mutaties en gebruik samen in het andere artikel. Verschillende kleuren of producten? Kies "Geen dubbel: aparte kleuren", dan verdwijnt de groep uit deze lijst.</p>}
      {!!n.verdachte_prijs?.length && <>
        <h4 className="tussenkop">Verdachte prijs per kg</h4>
        <p className="sub" style={{ marginTop: 0 }}>Aankoopprijs per rol ÷ rolgewicht onder € 8/kg of boven € 60/kg. Meestal een rolletje van 200 g dat als 1 kg staat, of een prijs die niet per rol is.</p>
        {n.verdachte_prijs.map(a => (
          <div key={a.id} className="fc-dubbel">
            <div className="fc-dubbel-rij"><Link naar={`/voorraad/artikelen/${a.id}`}>{a.weergave}</Link><span className="sub">rolgewicht {aantal(a.rolgewicht)} g{a.eigen_rol ? '' : ' (prijsgroep)'}</span></div>
            {a.partijen.map(p => <div key={p.id} className="sub" style={{ paddingLeft: 4 }}>{datum(p.ontvangen_op)}: {euro(p.prijs_per_eenheid)} per rol = <b>{euro(p.per_kg)}/kg</b> · {aantal(p.aantal_ontvangen)} ontvangen, {aantal(p.aantal_resterend)} over</div>)}
            <div className="fc-dubbel-voet" style={{ gap: 6 }}>
              {a.te_laag && a.rolgewicht !== 200 && <button type="button" className="btn klein primary" onClick={async () => {
                try { await api.put(`/voorraad/artikelen/${a.id}/rolgewicht`, { rol_g: 200 }); melding(`${a.weergave}: rolgewicht 200 g.`); await herlaad(); } catch (e) { melding(e.message, 'fout'); }
              }}>Is een 200 g-rol</button>}
              <Link naar={`/voorraad/artikelen/${a.id}`} className="btn klein">Rolgewicht of prijs aanpassen</Link>
              <button type="button" className="btn klein ghost" onClick={async () => {
                try { await api.post('/filament/catalogus/prijs-ok', { partijen: a.partijen.map(p => p.id) }); melding('Bevestigd: wordt niet meer gemeld.'); await herlaad(); } catch (e) { melding(e.message, 'fout'); }
              }}>Klopt</button>
            </div>
          </div>
        ))}
        <p className="note">Heb je van deze kleur ook rollen van 1 kg? Maak dan een tweede artikel met rolgewicht 200 en zet de voorraad juist; "Is een 200 g-rol" zet het hele artikel op 200 g.</p>
      </>}
      {!!n.zonder_prijs.length && <>
        <h4 className="tussenkop">Rollen zonder aankoopprijs</h4>
        <p className="sub" style={{ marginTop: 0 }}>Vul de aankoopprijs per rol of stuk in, incl. btw (zoals op de factuur). Ze komt bij de partijen zonder prijs en, als die bij een aankoop horen, ook op die aankoopregel.</p>
        <ul className="fc-punten">{n.zonder_prijs.map(a => <li key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Link naar={`/voorraad/artikelen/${a.id}`}>{a.weergave}</Link> <span className="sub">({a.rollen} partij{a.rollen === 1 ? '' : 'en'})</span>
          <PrijsInvullen artikelId={a.id} label={`Prijs ${a.weergave}`} onKlaar={herlaad} /></li>)}</ul>
      </>}
    </div>
  );
}

export default function Filamentcatalogus() {
  const { data, fout, laden, herlaad } = useData('/filament/catalogus');
  const { melding } = useOmgeving();
  const [tab, setTab] = useState('nazicht');
  const [open, setOpen] = useState(null);
  const [samen, setSamen] = useState(null);   // { lijst, van, opties }
  const klaar = async () => { setOpen(null); setSamen(null); await herlaad(); };
  const nieuwMerk = async () => {
    const naam = window.prompt('Naam van het nieuwe merk');
    if (!naam?.trim()) return;
    try { await api.post('/filament/merken', { naam: naam.trim() }); melding('Merk toegevoegd.'); await herlaad(); } catch (e) { melding(e.message, 'fout'); }
  };
  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Filamentcatalogus' }]} rechts={tab === 'merken' ? <button type="button" className="btn primary" onClick={nieuwMerk}>Nieuw merk</button> : null} />
      <div className="page">
        {fout ? <Fout tekst={fout} /> : !data && laden ? <Laden /> : (
          <div className="panel"><div className="pbody">
            <Tabs tabs={TABS.map(([id, l]) => [id, id === 'nazicht' && data.nazicht.dubbels ? `${l} (${data.nazicht.dubbels})` : l])} actief={tab} onKies={setTab} />
            <div className="tabelvak" style={{ marginTop: 12 }}>
              {tab === 'nazicht'
                ? <Nazicht data={data} setTab={setTab} herlaad={herlaad} onSamen={(a, g) => setSamen({ lijst: 'artikelen', van: { id: a.id, naam: a.weergave }, opties: g.filter(x => x.id !== a.id).sort((x, y) => y.gebruik - x.gebruik || y.voorraad - x.voorraad).map(x => ({ id: x.id, naam: `${x.weergave} (${aantal(x.voorraad)} rollen)` })) })} />
                : <Lijsten tab={tab} data={data} herlaad={herlaad} onOpen={x => (tab === 'prijsgroepen'
                  ? setSamen({ lijst: 'prijsgroepen', van: x, opties: data.prijsgroepen.filter(t => t.id !== x.id).sort((a, b) => (b.merk_id === x.merk_id) - (a.merk_id === x.merk_id)).map(t => ({ id: t.id, naam: `${t.merk} ${t.materiaal}` })) })
                  : setOpen(x))} />}
            </div>
          </div></div>
        )}
      </div>
      {open && <Bewerk lijst={tab} x={open} data={data} onKlaar={klaar} onSluit={() => setOpen(null)} />}
      {samen && <Samenvoegen {...samen} onKlaar={klaar} onSluit={() => setSamen(null)} />}
    </>
  );
}
