import { Fragment, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, FormKnoppen, Statusbalk, Veld, Tabs, Laden, Fout } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';
import Historiek from '../../schil/Historiek.jsx';
import Bijlagen from '../../schil/Bijlagen.jsx';
import Icoon from '../../schil/Icoon.jsx';
import KeuzeMetToevoegen from '../../components/KeuzeMetToevoegen.jsx';
import RegelEditor, { Totalen, TYPES, nieuweRegel, naarApi, vanApi, useBerekening, regelsUitProduct } from '../../components/RegelEditor.jsx';
import { euro, datum } from '../../lib/formaat.js';
import { klantNaam } from '../klanten/klant.js';
import { FASE, SOORT, FaseBadge, VOOR_AFREKENING } from './dossier.jsx';
import { AfrekenDialoog, BetaaldDialoog, GratisDialoog, Overnamefiche, BonnetjeDialoog, BonnetjeMailDialoog, AccountableNummer, isKassabon, VoorschotDialoog } from './AfrekenDialogen.jsx';
import { BASE } from '../../lib/api.js';
import { OffertesTab, WerkbonTab } from './DocumentTabs.jsx';
import LeveringenTab from './LeveringenTab.jsx';
import ProductieTab from './ProductieTab.jsx';
import VolgendeStap from './VolgendeStap.jsx';
import SlicerDialoog from './SlicerDialoog.jsx';
import LettersDialoog from './LettersDialoog.jsx';
import LettersTab from './LettersTab.jsx';
import SamenvoegDialoog from './SamenvoegDialoog.jsx';
import { BezorgdDialoog, BestandMailDialoog } from './BezorgDialogen.jsx';
import DossierFotos, { bewaarFotos, bewaarBestand } from './DossierFotos.jsx';

const LEEG = { soort: 'klant', klant_id: '', titel: '', notities: '', filament_inkoop: false };
// klant en titel uit de URL (nieuw dossier vanuit een klant of een mail, 30-09)
function naarFormulier(d, klantUitUrl, titelUitUrl) {
  if (!d) return { kop: { ...LEEG, klant_id: klantUitUrl || '', titel: titelUitUrl || LEEG.titel || '' }, regels: [] };
  return { kop: { soort: d.soort, klant_id: d.klant_id ? String(d.klant_id) : '', titel: d.titel, notities: d.notities || '', filament_inkoop: !!d.filament_inkoop }, regels: d.regels.map(vanApi) };
}
const vergelijk = f => JSON.stringify({ kop: f.kop, regels: f.regels.map(naarApi) });

