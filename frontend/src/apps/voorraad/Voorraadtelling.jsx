import { useEffect, useMemo, useRef, useState } from 'react';
import { api, BASE } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Chip, Laden, Fout } from '../../schil/Weergaven.jsx';
import { aantal, uitInvoer, datum } from '../../lib/formaat.js';
import { ArtikelNaam, Kleurstaal } from './ArtikelenLijst.jsx';
import { eenheid } from './artikel.js';
import { useKolomFilter, KolomFilterBalk } from '../../components/KolomFilter.jsx';

// 31-12: open / in gebruik bijhouden bij filament, en bij artikels met "Aangebroken bijhouden" (tape, folie, …)
const heeftOpen = a => a.type === 'filament' || !!a.open_bijhouden;

// Voorraadtelling (Odoo: "Physical Inventory"): tel wat er ligt, vul het
// getelde aantal in, en boek alle verschillen in één keer als correctie.
// Leeg laten = niet geteld = niets veranderen.
export default function Voorraadtelling() {
  const { melding, bevestig, zetVuil } = useOmgeving();
  const { data, fout, laden, herlaad } = useData('/voorraad/artikelen');
  const { data: gekocht } = useData('/voorraad/telling/gekocht');   // 24-12: gekocht per artikel → verbruik
  const [geteld, setGeteld] = useState({});      // artikel_id → tekst
  const [zoek, setZoek] = useState('');
  const [type, setType] = useState(null);
  const [enkelVerschil, setEnkelVerschil] = useState(false);
  const [bezig, setBezig] = useState(false);
  // 23-12: aantal rollen open / in gebruik — wordt bewaard met "Telling verwerken"
  // (na het inboeken van de getelde aantallen, zodat een nieuwe rol meteen open kan)
  const [open, setOpen] = useState({});          // artikel_id → tekst in het veld (enkel gewijzigd)
  const invoer = useRef(null);


  const artikelen = useMemo(() => (data || []).filter(a => a.type !== 'dienst'), [data]);
  const verschil = a => { const g = uitInvoer(geteld[a.id]); return g === null || Number.isNaN(g) ? null : Math.round((g - a.voorraad) * 1e4) / 1e4; };
  const ongeldig = artikelen.filter(a => { const g = uitInvoer(geteld[a.id]); return Number.isNaN(g) || (g !== null && g < 0); });
  const teBoeken = artikelen.filter(a => { const v = verschil(a); return v !== null && v !== 0 && !ongeldig.includes(a); });
  // rollen open: gewijzigd t.o.v. het systeem; fout als geen geheel getal of meer dan (geteld of systeem)
  const openGetal = a => { const t = String(open[a.id] ?? '').trim(); return t === '' ? 0 : Number(t.replace(',', '.')); };
  const openGewijzigd = artikelen.filter(a => a.id in open && openGetal(a) !== (a.rollen_open || 0));
  const openFout = openGewijzigd.filter(a => { const n = openGetal(a); const g = uitInvoer(geteld[a.id]); const max = g === null || Number.isNaN(g) ? a.voorraad : g; return !Number.isInteger(n) || n < 0 || n > Math.ceil(max - 1e-9); });
  const teVerwerken = artikelen.filter(a => teBoeken.includes(a) || openGewijzigd.includes(a));
  const ingevuld = Object.values(geteld).some(v => String(v).trim() !== '') || openGewijzigd.length > 0;
  useEffect(() => { zetVuil(ingevuld); return () => zetVuil(false); }, [ingevuld, zetVuil]);

  const basis = artikelen.filter(a => {
    const q = zoek.trim().toLowerCase();
    return (!type || a.type === type) && (!enkelVerschil || teVerwerken.includes(a))
      && (!q || [a.weergave, a.categorie, a.locatie].some(v => String(v || '').toLowerCase().includes(q)));
  });
  // 31-12: kolomfilters (zoals Excel); Geteld/Verschil volgen wat je invult
  const groepVan = a => (a.type === 'filament' ? (a.merk || 'Filament') : 'Artikelen');
  const kfKolommen = useMemo(() => {
    const getal = t => { const g = uitInvoer(t); return g === null || Number.isNaN(g) ? null : g; };
    return [
      { id: 'naam', kop: 'Artikel', waarde: a => (a.type === 'filament' ? `${a.materiaal} · ${a.kleur}` : a.weergave) },
      { id: 'groep', kop: 'Merk / groep', waarde: groepVan },
      { id: 'categorie', kop: 'Categorie', waarde: a => a.categorie || null },
      { id: 'locatie', kop: 'Locatie', waarde: a => a.locatie || null },
      { id: 'gekocht', kop: 'Gekocht', getal: true, waarde: a => gekocht?.[a.id]?.gekocht ?? null },
      { id: 'systeem', kop: 'Systeem', getal: true, waarde: a => a.voorraad },
      { id: 'geteld', kop: 'Geteld', getal: true, waarde: a => getal(geteld[a.id]) },
      { id: 'verschil', kop: 'Verschil', getal: true, waarde: a => { const g = getal(geteld[a.id]); return g === null ? null : Math.round((g - a.voorraad) * 1e4) / 1e4; } },
      { id: 'open', kop: 'Open', getal: true, waarde: a => (heeftOpen(a) ? (a.rollen_open || 0) : null) },
    ];
  }, [geteld, gekocht]);
  const kf = useKolomFilter(basis, kfKolommen, 'voorraad-telling');
  const zichtbaar = kf.rijen;

  // 23-12: filament per merk gegroepeerd (merk · materiaal soort · kleur), daarna de artikelen.
  // 31-12: zelf gesorteerd op een kolom → één lijst zonder groepen (zoals Excel)
  const groepen = [];
  if (kf.gesorteerd) groepen.push({ titel: null, rijen: zichtbaar });
  else for (const a of zichtbaar) {
    const titel = a.type === 'filament' ? (a.merk || 'Filament') : 'Artikelen';
    const g = groepen.find(x => x.titel === titel) || (groepen.push({ titel, filament: a.type === 'filament', rijen: [] }), groepen.at(-1));
    g.rijen.push(a);
  }
  if (!kf.gesorteerd) groepen.sort((x, y) => (x.filament === y.filament ? x.titel.localeCompare(y.titel, 'nl', { sensitivity: 'base' }) : x.filament ? -1 : 1));

  async function verwerk() {
    if (ongeldig.length) { melding('Vul geldige aantallen in (getal ≥ 0) of laat het veld leeg.', 'fout'); return; }
    if (openFout.length) { melding(`Rollen open: een geheel getal, niet meer dan het aantal rollen (${openFout.map(a => a.weergave).join(', ')}).`, 'fout'); return; }
    if (!await bevestig({
      titel: 'Telling verwerken',
      tekst: [teBoeken.length ? `${teBoeken.length} artikel(en) krijgen een correctie naar het getelde aantal (in de mutaties en de historiek).` : null, openGewijzigd.length ? `Bij ${openGewijzigd.length} artikel(en) wijzigt het aantal open rollen.` : null].filter(Boolean).join(' '),
      bevestigLabel: 'Verwerken',
    })) return;
    setBezig(true);
    try {
      const r = await api.post('/voorraad/telling', { regels: teVerwerken.map(a => ({ artikel_id: a.id, geteld: teBoeken.includes(a) ? uitInvoer(geteld[a.id]) : '',
        ...(openGewijzigd.includes(a) ? { rollen_open: openGetal(a) } : {}) })) });
      setGeteld({}); setOpen({}); zetVuil(false);
      await herlaad();
      melding(`Telling verwerkt: ${r.aangepast.length} artikel(en) aangepast${r.open ? `, ${r.open} keer rollen open gewijzigd` : ''}.`);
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
      if (r.open?.length) setOpen(o => ({ ...o, ...Object.fromEntries(r.open.map(x => [x.artikel_id, String(x.rollen_open)])) }));   // 31-12
      melding(`${r.regels.length} getelde artikel(en) ingelezen${r.open?.length ? `, bij ${r.open.length} een ander aantal rollen open` : ''}.${r.fouten.length ? ` Overgeslagen: ${r.fouten.join('; ')}.` : ''} Kijk na en kies "Telling verwerken".`, r.fouten.length ? 'fout' : undefined);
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
          <button type="button" className="btn primary" disabled={bezig || !teVerwerken.length} onClick={verwerk}>Telling verwerken{teVerwerken.length ? ` (${teVerwerken.length})` : ''}</button>
          {ingevuld && <button type="button" className="btn" disabled={bezig} onClick={() => { setGeteld({}); setOpen({}); }}>Wissen</button>}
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
            <KolomFilterBalk kf={kf} />
            <div className="trij kop">
              <span className="kf-reeks">{kf.kop('naam')}{kf.kop('groep')}{kf.kop('categorie')}{kf.kop('locatie')}{kf.kop('gekocht')}</span>
              <span className="r">{kf.kop('systeem')}</span><span className="r">{kf.kop('geteld')}</span><span className="r">{kf.kop('verschil')}</span>
              <span className="c" title="Hoeveel rollen open / in gebruik">{kf.kop('open')}</span></div>
            {groepen.map(g => <div key={g.titel || 'alles'}>
            {g.titel && <div className="trij groep"><span>{g.titel} <span className="sub">({g.rijen.length})</span></span></div>}
            {g.rijen.map(a => {
              const v = verschil(a);
              const fout2 = ongeldig.includes(a);
              return (
                <div className="trij" key={a.id}>
                  <span className="art">{a.type === 'filament'
                    ? <span className="artnaam"><Kleurstaal hex={a.kleur_hex} /><b>{kf.gesorteerd && a.merk ? `${a.merk} · ` : ''}{a.materiaal} · {a.kleur}</b></span>
                    : <ArtikelNaam a={a} />}
                    <span className="sub">{[a.categorie, a.locatie, heeftOpen(a) && a.rollen_open > 0 && a.rol_open_op ? `${a.rollen_open} open sinds ${datum(a.rol_open_op)}` : null].filter(Boolean).join(' · ') || ' '}</span>
                    {(() => {   // 24-12: gekocht en (na het tellen) verbruikt
                      const k = gekocht?.[a.id];
                      if (!k) return null;
                      const g = uitInvoer(geteld[a.id]);
                      const verbruikt = g === null || Number.isNaN(g) ? null : Math.round((k.gekocht - g) * 1e4) / 1e4;
                      return <span className="sub" title={`${k.aankopen} aankoop${k.aankopen === 1 ? '' : 'en'}${k.eerste ? `, ${datum(k.eerste)}${k.laatste !== k.eerste ? ` – ${datum(k.laatste)}` : ''}` : ''}`}>
                        Gekocht: {aantal(k.gekocht)}{k.leverancier ? ` (${k.leverancier}${k.aankopen > 1 ? ' e.a.' : ''})` : ''}{verbruikt !== null && verbruikt >= 0 ? <> → <b>{aantal(verbruikt)} verbruikt</b></> : verbruikt !== null ? ' → meer geteld dan gekocht' : ''}</span>;
                    })()}</span>
                  <span className="r num sys">{aantal(a.voorraad)} <span className="sub">{eenheid(a.voorraad, a.eenheid)}</span></span>
                  <span className="r">
                    <label className="sr-only" htmlFor={`t-${a.id}`}>Geteld: {a.weergave}</label>
                    <input id={`t-${a.id}`} className={`inp num${fout2 ? ' fout' : ''}`} inputMode="decimal" placeholder="—"
                      value={geteld[a.id] ?? ''} onChange={e => setGeteld(g => ({ ...g, [a.id]: e.target.value }))} />
                  </span>
                  <span className={`r num vs ${v > 0 ? 'plus' : v < 0 ? 'min' : ''}`}>{v === null || fout2 ? '' : v === 0 ? '✓' : `${v > 0 ? '+' : '−'}${aantal(Math.abs(v))}`}</span>
                  <span className="c">{heeftOpen(a) && <input className={`inp num${openFout.includes(a) ? ' fout' : openGewijzigd.includes(a) ? ' gewijzigd' : ''}`} inputMode="numeric" aria-label={`Open: ${a.weergave}`} placeholder="0"
                    value={a.id in open ? open[a.id] : (a.rollen_open || '')} onChange={e => setOpen(o => ({ ...o, [a.id]: e.target.value }))} />}</span>
                </div>
              );
            })}
            </div>)}
            {zichtbaar.length === 0 && <div className="leeg">Niets gevonden.</div>}
          </div>
          <p className="note" style={{ margin: 0 }}>Leeg laten = niet geteld, er verandert niets. Meer dan het systeem: er komt een partij bij aan de laatst gekende prijs. Minder: er gaat af van de oudste partij (FIFO). "Open" = hoeveel van die rollen aangebroken / in gebruik zijn; wordt bewaard met "Telling verwerken" (na de getelde aantallen) en telt één af als je een rol leegmeldt.</p>
        </div>
      )}
    </>
  );
}
