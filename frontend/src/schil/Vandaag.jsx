// 24-12: "Vandaag" op het startscherm — wat er nu te doen is, op één plek.
// Enkel blokken met iets in; elke lijn opent meteen het juiste scherm.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { euro } from '../lib/formaat.js';
import { Link } from './Schil.jsx';

const MAX = 5;
const dagen = n => (n == null ? '' : n === 0 ? 'vandaag' : n === 1 ? '1 dag' : `${n} dagen`);
const kg = g => (g >= 1000 ? `${(g / 1000).toLocaleString('nl-BE', { maximumFractionDigits: 1 })} kg` : `${g} g`);

function Blok({ titel, aantal, alles, children }) {
  return (
    <section className="vd-blok">
      <h3>{titel} <span className="badge b-neutral">{aantal}</span></h3>
      <ul>{children}</ul>
      {alles && aantal > MAX && <Link naar={alles.naar} className="vd-meer">alle {aantal} → {alles.label}</Link>}
    </section>
  );
}
function Lijn({ naar, hoofd, sub, badge }) {
  return (
    <li><Link naar={naar}><span className="vd-hoofd">{hoofd}</span>{badge}{sub && <span className="sub">{sub}</span>}</Link></li>
  );
}
const dossierNaam = d => `${d.nummer}${d.klant ? ` · ${d.klant}` : ''}`;

export default function Vandaag() {
  const [v, setV] = useState(null);
  useEffect(() => { api.get('/vandaag').then(setV).catch(() => setV(false)); }, []);
  if (!v) return null;
  const blokken = [];
  if (v.printers.length) blokken.push(
    <Blok key="p" titel="Printen" aantal={v.printers.reduce((t, p) => t + p.open, 0)}>
      {v.printers.map(p => <Lijn key={p.id} naar={p.te_koppelen ? '/productie/runs' : '/productie/opdrachten'} hoofd={p.naam}
        badge={p.te_koppelen ? <span className="badge b-warn">{p.te_koppelen} run{p.te_koppelen === 1 ? '' : 's'} te koppelen</span> : null}
        sub={p.open ? `${p.open} open · volgende: ${p.eerste}` : 'geen open opdrachten'} />)}
    </Blok>);
  if (v.filament_tekort.length) blokken.push(
    <Blok key="f" titel="Filament te weinig" aantal={v.filament_tekort.length} alles={{ naar: '/voorraad/te-bestellen', label: 'Te bestellen' }}>
      {v.filament_tekort.slice(0, MAX).map(x => <Lijn key={x.artikel_id} naar="/voorraad/te-bestellen" hoofd={x.naam}
        badge={<span className="badge b-warn">{kg(x.tekort_g)} tekort</span>}
        sub={`voor de open printopdrachten · ${x.rollen_bij} rol${x.rollen_bij === 1 ? '' : 'len'} bij${x.besteld_rollen ? ` (${x.besteld_rollen} besteld)` : ''}`} />)}
    </Blok>);
  const opvolgen = v.offertes.filter(o => (o.dagen ?? 0) >= v.offerte_opvolgen_dagen);
  if (v.offertes.length || v.nieuw.length) blokken.push(
    <Blok key="o" titel="Offertes" aantal={v.offertes.length + v.nieuw.length} alles={{ naar: '/dossiers/offertes', label: 'Offertes' }}>
      {[...v.offertes.map(o => <Lijn key={`o${o.id}`} naar={`/dossiers/${o.id}`} hoofd={dossierNaam(o)} sub={o.titel}
        badge={<span className={`badge ${(o.dagen ?? 0) >= v.offerte_opvolgen_dagen ? 'b-warn' : 'b-neutral'}`}>{(o.dagen ?? 0) >= v.offerte_opvolgen_dagen ? `opvolgen · ${dagen(o.dagen)}` : `verstuurd ${dagen(o.dagen)}${o.dagen ? ' geleden' : ''}`}</span>} />),
      ...v.nieuw.map(d => <Lijn key={`n${d.id}`} naar={`/dossiers/${d.id}`} hoofd={dossierNaam(d)} sub={d.titel} badge={<span className="badge b-info">nog geen offerte</span>} />)].slice(0, MAX)}
      {opvolgen.length > 0 && <li className="sub">{opvolgen.length} offerte{opvolgen.length === 1 ? '' : 's'} al {v.offerte_opvolgen_dagen}+ dagen zonder antwoord</li>}
    </Blok>);
  const leveren = [...v.te_afrekenen.map(d => ({ ...d, wat: d.fase === 'geleverd' ? 'afrekenen' : d.fase === 'deels' ? 'rest leveren of afrekenen' : 'klaar: leveren of afrekenen', pad: `/dossiers/${d.id}` })),
    ...v.te_leveren.map(d => ({ ...d, wat: `afgerekend, nog leveren${d.dagen ? ` · ${dagen(d.dagen)}` : ''}`, pad: `/dossiers/${d.id}?tab=leveringen` }))];
  if (leveren.length) blokken.push(
    <Blok key="l" titel="Leveren & afrekenen" aantal={leveren.length} alles={{ naar: '/financien/opvolging', label: 'Opvolging' }}>
      {leveren.slice(0, MAX).map(d => <Lijn key={`${d.pad}`} naar={d.pad} hoofd={dossierNaam(d)} sub={d.titel} badge={<span className="badge b-info">{d.wat}</span>} />)}
    </Blok>);
  if (v.onbetaald.length) blokken.push(
    <Blok key="b" titel="Onbetaald" aantal={v.onbetaald.length} alles={{ naar: '/financien/opvolging', label: 'Opvolging' }}>
      {[...v.onbetaald].sort((a, b) => (b.vervallen - a.vervallen) || (b.dagen - a.dagen)).slice(0, MAX).map(d => (
        <Lijn key={d.id} naar={d.verkoop_id ? `/verkoop/${d.verkoop_id}` : `/dossiers/${d.id}`} hoofd={`${d.nummer}${d.klant ? ` · ${d.klant}` : ''}`}
          sub={`${euro(d.bedrag)} · ${dagen(d.dagen)} open`} badge={d.vervallen ? <span className="badge b-crit">vervallen</span> : null} />))}
    </Blok>);
  const f = v.facturen;
  if (v.webshop || f.te_bekijken || f.mislukt || f.bezig) blokken.push(
    <Blok key="i" titel="Binnengekomen" aantal={v.webshop + f.te_bekijken + f.mislukt + f.bezig}>
      {v.webshop > 0 && <Lijn naar="/verkoop/webshop" hoofd={`${v.webshop} webshopbestelling${v.webshop === 1 ? '' : 'en'}`} sub="nog te verwerken" />}
      {(f.te_bekijken > 0 || f.mislukt > 0 || f.bezig > 0) && <Lijn naar="/inkoop/bulk" hoofd="Facturen in bulk"
        sub={[f.te_bekijken && `${f.te_bekijken} te bekijken`, f.mislukt && `${f.mislukt} niet gelukt`, f.bezig && `${f.bezig} in de wachtrij`].filter(Boolean).join(' · ')}
        badge={f.gepauzeerd ? <span className="badge b-warn">Gemini even gepauzeerd</span> : null} />}
    </Blok>);
  return (
    <div className="vandaag">
      <h2>Vandaag</h2>
      {blokken.length ? <div className="vd-grid">{blokken}</div> : <p className="sub">Niets dringends. Alles is bij.</p>}
    </div>
  );
}
