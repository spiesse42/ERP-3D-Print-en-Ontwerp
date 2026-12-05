import { useData } from '../../schil/useData.js';
import { ControlePaneel, Lijst, Laden, Fout } from '../../schil/Weergaven.jsx';
import { euro, aantal } from '../../lib/formaat.js';
import { Jaarkeuze, useJaar } from './Overzicht.jsx';
import { Kleurbol } from '../../components/FilamentKeuze.jsx';

// Financiën → Filament (05-12): waar verdien je het meest op filament? Per
// filament of prijsgroep: kg in de afgerekende klantopdrachten van het jaar,
// wat de klant ervoor betaalde (materiaal), wat het jou kostte (inkoop) en
// de winst — met de prijzen en tarieven zoals ze nu staan.
const pct = v => (v == null ? '—' : `${aantal(v)} %`);
const kg = v => `${aantal(Math.round(v * 100) / 100)} kg`;
export default function Filament() {
  const [jaar, zetJaar] = useJaar();
  const { data: f, fout, laden } = useData(`/financien/filament?jaar=${jaar}`);
  const { data: o } = useData(`/financien/overzicht?jaar=${jaar}`);
  const ov = f?.overgeslagen || {};
  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Filament' }]} filters={<Jaarkeuze jaren={o?.jaren} jaar={jaar} onKies={zetJaar} />} />
      {fout ? <Fout tekst={fout} /> : !f && laden ? <Laden /> : f && (
        <div className="fin">
          <div className="kpis">
            <div className="kpi"><div className="l">Filament verkocht</div><div className="w">{kg(f.totaal.kg)}</div><div className="s">{f.dossiers} dossiers</div></div>
            <div className="kpi"><div className="l">Aangerekend</div><div className="w">{euro(f.totaal.aangerekend)}</div><div className="s">materiaal incl. faalfactor</div></div>
            <div className="kpi"><div className="l">Inkoop</div><div className="w">{euro(f.totaal.inkoop)}</div><div className="s">{f.totaal.zonder_inkoop ? `${f.totaal.zonder_inkoop} zonder inkoopprijs` : 'aan je inkoopprijs'}</div></div>
            <div className="kpi"><div className="l">Winst op filament</div><div className="w">{euro(f.totaal.winst)}</div><div className="s">{f.totaal.inkoop ? pct(Math.round(f.totaal.winst / f.totaal.inkoop * 1000) / 10) : ''}</div></div>
          </div>
          <div className="panel">
            <Lijst sleutel={x => x.sleutel} onOpen={() => {}} groepen={[{ titel: null, rijen: f.rijen }]}
              kolommen={[
                { kop: 'Filament', cel: x => <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Kleurbol hex={x.kleur_hex} groep={x.prijsgroep} /><b>{x.naam}</b>{x.prijsgroep && <span className="sub">prijsgroep</span>}</span> },
                { kop: 'Verbruikt', klasse: 'r', cel: x => <span className="num">{kg(x.kg)}</span> },
                { kop: 'Inkoop/kg', klasse: 'r', cel: x => (x.inkoop_per_kg == null ? <span className="badge b-warn">onbekend</span> : <span className="num">{euro(x.inkoop_per_kg)}</span>) },
                { kop: 'Aangerekend/kg', klasse: 'r', cel: x => <span className="num">{euro(x.aangerekend_per_kg)}</span> },
                { kop: 'Winst/kg', klasse: 'r', cel: x => (x.winst_per_kg == null ? <span className="sub">—</span> : <span className={`num${x.winst_per_kg < 0 ? ' neg' : ''}`}><b>{euro(x.winst_per_kg)}</b> <span className="sub">{pct(x.marge_pct)}</span></span>) },
                { kop: 'Winst', klasse: 'r', cel: x => (x.winst == null ? <span className="sub">—</span> : <span className={`num${x.winst < 0 ? ' neg' : ''}`}>{euro(x.winst)}</span>) },
              ]}
              kaart={x => ({ titel: x.naam, rechts: <b className="num">{x.winst == null ? '—' : euro(x.winst)}</b>, regel: `${kg(x.kg)} · ${euro(x.aangerekend_per_kg)}/kg aangerekend`, onder: x.winst_per_kg == null ? 'inkoopprijs onbekend' : `winst ${euro(x.winst_per_kg)}/kg (${pct(x.marge_pct)})` })}
              leeg={<><b>Geen filament in afgerekende dossiers in {jaar}.</b>Afgerekende klantopdrachten met printwerk verschijnen hier.</>} />
          </div>
          <p className="note" style={{ margin: 0 }}>
            Gesorteerd op totale winst. Verbruik = de grammen op de printregels van de afgerekende klantopdrachten van {jaar}. Aangerekend = wat de rekenmotor als materiaal rekent (het hoogste van de verkoopprijs per kg van de prijsgroep en inkoop × opslag, plus de faalfactor); inkoop = je inkoopprijs per kg. Met de prijzen en tarieven zoals ze <b>nu</b> staan.
            {(ov.klant || ov.vast) ? ` Niet meegeteld: ${[ov.klant && `${ov.klant} regel(s) met filament van de klant`, ov.vast && `${ov.vast} regel(s) met een vaste prijs (product, prijsafspraak of zelf ingevuld bedrag)`].filter(Boolean).join(' en ')}.` : ''}
            {' '}De faalfactor dekt ook mislukte prints en purge: niet alles daarvan is zuivere winst.
          </p>
        </div>
      )}
    </>
  );
}
