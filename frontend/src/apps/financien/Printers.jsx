import { useData } from '../../schil/useData.js';
import { ControlePaneel, Lijst, Laden, Fout } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';
import { euro, aantal } from '../../lib/formaat.js';
import { Jaarkeuze, useJaar } from './Overzicht.jsx';

// Financiën → Printers (05-12): per printer de schatting vooraf (gcode,
// ingesteld verbruik) tegenover wat de printer echt deed, over de voltooide
// printopdrachten van het jaar. Wijkt het gemeten verbruik (watt) meer dan
// 10 % af van het ingestelde: voorstel om het bij te stellen.
const uur = u => `${Math.floor(u)} u ${String(Math.round((u - Math.floor(u)) * 60)).padStart(2, '0')}`;
function Paar({ g, fmt }) {
  if (!g.opdrachten) return <span className="sub">—</span>;
  const p = g.verschil_pct, groot = p != null && Math.abs(p) >= 10;
  return (
    <span className="num" title={`over ${g.opdrachten} opdracht(en) met schatting én meting`}>
      {fmt(g.geschat)} → {fmt(g.gemeten)}
      {p != null && <div className={p > 0 && groot ? 'neg' : 'sub'}>{p > 0 ? '+' : ''}{aantal(p)} %</div>}
    </span>
  );
}
export default function Printers() {
  const [jaar, zetJaar] = useJaar();
  const { data: v, fout, laden } = useData(`/financien/printers?jaar=${jaar}`);
  const { data: o } = useData(`/financien/overzicht?jaar=${jaar}`);
  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Printers: gepland ↔ gemeten' }]} filters={<Jaarkeuze jaren={o?.jaren} jaar={jaar} onKies={zetJaar} />} />
      {fout ? <Fout tekst={fout} /> : !v && laden ? <Laden /> : v && (
        <div className="fin">
          <div className="panel">
            <Lijst sleutel={x => x.printer_id} onOpen={() => {}} groepen={[{ titel: null, rijen: v.rijen }]}
              kolommen={[
                { kop: 'Printer', cel: x => <><b>{x.printer}</b><div className="sub">{x.opdrachten} opdracht{x.opdrachten === 1 ? '' : 'en'}</div></> },
                { kop: 'Printtijd', klasse: 'r', cel: x => <Paar g={x.uren} fmt={uur} /> },
                { kop: 'Stroom', klasse: 'r', cel: x => <Paar g={x.kwh} fmt={k => `${aantal(Math.round(k * 100) / 100)} kWh`} /> },
                { kop: 'Verbruik', klasse: 'r', cel: x => (x.watt.gemeten == null ? <span className="sub">nog niet gemeten</span> : <span className="num">
                  {x.watt.ingesteld ?? '—'} W ingesteld · <b>{x.watt.gemeten} W</b> gemeten
                  {x.watt.voorstel != null && <div><span className="badge b-warn" title="Het gemeten gemiddelde wijkt meer dan 10 % af van wat ingesteld is">stel in op {x.watt.voorstel} W</span></div>}</span>) },
                { kop: 'Filament', klasse: 'r', cel: x => <Paar g={x.gram} fmt={g => `${aantal(Math.round(g))} g`} /> },
                { kop: 'Kost', klasse: 'r', cel: x => <Paar g={x.kost} fmt={euro} /> },
                { kop: 'Mislukt', klasse: 'r', cel: x => (x.mislukt.runs ? <span className="num">{x.mislukt.runs} × <div className="sub">{euro(x.mislukt.kost)}</div></span> : <span className="sub">0</span>) },
              ]}
              kaart={x => ({ titel: x.printer, rechts: x.watt.voorstel != null ? <span className="badge b-warn">{x.watt.voorstel} W</span> : null, regel: `${x.opdrachten} opdrachten`,
                onder: [x.uren.verschil_pct != null && `tijd ${x.uren.verschil_pct > 0 ? '+' : ''}${aantal(x.uren.verschil_pct)} %`, x.kwh.verschil_pct != null && `stroom ${x.kwh.verschil_pct > 0 ? '+' : ''}${aantal(x.kwh.verschil_pct)} %`].filter(Boolean).join(' · ') })}
              leeg={<><b>Nog geen voltooide printopdrachten met metingen in {jaar}.</b>Zodra prints met een gekoppelde run voltooid zijn, verschijnt hier de vergelijking.</>} />
          </div>
          <p className="note" style={{ margin: 0 }}>
            Gepland = printtijd en gram uit de gcode (de printregel), stroom = ingesteld verbruik × printtijd. Gemeten = de geslaagde runs (duur, kWh van de stekker, gewicht gemeld door de printer).
            Elke kolom telt enkel de opdrachten waar beide gekend zijn. Een "+" in het rood = meer dan 10 % boven de schatting: je offertes vallen daar te laag uit.
            Het verbruik (watt) pas je aan in <Link naar="/instellingen/printers">Instellingen → Printers</Link>; de printtijd uit de slicer zelf kan je niet bijsturen, maar wel opvangen met een iets hoger machinetarief.
          </p>
        </div>
      )}
    </>
  );
}
