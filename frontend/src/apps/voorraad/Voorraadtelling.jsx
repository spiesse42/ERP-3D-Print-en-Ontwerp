import { useEffect, useMemo, useRef, useState } from 'react';
import { api, BASE } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Chip, Laden, Fout } from '../../schil/Weergaven.jsx';
import { aantal, uitInvoer, datum } from '../../lib/formaat.js';
import { ArtikelNaam, Kleurstaal } from './ArtikelenLijst.jsx';
import { eenheid } from './artikel.js';

// Voorraadtelling (Odoo: "Physical Inventory"): tel wat er ligt, vul het
// getelde aantal in, en boek alle verschillen in één keer als correctie.
// Leeg laten = niet geteld = niets veranderen.
export default function Voorraadtelling() {
  const { melding, bevestig, zetVuil } = useOmgeving();
  const { data, fout, laden, herlaad } = useData('/voorraad/artikelen');
  const [geteld, setGeteld] = useState({});      // artikel_id → tekst
  const [zoek, setZoek] = useState('');
  const [type, setType] = useState(null);
  const [enkelVerschil, setEnkelVerschil] = useState(false);
  const [bezig, setBezig] = useState(false);
  // 23-12: aantal rollen open / in gebruik (meteen bewaard bij verlaten van het veld)
  const [open, setOpen] = useState({});          // artikel_id → tekst in het veld
  const [bewaardOpen, setBewaardOpen] = useState({});   // artikel_id → { rollen_open, rol_open_op } na bewaren
  const invoer = useRef(null);
  const openNu = a => bewaardOpen[a.id] || { rollen_open: a.rollen_open || 0, rol_open_op: a.rol_open_op };
  async function bewaarOpen(a) {
    if (!(a.id in open)) return;
    const t = String(open[a.id]).trim();
    if ((t === '' ? 0 : Number(t.replace(',', '.'))) === openNu(a).rollen_open) { setOpen(o => { const n = { ...o }; delete n[a.id]; return n; }); return; }
    try {
      const r = await api.put(`/voorraad/artikelen/${a.id}/rol-open`, { aantal: t });
      setBewaardOpen(b => ({ ...b, [a.id]: r }));
      setOpen(o => { const n = { ...o }; delete n[a.id]; return n; });
    } catch (e) { melding(e.message, 'fout'); setOpen(o => { const n = { ...o }; delete n[a.id]; return n; }); }
  }

  const artikelen = useMemo(() => (data || []).filter(a => a.type !== 'dienst'), [data]);
  const verschil = a => { const g = uitInvoer(geteld[a.id]); return g === null || Number.isNaN(g) ? null : Math.round((g - a.voorraad) * 1e4) / 1e4; };
  const ongeldig = artikelen.filter(a => { const g = uitInvoer(geteld[a.id]); return Number.isNaN(g) || (g !== null && g < 0); });
  const teBoeken = artikelen.filter(a => { const v = verschil(a); return v !== null && v !== 0 && !ongeldig.includes(a); });
  const ingevuld = Object.values(geteld).some(v => String(v).trim() !== '');
  useEffect(() => { zetVuil(ingevuld); return () => zetVuil(false); }, [ingevuld, zetVuil]);

  const zichtbaar = artikelen.filter(a => {
    const q = zoek.trim().toLowerCase();
    return (!type || a.type === type) && (!enkelVerschil || teBoeken.includes(a))
      && (!q || [a.weergave, a.categorie, a.locatie].some(v => String(v || '').toLowerCase().includes(q)));
  });

  // 23-12: filament per merk gegroepeerd (merk · materiaal soort · kleur), daarna de artikelen
  const groepen = [];
  for (const a of zichtbaar) {
    const titel = a.type === 'filament' ? (a.merk || 'Filament') : 'Artikelen';
    const g = groepen.find(x => x.titel === titel) || (groepen.push({ titel, filament: a.type === 'filament', rijen: [] }), groepen.at(-1));
    g.rijen.push(a);
  }
  groepen.sort((x, y) => (x.filament === y.filament ? x.titel.localeCompare(y.titel, 'nl', { sensitivity: 'base' }) : x.filament ? -1 : 1));

  async function verwerk() {
    if (ongeldig.length) { melding('Vul geldige aantallen in (getal ≥ 0) of laat het veld leeg.', 'fout'); return; }
    if (!await bevestig({
      titel: 'Telling verwerken',
      tekst: `${teBoeken.length} artikel(en) krijgen een correctie naar het getelde aantal. Dit komt in de mutaties en in de historiek van elk artikel.`,
      bevestigLabel: 'Verwerken',
    })) return;
    setBezig(true);
    try {
      const r = await api.post('/voorraad/telling', { regels: teBoeken.map(a => ({ artikel_id: a.id, geteld: uitInvoer(geteld[a.id]) })) });
      setGeteld({}); zetVuil(false);
      await herlaad();
      melding(`Telling verwerkt: ${r.aangepast.length} artikel(en) aangepast.`);
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); }
  }

  // 23-11: ingevulde tellingslijst (Excel) → de kolom "Geteld" hier invullen; nakijken en dan verwerken
  async function leesIn(bestand) {
    if (!bestand) return;
    setBezig(true);
    try {
      const fd = new FormData(); fd.append('bestand', bestand);
      const r = await api.upload('/voorraad/telling/inlezen', fd);
      setGeteld(g => ({ ...g, ...Object.fromEntries(r.regels.map(x => [x.artikel_id, String(x.geteld).replace('.', ',')])) }));
      melding(`${r.regels.length} getelde artikel(en) ingelezen.${r.fouten.length ? ` Overgeslagen: ${r.fouten.join('; ')}.` : ''} Kijk na en kies "Telling verwerken".`, r.fouten.length ? 'fout' : undefined);
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); if (invoer.current) invoer.current.value = ''; }
  }

  const facetten = [];
  if (type) facetten.push({ label: type === 'filament' ? 'Filament' : 'Artikelen', onWeg: () => setType(null) });
  if (enkelVerschil) facetten.push({ label: 'Met verschil', onWeg: () => setEnkelVerschil(false) });

  return (
    <>
      <ControlePaneel
        kruimels={[{ label: 'Voorraadtelling' }]}
        zoek={zoek} onZoek={setZoek} facetten={facetten}
        acties={<>
          <button type="button" className="btn primary" disabled={bezig || !teBoeken.length} onClick={verwerk}>Telling verwerken{teBoeken.length ? ` (${teBoeken.length})` : ''}</button>
          {ingevuld && <button type="button" className="btn" disabled={bezig} onClick={() => setGeteld({})}>Wissen</button>}
          <a className="btn" href={`${BASE}/voorraad/telling.xlsx`} download title="Lijst van alle artikels met de voorraad volgens het systeem en een lege kolom Geteld, om af te drukken of in te vullen">Tellingslijst (Excel)</a>
          <label className="btn" htmlFor="telling-inlezen" title="De ingevulde tellingslijst terug inlezen: de getelde aantallen komen hieronder, daarna nakijken en verwerken">{bezig ? 'Bezig…' : 'Telling inlezen…'}</label>
          <input ref={invoer} id="telling-inlezen" type="file" className="sr-only" accept=".xlsx" disabled={bezig} onChange={e => leesIn(e.target.files?.[0])} />
        </>}
        filters={<>
          <Chip aan={type === 'filament'} onClick={() => setType(x => (x === 'filament' ? null : 'filament'))}>Filament</Chip>
          <Chip aan={type === 'artikel'} onClick={() => setType(x => (x === 'artikel' ? null : 'artikel'))}>Artikelen</Chip>
          <Chip aan={enkelVerschil} onClick={() => setEnkelVerschil(x => !x)}>Met verschil</Chip>
        </>}
        teller={data ? `${zichtbaar.length} / ${artikelen.length}` : null}
      />
      {fout ? <Fout tekst={fout} /> : !data && laden ? <Laden /> : artikelen.length === 0 ? (
        <div className="leeg"><b>Nog geen artikelen met voorraad.</b>Maak eerst artikelen aan onder Artikelen.</div>
      ) : (
        <div className="page">
          <div className="panel telling">
            <div className="trij kop" aria-hidden="true"><span>Artikel</span><span className="c" title="Hoeveel rollen open / in gebruik">Open</span><span className="r">Systeem</span><span className="r">Geteld</span><span className="r">Verschil</span></div>
            {groepen.map(g => <div key={g.titel}>
            <div className="trij groep"><span>{g.titel} <span className="sub">({g.rijen.length})</span></span></div>
            {g.rijen.map(a => {
              const v = verschil(a);
              const fout2 = ongeldig.includes(a);
              return (
                <div className="trij" key={a.id}>
                  <span className="art">{a.type === 'filament'
                    ? <span className="artnaam"><Kleurstaal hex={a.kleur_hex} /><b>{a.materiaal} · {a.kleur}</b></span>
                    : <ArtikelNaam a={a} />}
                    <span className="sub">{[a.categorie, a.locatie, a.type === 'filament' && openNu(a).rollen_open > 0 && openNu(a).rol_open_op ? `${openNu(a).rollen_open} open sinds ${datum(openNu(a).rol_open_op)}` : null].filter(Boolean).join(' · ') || ' '}</span></span>
                  <span className="c">{a.type === 'filament' && <input className="inp num" inputMode="numeric" aria-label={`Rollen open: ${a.weergave}`} placeholder="0"
                    value={a.id in open ? open[a.id] : (openNu(a).rollen_open || '')} onChange={e => setOpen(o => ({ ...o, [a.id]: e.target.value }))}
                    onBlur={() => bewaarOpen(a)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}</span>
                  <span className="r num sys">{aantal(a.voorraad)} <span className="sub">{eenheid(a.voorraad, a.eenheid)}</span></span>
                  <span className="r">
                    <label className="sr-only" htmlFor={`t-${a.id}`}>Geteld: {a.weergave}</label>
                    <input id={`t-${a.id}`} className={`inp num${fout2 ? ' fout' : ''}`} inputMode="decimal" placeholder="—"
                      value={geteld[a.id] ?? ''} onChange={e => setGeteld(g => ({ ...g, [a.id]: e.target.value }))} />
                  </span>
                  <span className={`r num vs ${v > 0 ? 'plus' : v < 0 ? 'min' : ''}`}>{v === null || fout2 ? '' : v === 0 ? '✓' : `${v > 0 ? '+' : '−'}${aantal(Math.abs(v))}`}</span>
                </div>
              );
            })}
            </div>)}
            {zichtbaar.length === 0 && <div className="leeg">Niets gevonden.</div>}
          </div>
          <p className="note" style={{ margin: 0 }}>Leeg laten = niet geteld, er verandert niets. Meer dan het systeem: er komt een partij bij aan de laatst gekende prijs. Minder: er gaat af van de oudste partij (FIFO). "Open" = hoeveel van die rollen aangebroken / in gebruik zijn; wordt meteen bewaard (los van de telling) en telt één af als je een rol leegmeldt.</p>
        </div>
      )}
    </>
  );
}
