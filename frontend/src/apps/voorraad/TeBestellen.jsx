import { useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Chip, Lijst, Laden, Fout } from '../../schil/Weergaven.jsx';
import { euro, aantal, naarInvoer } from '../../lib/formaat.js';
import { Dialoog } from '../../schil/Omgeving.jsx';
import { Link } from '../../schil/Schil.jsx';
import { ArtikelNaam } from './ArtikelenLijst.jsx';
import { useKolomFilter, KolomFilterBalk } from '../../components/KolomFilter.jsx';
import { eenheid } from './artikel.js';

// "Te bestellen / te produceren": één berekening in de backend
// (domein/voorraad.js). Hier tonen, groeperen, en (stap 3b) de gekozen
// regels omzetten naar conceptaankopen: één per voorkeursleverancier.
// Zelf printen → printopdracht (stap 6c): maakt een dossier "Eigen product"
// met een printregel (de vorige keer als sjabloon) en plant de opdracht.
export function PrintopdrachtDialoog({ a, onSluit }) {
  const { navigeer, melding } = useOmgeving();
  const { data: printers } = useData('/printers');
  // 06-10: met een printprofiel → printer van het profiel, opdrachten per plaat
  const { data: pp } = useData(`/productie/printprofiel/${a.id}`);
  const profiel = pp?.profiel;
  // 21-10: profiel uit meerdere platen → één printregel per plaat (eigen printer per plaat)
  const platen = !profiel ? [] : Array.isArray(profiel.platen) && profiel.platen.length ? profiel.platen : [profiel];
  const [f, setF] = useState({ aantal: naarInvoer(a.voorstel), printer_id: '' });
  const printerId = f.printer_id || (platen[0]?.printer_id ? String(platen[0].printer_id) : '');
  const [bezig, setBezig] = useState(false);
  async function ok() {
    setBezig(true);
    try {
      const u = await api.post('/productie/eigen-product', { artikel_id: a.id, aantal: f.aantal, printer_id: Number(printerId), personalisatie: a.personalisatie || null });
      melding(u.profiel ? `Dossier ${u.nummer} gemaakt volgens het printprofiel: ${u.opdrachten} printopdracht${u.opdrachten === 1 ? '' : 'en'}.`
        : u.sjabloon ? `Dossier ${u.nummer} en printopdracht gemaakt (printregel van de vorige keer).` : `Dossier ${u.nummer} en printopdracht gemaakt. Vul printtijd en filament nog aan.`);
      navigeer(`/dossiers/${u.dossier_id}?tab=${u.profiel || u.sjabloon ? 'productie' : 'regels'}`);
    } catch (e) { melding(e.message, 'fout'); setBezig(false); }
  }
  return (
    <Dialoog titel={`Printopdracht · ${a.weergave}`} onSluit={onSluit}
      voet={<><button type="button" className="btn" onClick={onSluit}>Annuleren</button><button type="button" className="btn primary" disabled={bezig || !printerId} onClick={ok}>Plannen</button></>}>
      <div className="fgrid">
        <div><label htmlFor="tp-aantal">Aantal stuks</label><input id="tp-aantal" className="inp num" inputMode="decimal" value={f.aantal} onChange={e => setF(x => ({ ...x, aantal: e.target.value }))} /></div>
        <div><label htmlFor="tp-printer">Printer</label>
          <select id="tp-printer" className="inp" value={printerId} onChange={e => setF(x => ({ ...x, printer_id: e.target.value }))}>
            <option value="">— kies —</option>
            {(printers || []).filter(p => p.actief).map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
          </select></div>
      </div>
      {a.personalisatie && <p><span className="badge b-info">{a.personalisatie}</span> <span className="sub">komt in de printregel en de printopdracht</span></p>}
      <p className="sub"><Link naar={`/voorraad/artikelen/${a.id}`}>Artikel openen</Link> · voorraad {aantal(a.voorraad)}{a.in_productie ? ` · ${aantal(a.in_productie)} in productie` : ''}</p>
      <p className="note" style={{ marginBottom: 0 }}>Er komt een dossier "Voorraad" met een printregel voor dit artikel; {profiel
        ? <>printtijd en filament komen uit het <b>printprofiel</b> (× het aantal){platen.length > 1 ? `, één printregel per plaat (${platen.length} platen; printer van de plaat, anders deze)` : profiel.per_plaat ? `, één printopdracht per plaat van ${profiel.per_plaat} stuks` : ''}.</>
        : 'printtijd en filament worden overgenomen van de vorige keer (herschaald naar het aantal). Tip: geef het artikel een printprofiel.'} Bij het bevestigen gaan de goede stuks in voorraad.</p>
    </Dialoog>
  );
}

// 31-12: kolomfilters (zoals Excel)
const groepVan = a => (a.actie === 'produceren' ? 'Zelf printen' : a.leverancier ? `Bestellen bij ${a.leverancier}` : 'Bestellen · geen leverancier gekend');
const prijsVan = a => (a.actie === 'produceren' ? null : a.leverancier_prijs ?? a.gem_prijs ?? a.inkoopprijs ?? null);
const KF_BESTELLEN = [
  { id: 'artikel', kop: 'Artikel', waarde: a => a.weergave },
  { id: 'groep', kop: 'Leverancier', waarde: groepVan },
  { id: 'voorraad', kop: 'Voorraad', getal: true, waarde: a => a.voorraad },
  { id: 'besteld', kop: 'Besteld', getal: true, waarde: a => a.besteld || null },
  { id: 'min', kop: 'Min – max', getal: true, waarde: a => a.min_eff ?? null },
  { id: 'voorstel', kop: 'Voorstel', getal: true, waarde: a => a.voorstel },
  { id: 'prijs', kop: 'Prijs', getal: true, waarde: prijsVan },
];

export default function TeBestellen() {
  const { navigeer, melding } = useOmgeving();
  const { data, fout, laden } = useData('/voorraad/te-bestellen');
  const [printen, setPrinten] = useState(null);   // artikel om te laten printen
  const [zoek, setZoek] = useState('');
  const [actie, setActie] = useState(null);   // 'bestellen' | 'produceren' | null
  const [gekozen, setGekozen] = useState(() => new Set());
  const [bezig, setBezig] = useState(false);

  const basis = useMemo(() => {
    if (!data) return [];
    const q = zoek.trim().toLowerCase();
    return data.filter(a => (!actie || a.actie === actie) && (!q || [a.weergave, a.leverancier, a.categorie].some(v => String(v || '').toLowerCase().includes(q))));
  }, [data, zoek, actie]);
  const kf = useKolomFilter(basis, KF_BESTELLEN, 'voorraad-bestellen');
  const groepen = useMemo(() => {
    const rijen = kf.rijen;
    if (kf.gesorteerd) return [{ titel: null, rijen }];
    const m = new Map();
    rijen.forEach(a => {
      const g = groepVan(a);
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(a);
    });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'nl')).map(([titel, rijen]) => ({ titel, rijen }));
  }, [kf.rijen, kf.gesorteerd]);

  const bestelbaar = groepen.flatMap(g => g.rijen).filter(a => a.actie === 'bestellen');
  const alles = bestelbaar.length > 0 && bestelbaar.every(a => gekozen.has(a.id));
  const wissel = id => setGekozen(g => { const n = new Set(g); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const wisselAlles = () => setGekozen(alles ? new Set() : new Set(bestelbaar.map(a => a.id)));
  const keuze = (data || []).filter(a => gekozen.has(a.id) && a.actie === 'bestellen');

  async function bestellingMaken() {
    setBezig(true);
    try {
      const uit = await api.post('/inkoop/bestelling-maken', { regels: keuze.map(a => ({ artikel_id: a.id, aantal: a.voorstel })) });
      melding(uit.length === 1 ? `Conceptaankoop ${uit[0].nummer} gemaakt.` : `${uit.length} conceptaankopen gemaakt (één per leverancier).`);
      navigeer(uit.length === 1 ? `/inkoop/aankopen/${uit[0].id}` : '/inkoop/aankopen?status=concept');
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); }
  }

  const kolommen = [
    { kop: <input type="checkbox" aria-label="Alle te bestellen artikelen kiezen" checked={alles} onChange={wisselAlles} disabled={!bestelbaar.length} />,
      klasse: 'kies', cel: a => (a.actie === 'bestellen'
        ? <input type="checkbox" aria-label={`${a.weergave} kiezen`} checked={gekozen.has(a.id)} onChange={() => wissel(a.id)} onClick={e => e.stopPropagation()} />
        : null) },
    { kop: <>{kf.kop('artikel')} <span className="sub">·</span> {kf.kop('groep')}</>, cel: a => <><ArtikelNaam a={a} />{kf.gesorteerd && <div className="sub">{groepVan(a)}</div>}{a.leverancier_code && <div className="sub mono">{a.leverancier_code}</div>}</> },
    { kop: kf.kop('voorraad'), klasse: 'r num', cel: a => aantal(a.voorraad) },
    { kop: kf.kop('besteld'), klasse: 'r num', cel: a => (a.besteld || a.in_productie ? <>{a.besteld ? aantal(a.besteld) : ''}{a.in_productie ? <div className="sub">{aantal(a.in_productie)} in productie</div> : null}</> : <span className="sub">—</span>) },
    { kop: kf.kop('min'), klasse: 'r num', cel: a => <>{a.min_eff == null ? '—' : `${aantal(a.min_eff)} – ${a.max_eff == null ? '…' : aantal(a.max_eff)}`}{a.voor_prints && <div className="sub" title={`${a.voor_prints.tekort_g} g te weinig voor ${a.voor_prints.opdrachten} open printopdracht(en)`}>nodig voor prints</div>}</> },
    { kop: kf.kop('voorstel'), klasse: 'r num', cel: a => <b>{aantal(a.voorstel)} {eenheid(a.voorstel, a.eenheid)}</b> },
    { kop: kf.kop('prijs'), klasse: 'r num', cel: a => {
      if (a.actie === 'produceren') return <button type="button" className="btn klein" onClick={e => { e.stopPropagation(); setPrinten(a); }}>Printopdracht maken</button>; const p = a.leverancier_prijs ?? a.gem_prijs ?? a.inkoopprijs; return p == null ? <span className="sub">—</span> : <>{euro(p)}<div className="sub">± {euro(p * a.voorstel)}</div></>; } },
  ];
  const facetten = actie ? [{ label: actie === 'bestellen' ? 'Bestellen' : 'Zelf printen', onWeg: () => setActie(null) }] : [];
  const leeg = data && data.length === 0
    ? <><b>Niets te bestellen.</b>Alle artikelen met een minimum zitten op peil (voorraad + wat al besteld is).</>
    : <><b>Niets gevonden.</b>Pas je zoekopdracht of filter aan.</>;

  return (
    <>
      <ControlePaneel
        kruimels={[{ label: 'Te bestellen' }]}
        zoek={zoek} onZoek={setZoek} facetten={facetten}
        acties={<button type="button" className="btn primary" disabled={!keuze.length || bezig} onClick={bestellingMaken}
          title={keuze.length ? undefined : 'Vink eerst de artikelen aan die je wilt bestellen'}>Bestelling maken{keuze.length ? ` (${keuze.length})` : ''}</button>}
        filters={<>
          <Chip aan={alles} onClick={wisselAlles}>Alles kiezen</Chip>
          <Chip aan={actie === 'bestellen'} onClick={() => setActie(x => (x === 'bestellen' ? null : 'bestellen'))}>Bestellen</Chip>
          <Chip aan={actie === 'produceren'} onClick={() => setActie(x => (x === 'produceren' ? null : 'produceren'))}>Zelf printen</Chip>
        </>}
        teller={data ? `${groepen.reduce((s, g) => s + g.rijen.length, 0)} / ${data.length}` : null}
      />
      {fout ? <Fout tekst={fout} /> : !data && laden ? <Laden /> : (
        <>
          <KolomFilterBalk kf={kf} />
          <Lijst kolommen={kolommen} groepen={groepen} sleutel={a => a.id} onOpen={a => (a.actie === 'produceren' ? setPrinten(a) : navigeer(`/voorraad/artikelen/${a.id}`))}
            kaart={a => ({
              titel: <ArtikelNaam a={a} />, rechts: <b className="num">{aantal(a.voorstel)} {eenheid(a.voorstel, a.eenheid)}</b>,
              regel: `Voorraad ${aantal(a.voorraad)}${a.besteld ? ` + ${aantal(a.besteld)} besteld` : ''}${a.min_eff != null ? ` · min ${aantal(a.min_eff)}` : ''}${a.max_eff != null ? ` · max ${aantal(a.max_eff)}` : ''}${a.voor_prints ? ` · ${a.voor_prints.tekort_g} g te weinig voor prints` : ''}`,
              onder: a.leverancier || (a.actie === 'produceren' ? 'Zelf printen · tik om te plannen' : 'Geen leverancier'),
              badge: gekozen.has(a.id) ? <span className="badge b-accent">gekozen</span> : null,
            })}
            leeg={leeg} />
          {printen && <PrintopdrachtDialoog a={printen} onSluit={() => setPrinten(null)} />}
          <p className="note" style={{ padding: '0 16px' }}>Voorstel = aanvullen tot het maximum (of tot het minimum als er geen maximum is), min wat al besteld of in productie is. "Bestelling maken" zet de gekozen artikelen in een conceptaankoop per voorkeursleverancier; aantallen en prijzen pas je daar nog aan.</p>
        </>
      )}
    </>
  );
}