export default function DossierFormulier() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nieuw = id === 'nieuw';
  const { melding, bevestig, zetVuil, navigeer } = useOmgeving();
  const { data: d, fout, herlaad } = useData(nieuw ? null : `/dossiers/${id}`);
  const { data: klanten, herlaad: herlaadKlanten } = useData('/klanten?archief=alle');
  const { data: printersAlle } = useData('/printers');
  const { data: artikelenAlle, herlaad: herlaadArtikelen } = useData('/voorraad/artikelen?archief=alle');
  const { data: prijsgroepen } = useData('/filament/types');
  const { data: producten, herlaad: herlaadProducten } = useData('/productie/printprofielen');
  const { data: tarievenLijst } = useData('/tarieven');
  const { data: instellingen } = useData('/instellingen');
  const bedrijfNaam = (instellingen || []).find(i => i.sleutel === 'bedrijf_naam')?.waarde || '';
  const [form, setForm] = useState(() => naarFormulier(null, params.get('klant'), params.get('titel')));
  const [tab, setTab] = useState(() => params.get('tab') || 'regels');
  const [bezig, setBezig] = useState(false);
  const [versie, setVersie] = useState(0);
  const [dialoog, setDialoog] = useState(null);   // 'afrekenen' | 'betaald' | 'overname' | 'slicer' | 'samenvoegen' | …
  const [wachtendeFotos, setWachtendeFotos] = useState([]);   // plaatafbeeldingen van een nog niet bewaard dossier
  const [wachtendBestand, setWachtendBestand] = useState(null);   // slicerbestand van een nog niet bewaard dossier
  const [slicerBoven, setSlicerBoven] = useState(false);   // slicerregels bovenaan (knoppenbalk boven) of onderaan

  const origineel = useMemo(() => naarFormulier(nieuw ? null : d, params.get('klant'), params.get('titel')), [d, nieuw, params]);
  useEffect(() => { setForm(origineel); }, [origineel]);
  const vuil = vergelijk(form) !== vergelijk(origineel);
  useEffect(() => { zetVuil(vuil); return () => zetVuil(false); }, [vuil, zetVuil]);
  // In productie (28-09): elke 15 s de nieuwe stand ophalen, zodat een run die
  // de printerwachter net zag meteen te koppelen is. Niet tijdens wijzigen of
  // in een venster, en niet als het tabblad verborgen is.
  const volgt = !nieuw && !vuil && !dialoog && (['gepland', 'productie'].includes(d?.productie?.status) || d?.productie?.te_koppelen_runs?.length > 0);
  useEffect(() => {
    if (!volgt) return undefined;
    const k = setInterval(() => { if (document.visibilityState === 'visible') herlaad(); }, 15000);
    return () => clearInterval(k);
  }, [volgt, herlaad]);
  const { uitkomst: live } = useBerekening(form.regels, 'schatting', form.kop.filament_inkoop, form.kop.soort === 'klant', form.kop.soort === 'klant' ? form.kop.klant_id : null);
  // Tot de live-berekening binnen is: de berekening die de backend meestuurde.
  const uitkomst = live || (!nieuw && d && !vuil ? d.berekening : null);
  const tarieven = useMemo(() => Object.fromEntries((tarievenLijst || []).map(t => [t.sleutel, t.waarde])), [tarievenLijst]);

  // Keuzelijsten: actieve printers/artikelen + wat dit dossier al gebruikt
  // (een gedeactiveerde printer of gearchiveerd artikel blijft zichtbaar).
  const gebruikt = veld => new Set(form.regels.map(r => String(r[veld] || '')));
  const printers = (printersAlle || []).filter(p => p.actief || gebruikt('printer_id').has(String(p.id)));
  const artikelenZicht = (artikelenAlle || []).filter(a => !a.gearchiveerd || gebruikt('artikel_id').has(String(a.id))
    || form.regels.some(r => r.materialen?.some(m => m.keuze === `a:${a.id}`)));
  const klantOpties = (klanten || []).filter(k => !k.gearchiveerd || String(k.id) === form.kop.klant_id)
    .map(k => ({ id: k.id, naam: klantNaam(k) })).sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));

  const zetKop = k => w => setForm(f => {
    const kop = { ...f.kop, [k]: w };
    // nieuw dossier voor familie/vrienden (04-10): het vinkje volgt de klant
    if (k === 'klant_id' && nieuw) kop.filament_inkoop = !!(klanten || []).find(x => String(x.id) === String(w))?.familie;
    return { ...f, kop };
  });
  const body = () => ({ ...form.kop, klant_id: form.kop.soort === 'klant' || form.kop.klant_id ? form.kop.klant_id || null : null, regels: form.regels.map(naarApi) });

  async function opslaan() {
    setBezig(true);
    try {
      if (nieuw) {
        const n = await api.post('/dossiers', body());
        if (wachtendeFotos.length) {
          try { await bewaarFotos(n.id, wachtendeFotos); setWachtendeFotos([]); }
          catch (e) { melding(`Dossier ${n.nummer} is aangemaakt, maar de foto's konden niet bewaard worden: ${e.message}`, 'fout'); }
        }
        // slicerbestand: nu pas bewaren (het dossier bestaat), dan de regels koppelen
        if (wachtendBestand && form.regels.some(r => r.slicer_wacht)) {
          try {
            const b = await bewaarBestand(n.id, wachtendBestand);
            await api.put(`/dossiers/${n.id}`, { ...body(), regels: form.regels.map((r, i) => ({ ...naarApi(r), id: n.regels[i]?.id,
              ...(r.slicer_wacht ? { slicer_bijlage_id: b.id, slicer_plaat: r.slicer_plaat } : {}) })) });
            setWachtendBestand(null);
          } catch (e) { melding(`Dossier ${n.nummer} is aangemaakt, maar het slicerbestand kon niet bewaard worden: ${e.message}`, 'fout'); }
        }
        zetVuil(false); melding(`Dossier ${n.nummer} aangemaakt.`); navigeer(`/dossiers/${n.id}`);
      } else {
        await api.put(`/dossiers/${id}`, body());
        await herlaad(); setVersie(v => v + 1); melding('Opgeslagen.');
      }
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); }
  }
  function verwerp() {
    if (nieuw) { zetVuil(false); navigeer('/dossiers'); return; }
    setForm(origineel);
  }
  async function verwijder() {
    if (!await bevestig({ titel: 'Dossier verwijderen', tekst: `${d.nummer} wordt definitief verwijderd, met regels, bijlagen en historiek.`, bevestigLabel: 'Definitief verwijderen', gevaarlijk: true })) return;
    try { await api.delete(`/dossiers/${id}`); zetVuil(false); melding('Dossier verwijderd.'); navigeer('/dossiers'); }
    catch (e) { melding(e.message, 'fout'); }
  }
  async function archiveer(aan) {
    try { await api.patch(`/dossiers/${id}/archief`, { gearchiveerd: aan }); await herlaad(); setVersie(v => v + 1); melding(aan ? 'Dossier gearchiveerd.' : 'Dossier hersteld.'); }
    catch (e) { melding(e.message, 'fout'); }
  }
  async function actie(pad, tekst, { vraag, body: b } = {}) {
    if (vuil) { melding('Sla eerst je wijzigingen op of verwerp ze.', 'fout'); return false; }
    if (vraag && !await bevestig(vraag)) return false;
    try { const r = await api.post(`/dossiers/${id}/${pad}`, b); await herlaad(); setVersie(v => v + 1); melding(typeof tekst === 'function' ? tekst(r) : tekst); return true; }
    catch (e) { melding(e.message, 'fout'); return false; }
  }
  // Bonnetje door het ERP (26-09): maken + mailen. Mislukt enkel het mailen,
  // dan bestaat het bonnetje wel (volgende stap: "Bonnetje mailen").
  // Factuur door het ERP (29-09): zelfde werkwijze (soort 'factuur').
  async function bonnetjeMaken(f, soort = 'bonnetje') {
    try {
      const r = await api.post(`/dossiers/${id}/${soort}`, f);
      await herlaad(); setVersie(v => v + 1); setDialoog(null);
      if (r.mail_fout) melding(`${r.afgerekend_nummer} is gemaakt, maar het mailen mislukte: ${r.mail_fout} Het is nog NIET bij Accountable: gebruik "${soort === 'factuur' ? 'Factuur' : 'Bonnetje'} mailen".`, 'fout');
      else melding(soort === 'factuur' ? `${r.afgerekend_nummer} gemaakt en gemaild naar Accountable${f.naar_klant ? ` en ${f.aan}` : ''}.` : `${r.afgerekend_nummer} gemaakt${f.naar_klant ? ` en gemaild naar ${f.aan}` : ''}.`);
    } catch (e) { melding(e.message, 'fout'); }
  }
  async function bonnetjeMailen(f) {
    try {
      await api.post(`/dossiers/${id}/${d.afgerekend_soort === 'factuur' ? 'factuur' : 'bonnetje'}/mail`, f);
      await herlaad(); setVersie(v => v + 1); setDialoog(null);
      melding(`${d.afgerekend_nummer} gemaild naar ${[f.naar_klant && f.aan, f.naar_accountable && 'Accountable'].filter(Boolean).join(' en ')}.`);
    } catch (e) { melding(e.message, 'fout'); }
  }
  function open(wat) {
    if (vuil) { melding('Sla eerst je wijzigingen op of verwerp ze.', 'fout'); return; }
    setDialoog(wat);
  }
  async function nieuweKlant(naam) { const k = await api.post('/klanten', { type: 'particulier', naam }); await herlaadKlanten(); return k; }

  if (!nieuw && fout) return <><ControlePaneel kruimels={[{ label: 'Dossiers', naar: '/dossiers' }, { label: 'Niet gevonden' }]} /><Fout tekst={fout} /></>;
  if (!nieuw && !d) return <Laden />;

  const fase = nieuw ? 'nieuw' : d.fase;
  const acties = nieuw ? { bewerken: true } : d.acties;
  const kopVast = !acties.bewerken;
  const klantOpdracht = form.kop.soort === 'klant';
  // Afrekenen: bij een klantopdracht in fase "nieuw" altijd zichtbaar; kan het
  // (nog) niet, dan grijs met de reden erbij (wens 25-09).
  const voorAfrekening = VOOR_AFREKENING.includes(fase);
  const afrekenReden = nieuw || d.soort !== 'klant' || !voorAfrekening ? null
    : vuil ? 'Sla eerst je wijzigingen op.'
    : d.regels.length === 0 ? 'Voeg eerst regels toe.'
    : !(d.werkbon || d.zonder_werkbon)?.volledig ? 'Eerst moeten alle regels berekend kunnen worden.'
    : d.digitaal && !d.bezorgd_op ? 'Bezorg eerst het digitale bestand aan de klant ("Bestand mailen" of "Bestand bezorgd").'
    : null;
  const toonAfrekenen = !nieuw && d.soort === 'klant' && voorAfrekening;
  const afrekenKnop = toonAfrekenen && (<>
    <button type="button" className="btn" disabled={!!afrekenReden} title={afrekenReden || 'Maak het bonnetje in Accountable en vul het nummer in; het ERP maakt de PDF (optioneel naar de klant gemaild)'}
      onClick={() => open('bonnetje')}>Bonnetje maken</button>
    <button type="button" className="btn" disabled={!!afrekenReden || !d.klant_id} title={afrekenReden || (!d.klant_id ? 'Een factuur is op naam: kies eerst een klant.' : 'Het ERP maakt de factuur en mailt ze naar Accountable (en optioneel naar de klant)')}
      onClick={() => open('factuur')}>Factuur maken</button>
    <button type="button" className="btn ghost" disabled={!!afrekenReden} title={afrekenReden || 'Een factuur of bonnetje dat je zelf in Accountable maakte: nummer invullen'}
      onClick={() => open('afrekenen')}>Afrekenen</button>
  </>);
  // bonnetje of factuur dat het ERP maakte: PDF + (opnieuw) mailen
  const erpDoc = !nieuw && ['bonnetje', 'factuur'].includes(d.afgerekend_soort) && !!d.afrekening_pdf_op ? d.afgerekend_soort : null;
  const Doc = erpDoc === 'factuur' ? 'Factuur' : 'Bonnetje';
  const bonnetjeKnoppen = erpDoc && <>
    <button type="button" className="btn" onClick={() => window.open(new URL(`${BASE}/dossiers/${id}/${erpDoc}/pdf`, document.baseURI).href, '_blank', 'noopener')}>{Doc} (PDF)</button>
    <button type="button" className={`btn${erpDoc === 'factuur' && !d.afrekening_gemaild_op ? ' primary' : ''}`} onClick={() => open('bonnetje-mail')}>{Doc} mailen</button>
  </>;
  // Starten (25-09): werkbon (klantopdracht) + printopdracht per printregel met printer
  const heeftPrint = !nieuw && d.regels.some(r => r.type === 'printen');
  const startTekst = d?.soort === 'klant' ? (heeftPrint ? 'Gestart: werkbon en printopdrachten aangemaakt.' : 'Gestart: werkbon aangemaakt.') : 'Gestart: printopdrachten aangemaakt.';
  const startUitleg = d?.soort === 'klant' ? `Maakt de werkbon${heeftPrint ? ' en een printopdracht per printregel' : ''}. Met een offerte gebeurt dit vanzelf zodra de klant akkoord gaat.` : 'Maakt een printopdracht per printregel.';
  const starten = () => actie('starten', r => {
    const run = r?.productie?.te_koppelen_runs?.[0];
    return run ? `${startTekst} Op ${run.printer} staat een run die nog niet gekoppeld is: koppel hem hieronder (Volgende stap).` : startTekst;
  });
  const annuleren = () => actie('annuleren', 'Dossier geannuleerd.', { vraag: { titel: 'Dossier annuleren', tekst: `${d.nummer} annuleren? Het hele dossier stopt: er wordt niets afgerekend of geleverd, en open printopdrachten worden mee geannuleerd. Krijgt de klant het wel, maar zonder te betalen? Gebruik dan "Gratis geleverd". Heropenen kan later nog.`, bevestigLabel: 'Dossier annuleren', annuleerLabel: 'Terug' } });
  const workflow = nieuw ? null : <>
    {acties.starten && <button type="button" className="btn" disabled={vuil} title={vuil ? 'Sla eerst je wijzigingen op.' : startUitleg} onClick={starten}><Icoon naam="start" maat={14} /> Starten</button>}
    {acties.bezorgen && <>
      <button type="button" className="btn primary" disabled={vuil} title="Het ontwerpbestand naar de klant mailen; daarna kan je afrekenen" onClick={() => open('bestand-mail')}>Bestand mailen</button>
      <button type="button" className="btn" disabled={vuil} title="Het bestand is al bij de klant (bv. via WeTransfer of WhatsApp)" onClick={() => open('bezorgd')}>Bestand bezorgd</button>
    </>}
    {afrekenKnop}
    {bonnetjeKnoppen}
    {acties.betaald && <button type="button" className="btn" onClick={() => open('betaald')}>Betaald</button>}
    {acties.gratis && <button type="button" className="btn ghost" title="De klant betaalt niets: geen omzet, wel je kost in Marges" onClick={() => open('gratis')}>Gratis geleverd</button>}
    {acties.gratis_ongedaan && <button type="button" className="btn ghost" onClick={() => actie('gratis-ongedaan', '"Gratis geleverd" ongedaan gemaakt.', { vraag: { titel: 'Gratis geleverd ongedaan maken', tekst: 'Het dossier gaat terug en kan weer gewijzigd en afgerekend worden. De werkbon wordt weer een concept (nieuwe versie).', bevestigLabel: 'Ongedaan maken', annuleerLabel: 'Terug' } })}>Gratis ongedaan</button>}
    {d.soort === 'klant' && d.regels.length > 0 && fase !== 'geannuleerd' && <button type="button" className="btn" onClick={() => open('overname')}>Overnamefiche</button>}
    {acties.betaling_ongedaan && <button type="button" className="btn ghost" onClick={() => actie('betaling-ongedaan', 'Betaling ongedaan gemaakt.', { vraag: { titel: 'Betaling ongedaan maken', tekst: 'Het dossier gaat terug naar afgerekend.', bevestigLabel: 'Ongedaan maken', annuleerLabel: 'Terug' } })}>Betaling ongedaan</button>}
    {acties.afrekening_ongedaan && <button type="button" className="btn ghost" onClick={() => actie('afrekening-ongedaan', 'Afrekening ongedaan gemaakt.', { vraag: { titel: 'Afrekening ongedaan maken', tekst: `De verwijzing naar ${String(d.afgerekend_nummer).toLowerCase().startsWith(`${d.afgerekend_soort} `) || isKassabon(d.afgerekend_nummer) ? d.afgerekend_nummer : `${d.afgerekend_soort} ${d.afgerekend_nummer}`} wordt gewist en het dossier kan weer gewijzigd worden. Pas dit ook aan in Accountable (bv. een creditnota).`, bevestigLabel: 'Ongedaan maken', annuleerLabel: 'Terug', gevaarlijk: true } })}>Afrekening ongedaan</button>}
    {d.digitaal && d.bezorgd_op && voorAfrekening && <button type="button" className="btn ghost" title={`Bezorgd op ${datum(d.bezorgd_op)}${d.bezorgd_hoe ? ` (${d.bezorgd_hoe})` : ''}`} onClick={() => open('bestand-mail')}>Bestand opnieuw mailen</button>}
    {acties.bezorgd_ongedaan && <button type="button" className="btn ghost" onClick={() => actie('bezorgd-ongedaan', '"Bestand bezorgd" ongedaan gemaakt.', { vraag: { titel: 'Bestand bezorgd ongedaan maken', tekst: 'Het dossier gaat terug: afrekenen kan pas weer als het bestand bezorgd is.', bevestigLabel: 'Ongedaan maken', annuleerLabel: 'Terug' } })}>Bezorgd ongedaan</button>}
    {acties.voorschot && !(Number(d.voorschot_bedrag) > 0) && <button type="button" className="btn ghost" title="Een voorschot dat de klant al betaalde: komt op werkbon, factuur en bonnetje" onClick={() => open('voorschot')}>Voorschot…</button>}
    {acties.annuleren && <button type="button" className="btn ghost" title="Het hele dossier stopt: niets af te rekenen of te leveren" onClick={annuleren}>Dossier annuleren</button>}
    {acties.heropenen && <button type="button" className="btn" onClick={() => actie('heropenen', 'Dossier heropend.')}>Heropenen</button>}
    {acties.samenvoegen && <button type="button" className="btn ghost" title="Andere open dossiers van deze klant hierin samenvoegen (regels, printopdrachten, runs, leveringen, bijlagen)" onClick={() => open('samenvoegen')}>Samenvoegen…</button>}
  </>;
  const stappen = nieuw ? ['nieuw'] : d.stappen;

  // 10-12: naar de klantenfiche en terug naar dit dossier
  const klantLink = !nieuw && d.klant_id ? `/klanten/${d.klant_id}?terug=${encodeURIComponent(`/dossiers/${d.id}`)}&terug_label=${encodeURIComponent(d.nummer)}` : null;
  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Dossiers', naar: '/dossiers' }, { label: nieuw ? 'Nieuw' : d.nummer, mono: true }]} />
      <div className="sheet-wrap">
        <div className="sheet">
          <FormKnoppen vuil={vuil} nieuw={nieuw} bezig={bezig} onOpslaan={opslaan} onVerwerp={verwerp}
            gearchiveerd={d?.gearchiveerd} onArchiveer={nieuw ? null : archiveer}
            onVerwijder={!nieuw && acties.verwijderen ? verwijder : null}
            terug={{ label: 'Dossiers', naar: '/dossiers' }}
            links={fase === 'geannuleerd' ? <span className="lint">Geannuleerd</span> : null} />
          {!nieuw && (
            <div className="sheet-status">
              <div className="btns">{workflow}</div>
              {fase !== 'geannuleerd' && fase !== 'samengevoegd' && stappen.length > 1 && <Statusbalk stappen={stappen.map(s => (s === 'geleverd' && d?.digitaal ? 'Bezorgd' : FASE[s][1]))} huidig={stappen.indexOf(fase)} />}
            </div>
          )}
          {!nieuw && <VolgendeStap d={d} vuil={vuil} afrekenReden={afrekenReden} onStarten={starten} onAfrekenen={() => open('afrekenen')}
            onBonnetje={() => open('bonnetje')} onFactuur={() => open('factuur')} onBonnetjeMailen={() => open('bonnetje-mail')}
            onBetaald={() => open('betaald')} onGratis={() => open('gratis')} onBestandMailen={() => open('bestand-mail')} onBezorgd={() => open('bezorgd')} onHeropenen={() => actie('heropenen', 'Dossier heropend.')} onAnnuleren={annuleren}
            naarTab={t => { setTab(t); document.querySelector('.tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
            herlaad={async () => { await herlaad(); setVersie(v => v + 1); }} />}
          <div className="sheet-head">
            <div className="kop">
              <div className="nr">Dossier{!nieuw && ` · ${SOORT[d.soort]}`}</div>
              <h2 className="mono-titel">{nieuw ? 'Nieuw' : d.nummer}</h2>
              {!nieuw && d.klant_id && <div className="sub" style={{ marginTop: 2 }}><Link naar={klantLink} title="Naar de klantenfiche">{d.klant}</Link></div>}
            </div>
          </div>
          <div className="fields">
            <div>
              <Veld label="Titel" id="d-titel">
                <input id="d-titel" className="inp" disabled={kopVast} value={form.kop.titel} onChange={e => zetKop('titel')(e.target.value)} placeholder="bv. Naamplaatje fiets" autoFocus={nieuw} />
              </Veld>
              <Veld label="Soort" id="d-soort">
                <select id="d-soort" className="inp" disabled={kopVast} value={form.kop.soort} onChange={e => zetKop('soort')(e.target.value)}>
                  {Object.entries(SOORT).map(([w, l]) => <option key={w} value={w}>{l}</option>)}
                </select>
              </Veld>
              <Veld label="Klant" id="d-klant" hint={klantOpdracht ? null : 'Optioneel bij een voorraad- of intern dossier.'}>
                {kopVast ? (d.klant_id ? <Link naar={klantLink}>{d.klant}</Link> : <span className="sub">—</span>) : (
                  <KeuzeMetToevoegen id="d-klant" ariaLabel="Klant" waarde={form.kop.klant_id} leegLabel="Geen klant"
                    opties={klantOpties} onKies={zetKop('klant_id')} onNieuw={nieuweKlant} watLabel="klant" />
                )}
              </Veld>
              {klantOpdracht && (
                <Veld label="Filament" id="d-fi" hint={form.kop.filament_inkoop ? 'Familie & vrienden: het filament wordt aangerekend aan de inkoopprijs (zoals de productiekost), niet aan de verkoopprijs.' : null}>
                  <label className="keuze" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0' }}>
                    <input id="d-fi" type="checkbox" disabled={kopVast} checked={!!form.kop.filament_inkoop} onChange={e => zetKop('filament_inkoop')(e.target.checked)} /> Aan inkoopprijs (familie &amp; vrienden)
                  </label>
                </Veld>
              )}
            </div>
            <div>
              <Veld label="Fase"><FaseBadge fase={fase} /></Veld>
              {form.kop.soort === 'eigen'
                ? <Veld label="Productiekost">{uitkomst?.productiekost ? <b className="num">{euro(Math.round(uitkomst.productiekost.kost * 100) / 100)}</b> : <span className="sub">—</span>}</Veld>
                : <Veld label="Totaal">{uitkomst ? (uitkomst.volledig ? <b className="num">{euro(uitkomst.totaal)}</b> : <span className="badge b-warn">onvolledig</span>) : <span className="sub">—</span>}</Veld>}
              {!nieuw && Number(d.voorschot_bedrag) > 0 && (
                <Veld label="Voorschot">
                  <span><span className="num">{euro(d.voorschot_bedrag)}</span> <span className="sub">· {datum(d.voorschot_op)}{d.voorschot_hoe ? ` · ${d.voorschot_hoe}` : ''}</span>
                    {(t => (t != null ? <div>Nog te betalen: <b className="num">{euro(Math.max(0, Math.round((t - d.voorschot_bedrag) * 100) / 100))}</b></div> : null))(d.afgerekend_bedrag ?? (uitkomst?.volledig ? uitkomst.totaal : null))}
                    {acties.voorschot && <button type="button" className="linkish" onClick={() => open('voorschot')}>aanpassen</button>}</span>
                </Veld>
              )}
              {!nieuw && d.afgerekend_op && (
                <Veld label="Afgerekend">
                  <span><span className="mono">{String(d.afgerekend_nummer).toLowerCase().startsWith(`${d.afgerekend_soort} `) || isKassabon(d.afgerekend_nummer) ? d.afgerekend_nummer : `${d.afgerekend_soort} ${d.afgerekend_nummer}`}</span>{d.afrekening_pdf_op && d.afgerekend_soort === 'factuur' && !d.afrekening_gemaild_op && <span className="badge b-crit" style={{ marginLeft: 6 }}>nog niet bij Accountable</span>}
                    {d.afgerekend_via && <> · <Link naar={`/verkoop/${d.afgerekend_via.id}`}>via losse verkoop</Link>{d.afgerekend_via.soort === 'factuur' && !d.afgerekend_via.gemaild_op && <span className="badge b-crit" style={{ marginLeft: 6 }}>nog niet bij Accountable</span>}</>} · {datum(d.afgerekend_op)} · <span className="num">{euro(d.afgerekend_bedrag)}</span></span>
                </Veld>
              )}
              {!nieuw && d.afgerekend_op && isKassabon(d.afgerekend_nummer) && !d.afgerekend_via && (
                <Veld label="In Accountable"><AccountableNummer pad={`/dossiers/${d.id}/accountable-nummer`} waarde={d.accountable_nummer} onKlaar={herlaad} /></Veld>
              )}
              {!nieuw && d.samengevoegd_uit?.length > 0 && (
                <Veld label="Samengevoegd uit"><span>{d.samengevoegd_uit.map((x, i) => <Fragment key={x.id}>{i > 0 && ', '}<Link naar={`/dossiers/${x.id}`}>{x.nummer}</Link> <span className="sub">{x.titel}</span></Fragment>)}</span></Veld>
              )}
              {!nieuw && d.samengevoegd_in && <Veld label="Samengevoegd in"><Link naar={`/dossiers/${d.samengevoegd_in}`}>{d.samengevoegd_in_nummer}</Link></Veld>}
              {!nieuw && d.betaald_op && <Veld label="Betaald op"><span className="num">{datum(d.betaald_op)}</span></Veld>}
              {!nieuw && d.gratis_op && <Veld label="Gratis geleverd"><span><span className="num">{datum(d.gratis_op)}</span>{d.gratis_waarde != null && <> · waarde <span className="num">{euro(d.gratis_waarde)}</span></>}</span></Veld>}
            </div>
          </div>

          {!nieuw && fase !== 'samengevoegd' && <DossierFotos key={versie} id={id} onGewijzigd={() => setVersie(v => v + 1)} />}
          <Tabs tabs={[['regels', `Regels (${form.regels.length})`], ...(nieuw ? [] : [...(d.soort === 'klant' ? [['offertes', `Offertes (${d.offertes.length})`]] : []), ...(d.productie?.regels.length ? [['productie', <>Productie ({d.productie.aantal_opdrachten}){d.productie.te_koppelen_runs?.length > 0 && <span className="tab-stip" title="Run(s) te koppelen" aria-label="runs te koppelen" />}</>]] : []), ['werkbon', 'Werkbon'], ...(d.soort === 'klant' ? [['leveringen', `Leveringen (${d.leveringen.length})`]] : []), ...(d.letters?.length ? [['letters', 'Letters']] : []), ['bijlagen', 'Bijlagen']]), ['notities', 'Notities']]} actief={tab} onKies={setTab} />
          <div className="tabpanel">
            {tab === 'regels' && (
              <>
                {!kopVast && form.regels.length > 0 && (
                  <div className="toevoegen boven" aria-label="Regel bovenaan toevoegen">
                    {TYPES.filter(([w]) => w !== 'korting' || form.kop.soort !== 'eigen').map(([w, l]) => <button key={w} type="button" className="btn" title="Nieuwe regel bovenaan" onClick={() => setForm(f => ({ ...f, regels: [nieuweRegel(w), ...f.regels] }))}><Icoon naam="plus" maat={14} /> {l}</button>)}
                    <button type="button" className="btn" title="Printregels uit een geslicet 3mf- of gcode-bestand, bovenaan" onClick={() => { setSlicerBoven(true); setDialoog('slicer'); }}><Icoon naam="plus" maat={14} /> Uit slicerbestand</button>
                  </div>
                )}
                <RegelEditor regels={form.regels} onWijzig={regels => setForm(f => ({ ...f, regels: typeof regels === 'function' ? regels(f.regels) : regels }))}
                  uitkomst={uitkomst} tarieven={tarieven} printers={printers} alleenLezen={kopVast}
                  filamenten={artikelenZicht.filter(a => a.type === 'filament')} prijsgroepen={prijsgroepen}
                  artikelen={artikelenZicht.filter(a => a.type !== 'filament' && a.wordt_verkocht)}
                  herkomst="dossier" onArtikelGemaakt={herlaadArtikelen} alleenKost={form.kop.soort === 'eigen'}
                  eindproducten={form.kop.soort === 'eigen' ? artikelenZicht.filter(a => a.type === 'artikel' && a.zelf_geprint) : null}
                  productKeuze={form.kop.soort === 'klant' ? artikelenZicht.filter(a => a.type === 'artikel' && a.zelf_geprint) : null}
                  onderdeelKeuze={form.kop.soort === 'klant' ? artikelenZicht.filter(a => a.type === 'artikel' && !a.zelf_geprint) : null} producten={producten} onProfielBewaard={herlaadProducten} />
                {!kopVast && (
                  <div className="toevoegen">
                    {TYPES.filter(([w]) => w !== 'korting' || form.kop.soort !== 'eigen').map(([w, l]) => <button key={w} type="button" className="btn" onClick={() => setForm(f => ({ ...f, regels: [...f.regels, nieuweRegel(w)] }))}><Icoon naam="plus" maat={14} /> {l}</button>)}
                    <button type="button" className="btn" title="Printregels uit een geslicet 3mf-bestand van Bambu Studio" onClick={() => { setSlicerBoven(false); setDialoog('slicer'); }}><Icoon naam="plus" maat={14} /> Uit slicerbestand</button>
                    {!nieuw && producten?.some(a => a.letters) && <button type="button" className="btn" title="Een lijst met letters (per naam of per kleur), bv. bubble letters" onClick={() => setDialoog('letters')}><Icoon naam="plus" maat={14} /> Letters…</button>}
                    {producten?.length > 0 && <select className="inp" style={{ width: 'auto' }} aria-label="Printregel uit een product (printprofiel)" value="" onChange={e => {
                      const a = producten.find(x => String(x.id) === e.target.value);
                      if (a) setForm(f => ({ ...f, regels: [...f.regels, ...regelsUitProduct(a, f.kop.soort === 'eigen' ? artikelenZicht.filter(x => x.type === 'artikel' && x.zelf_geprint) : null)] }));
                    }}>
                      <option value="">+ Uit product…</option>
                      {producten.map(a => <option key={a.id} value={a.id}>{a.naam}</option>)}
                    </select>}
                  </div>
                )}
                <Totalen uitkomst={form.regels.length ? uitkomst : null} gemeten={d?.productie?.gemeten} alleenKost={form.kop.soort === 'eigen'} />
                {kopVast && fase === 'samengevoegd' && <p className="note">Dit dossier is samengevoegd in {d.samengevoegd_in_nummer || 'een ander dossier'}: de regels staan daar.</p>}
                {kopVast && fase !== 'geannuleerd' && fase !== 'samengevoegd' && <p className="note">Dit dossier is afgerekend en ligt vast. Wil je nog iets wijzigen, maak dan eerst de afrekening ongedaan.</p>}
              </>
            )}
            {tab === 'offertes' && !nieuw && <OffertesTab d={d} vuil={vuil} herlaad={async () => { await herlaad(); setVersie(v => v + 1); }} bedrijf={bedrijfNaam} />}
            {tab === 'letters' && !nieuw && <LettersTab d={d} />}
            {tab === 'productie' && !nieuw && <ProductieTab d={d} vuil={vuil} herlaad={async () => { await herlaad(); setVersie(v => v + 1); }} />}
            {tab === 'werkbon' && !nieuw && <WerkbonTab d={d} vuil={vuil} herlaad={async () => { await herlaad(); setVersie(v => v + 1); }} bedrijf={bedrijfNaam} />}
            {tab === 'leveringen' && !nieuw && <LeveringenTab d={d} vuil={vuil} herlaad={async () => { await herlaad(); setVersie(v => v + 1); }} bedrijf={bedrijfNaam} />}
            {tab === 'bijlagen' && !nieuw && <Bijlagen entiteit="dossier" id={id} onGewijzigd={() => setVersie(v => v + 1)} />}
            {tab === 'notities' && (
              <>
                <label className="sr-only" htmlFor="d-notities">Notities</label>
                <textarea id="d-notities" className="inp" rows={4} disabled={fase === 'geannuleerd'} value={form.kop.notities} onChange={e => zetKop('notities')(e.target.value)} placeholder="Afspraken met de klant, kleurwensen, leverdatum…" />
              </>
            )}
          </div>
        </div>
        {!nieuw && <Historiek entiteit="dossier" id={id} versie={versie} />}
      </div>
      {dialoog === 'afrekenen' && <AfrekenDialoog dossier={d} onSluit={() => setDialoog(null)}
        onBevestig={async f => { if (await actie('afrekenen', f.soort === 'bonnetje' ? 'Afgerekend en betaald.' : 'Afgerekend.', { body: f })) setDialoog(null); }} />}
      {dialoog === 'betaald' && <BetaaldDialoog vanaf={d.afgerekend_op} onSluit={() => setDialoog(null)}
        onBevestig={async datum => { if (await actie('betaald', 'Betaald.', { body: { datum } })) setDialoog(null); }} />}
      {dialoog === 'samenvoegen' && <SamenvoegDialoog d={d} onSluit={() => setDialoog(null)} onBevestig={async ids => {
        try {
          await api.post(`/dossiers/${id}/samenvoegen`, { dossiers: ids });
          await herlaad(); setVersie(v => v + 1); setDialoog(null);
          melding(`${ids.length} dossier${ids.length === 1 ? '' : 's'} samengevoegd in ${d.nummer}.`);
          return true;
        } catch (e) { melding(e.message, 'fout'); return false; }
      }} />}
      {dialoog === 'voorschot' && <VoorschotDialoog dossier={d} onSluit={() => setDialoog(null)}
        onBevestig={async f => { if (await actie('voorschot', String(f.bedrag).trim() ? 'Voorschot bewaard.' : 'Voorschot weggehaald.', { body: f })) setDialoog(null); }} />}
      {dialoog === 'bezorgd' && <BezorgdDialoog onSluit={() => setDialoog(null)}
        onBevestig={async f => { if (await actie('bezorgd', 'Bestand staat als bezorgd: je kan nu afrekenen.', { body: f })) setDialoog(null); }} />}
      {dialoog === 'bestand-mail' && <BestandMailDialoog dossier={d} bedrijf={bedrijfNaam} onSluit={() => setDialoog(null)}
        onVerstuur={async f => { if (await actie('bestand-mailen', `Bestand gemaild naar ${f.aan}${d.bezorgd_op ? '' : ': je kan nu afrekenen'}.`, { body: f })) setDialoog(null); }} />}
      {dialoog === 'overname' && <Overnamefiche dossier={d} onSluit={() => setDialoog(null)} />}
      {dialoog === 'bonnetje' && <BonnetjeDialoog dossier={d} bedrijf={bedrijfNaam} onSluit={() => setDialoog(null)} onBevestig={bonnetjeMaken} />}
      {dialoog === 'factuur' && <BonnetjeDialoog soort="factuur" dossier={d} bedrijf={bedrijfNaam} onSluit={() => setDialoog(null)} onBevestig={f => bonnetjeMaken(f, 'factuur')} />}
      {dialoog === 'bonnetje-mail' && <BonnetjeMailDialoog dossier={d} bedrijf={bedrijfNaam} onSluit={() => setDialoog(null)} onVerstuur={bonnetjeMailen} />}
      {dialoog === 'letters' && <LettersDialoog dossierId={id} producten={(producten || []).filter(a => a.letters)} vuil={vuil}
        filamenten={artikelenZicht.filter(a => a.type === 'filament' && !a.gearchiveerd)} onSluit={() => setDialoog(null)}
        onKlaar={async () => { await herlaad(); setVersie(v => v + 1); setDialoog(null); setTab('letters'); }} />}
      {dialoog === 'slicer' && <SlicerDialoog printers={printers} filamenten={artikelenZicht.filter(a => a.type === 'filament')} prijsgroepen={prijsgroepen}
        onSluit={() => setDialoog(null)}
        onToevoegen={async (nieuwe, fotos, bestand) => {
          setDialoog(null); setTab('regels');
          // bestaand dossier: slicerbestand meteen bewaren en koppelen; nieuw dossier: bij het eerste opslaan
          if (bestand && !nieuw) {
            try {
              melding('Slicerbestand bewaren…');
              const b = await bewaarBestand(id, bestand);
              nieuwe = nieuwe.map(r => (r.slicer_wacht ? { ...r, slicer_wacht: false, slicer_bijlage_id: b.id, slicer_bestandsnaam: b.bestandsnaam } : r));
            } catch (e) {
              melding(`Het slicerbestand kon niet bewaard worden: ${e.message}`, 'fout');
              nieuwe = nieuwe.map(r => ({ ...r, slicer_wacht: false, slicer_plaat: null, slicer_bestandsnaam: '' }));
            }
          } else if (bestand) setWachtendBestand(bestand);
          setForm(f => ({ ...f, regels: slicerBoven ? [...nieuwe, ...f.regels] : [...f.regels, ...nieuwe] }));
          melding(`${nieuwe.length} printregel${nieuwe.length === 1 ? '' : 's'} toegevoegd. Kijk ze na en sla op.`);
          if (!fotos.length) return;
          if (nieuw) { setWachtendeFotos(w => [...w, ...fotos]); return; }
          try { await bewaarFotos(id, fotos); setVersie(v => v + 1); }
          catch (e) { melding(`De afbeeldingen van de platen konden niet bewaard worden: ${e.message}`, 'fout'); }
        }} />}
      {dialoog === 'gratis' && <GratisDialoog dossier={d} onSluit={() => setDialoog(null)}
        onBevestig={async (datum, leveren) => { if (await actie('gratis', 'Gratis geleverd: niets af te rekenen.', { body: { datum, voorraad_leveren: leveren } })) setDialoog(null); }} />}
    </>
  );
}
