import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import PrijsInvullen from '../../components/PrijsInvullen.jsx';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, FormKnoppen, SlimmeKnop, Veld, Tabs, Laden, Fout } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';
import Historiek from '../../schil/Historiek.jsx';
import Icoon from '../../schil/Icoon.jsx';
import KeuzeMetToevoegen from '../../components/KeuzeMetToevoegen.jsx';
import { euro, aantal, datum, naarInvoer } from '../../lib/formaat.js';
import { naarFormulier, naarBody, voorstelVerkoopprijs, LEGE_REGEL, TYPE_LABEL, eenheid, openBijhouden } from './artikel.js';
import { StatusBadge, Kleurstaal } from './ArtikelenLijst.jsx';
import BoekingDialoog from './BoekingDialoog.jsx';
import Printprofiel from './Printprofiel.jsx';
import WebshopFormulier from './WebshopFormulier.jsx';
import Bijlagen from '../../schil/Bijlagen.jsx';
import { BASE } from '../../lib/api.js';
import Onderdelen from './Onderdelen.jsx';
import ArtikelAankopen from './ArtikelAankopen.jsx';
import { PrintopdrachtDialoog } from './TeBestellen.jsx';

// Invoervelden op moduleniveau (niet genest), anders verliezen ze de focus.
function Invoer({ id, waarde, onWijzig, ...rest }) {
  return <input id={id} className="inp" value={waarde} onChange={e => onWijzig(e.target.value)} {...rest} />;
}
function Bedrag({ id, waarde, onWijzig, eenheid = '€', ...rest }) {
  return <div className="unit"><Invoer id={id} waarde={waarde} onWijzig={onWijzig} inputMode="decimal" className="inp num" {...rest} /><span>{eenheid}</span></div>;
}
function Vinkje({ id, aan, onWijzig, children, disabled }) {
  return (
    <label className="vinkje" htmlFor={id}>
      <input id={id} type="checkbox" checked={aan} disabled={disabled} onChange={e => onWijzig(e.target.checked)} /> {children}
    </label>
  );
}

// Kleur kiezen, of meteen een nieuwe kleur (naam + kleurcode) toevoegen.
// 03-12: een naam die al bestaat (bv. "Koper") = die kleur kiezen i.p.v. een
// fout; nog niet toegevoegd bij Opslaan → het formulier voegt hem zelf toe (wacht).
export const zoekKleur = (kleuren, naam) => kleuren.find(k => k.naam.trim().toLowerCase() === String(naam || '').trim().toLowerCase()) || null;
// 23-12: kleur = Nederlands (officiële naam van de fabrikant), bv. "Zwart (Black)"
export const kleurNaam = (basis, officieel) => { const b = String(basis || '').trim(), o = String(officieel || '').trim(); return o && o.toLowerCase() !== b.toLowerCase() ? `${b.charAt(0).toUpperCase()}${b.slice(1)} (${o})` : b ? `${b.charAt(0).toUpperCase()}${b.slice(1)}` : ''; };
// keuzelijst gegroepeerd per Nederlandse basiskleur
export function kleurGroepen(kleuren) {
  const g = new Map();
  for (const k of kleuren) { const t = k.basis || 'Nog na te kijken (Filamentcatalogus)'; g.set(t, [...(g.get(t) || []), k]); }
  return [...g.entries()].sort(([a], [b]) => (a.startsWith('Nog') ? 1 : b.startsWith('Nog') ? -1 : a.localeCompare(b, 'nl')));
}
function KleurKeuze({ id, waarde, kleuren, onKies, onNieuw, wacht }) {
  const [nieuw, zetNieuw] = useState(null);   // { basis, officieel, hex }
  const setNieuw = w => zetNieuw(n => { const v = typeof w === 'function' ? w(n) : w; if (wacht) wacht.current = v ? { ...v, naam: kleurNaam(v.basis, v.officieel) } : null; return v; });
  const { melding } = useOmgeving();
  const naam = nieuw ? kleurNaam(nieuw.basis, nieuw.officieel) : '';
  const bestaat = nieuw ? zoekKleur(kleuren, naam) : null;
  async function voegToe() {
    if (bestaat) { onKies(String(bestaat.id)); setNieuw(null); return; }
    try { const k = await onNieuw(nieuw); onKies(String(k.id)); setNieuw(null); }
    catch (e) { melding(e.message, 'fout'); }
  }
  const toets = e => { if (e.key === 'Enter' && nieuw.basis.trim()) voegToe(); if (e.key === 'Escape') setNieuw(null); };
  if (nieuw) {
    return (
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <input id={id} className="inp" style={{ flex: '1 1 110px' }} autoFocus placeholder="Kleur (Nederlands), bv. Zwart" aria-label="Kleur in het Nederlands" value={nieuw.basis}
          onChange={e => setNieuw(n => ({ ...n, basis: e.target.value }))} onKeyDown={toets} />
        <input className="inp" style={{ flex: '1 1 110px' }} placeholder="Officiële naam, bv. Black" aria-label="Officiële kleurnaam (factuur)" value={nieuw.officieel}
          onChange={e => setNieuw(n => ({ ...n, officieel: e.target.value }))} onKeyDown={toets} />
        <input type="color" aria-label="Kleurcode" value={nieuw.hex} onChange={e => setNieuw(n => ({ ...n, hex: e.target.value }))} className="kleurkiezer" />
        <button type="button" className="btn primary" disabled={!nieuw.basis.trim()} onClick={voegToe}>{bestaat ? 'Kiezen' : 'Toevoegen'}</button>
        <button type="button" className="btn" onClick={() => setNieuw(null)}>Annuleren</button>
        <span className="sub" style={{ flexBasis: '100%' }}>{bestaat ? `"${bestaat.naam}" bestaat al: die kleur wordt gekozen.` : naam ? `Nieuwe kleur: ${naam}${nieuw.hex === '#888888' ? ' (kleurcode: standaard voor deze kleur)' : ''}` : 'Nederlandse kleur + de naam van de fabrikant (zoals op de factuur).'}</span>
      </div>
    );
  }
  const huidige = kleuren.find(k => String(k.id) === String(waarde));
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      {huidige && <Kleurstaal hex={huidige.hex} />}
      <select id={id} className="inp" value={waarde} onChange={e => (e.target.value === '__nieuw__' ? setNieuw({ basis: '', officieel: '', hex: '#888888' }) : onKies(e.target.value))}>
        <option value="">Kies een kleur…</option>
        {kleurGroepen(kleuren).map(([t, l]) => <optgroup key={t} label={t}>{l.map(k => <option key={k.id} value={k.id}>{k.naam}</option>)}</optgroup>)}
        <option value="__nieuw__">+ Nieuwe kleur toevoegen</option>
      </select>
    </div>
  );
}

// Foto's & bestanden (10-10): foto's van het product en de modelbestanden
// (3mf, stl) — bv. uit een Patreon-download. De eerste foto staat bovenaan.
function ArtikelBestanden({ id }) {
  const [versie, setVersie] = useState(0);
  const { data } = useData(`/bijlagen/artikel/${id}?v=${versie}`);
  const fotos = (data || []).filter(b => String(b.mimetype || '').startsWith('image/'));
  return (
    <>
      {fotos.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {fotos.map(f => <a key={f.id} href={`${BASE}/bijlagen/bestand/${f.id}`} target="_blank" rel="noopener noreferrer"><img src={`${BASE}/bijlagen/bestand/${f.id}`} alt={f.bestandsnaam} style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 8 }} /></a>)}
        </div>
      )}
      <Bijlagen entiteit="artikel" id={id} onGewijzigd={() => setVersie(v => v + 1)} />
      <p className="note">Foto's van het ontwerp (bv. van de maker) zijn enkel om het product te herkennen: gebruik ze niet in de webshop of op sociale media als de licentie dat verbiedt.</p>
    </>
  );
}

// Productiekost van een eigen product (stap 6c): gemeten bij het bevestigen
// van de printopdrachten (echte kost + arbeid apart), naast de vaste
// verkoopprijs, zodat je ziet of er genoeg winst op zit.
function Winst({ prijs, kost }) {
  if (prijs == null || kost == null) return null;
  const w = prijs - kost;
  return <span className={w < 0 ? 'regelfout' : 'sub'} style={{ display: 'inline' }}> · winst {euro(Math.round(w * 100) / 100)}{prijs > 0 ? ` (${Math.round(w / prijs * 100)} %)` : ''}</span>;
}
// 24-10: één kost per stuk (zelfde als in de lijsten): gemeten (gemiddelde
// van de voorraadprints), anders geschat uit het printprofiel, anders zelf
// ingevuld. Onderdelen (sleutelring…) telkens inbegrepen.
const BRON = { gemeten: 'gemeten', geschat: 'geschat uit het printprofiel', 'zelf ingevuld': 'zelf ingevuld' };
function KostPerStuk({ id, verkoopprijs, zelfVeld }) {
  const { data: k } = useData(id ? `/producten/${id}/kost` : null);
  const { data: m } = useData(id ? `/productie/productiekost/${id}` : null);
  const p = k?.per_stuk, l = m?.laatste;
  const metArbeid = p?.bron === 'gemeten' ? k.gemeten.arbeid : p?.bron === 'geschat' ? k.schatting.arbeid : null;
  return (
    <Veld label="Kost per stuk" hint={p?.bron === 'gemeten' ? 'Filament aan inkoopprijs, gemeten elektriciteit, machinetarief, BMCU en mislukte pogingen, per goed stuk, plus de onderdelen. Arbeid apart.'
      : p?.bron === 'geschat' ? 'Wordt "gemeten" zodra je dit product via een dossier Voorraad print en bevestigt.' : null}>
      {p ? (
        <div className="pk">
          <div><b className="num">{euro(p.bedrag)}</b> <span className="sub">{BRON[p.bron]}{p.stuks ? ` (gemiddelde van ${aantal(p.stuks)} stuks)` : ''}</span>
            {p.onvolledig ? <span className="badge b-warn" style={{ marginLeft: 6 }}>onvolledig</span> : null}<Winst prijs={verkoopprijs} kost={p.bedrag} /></div>
          {metArbeid != null && <div className="sub">met arbeid {euro(Math.round((p.bedrag + metArbeid) * 100) / 100)}<Winst prijs={verkoopprijs} kost={p.bedrag + metArbeid} />{k.schatting.onderdelen ? ` · waarvan onderdelen ${euro(k.schatting.onderdelen)}` : ''}</div>}
          {l && <div className="sub">Laatste print: {euro(l.productiekost_stuk)} per stuk (zonder onderdelen) · <Link naar={`/dossiers/${l.dossier_id}?tab=productie`}><span className="mono">{l.dossier_nummer}</span></Link></div>}
        </div>
      ) : <span className="sub">Nog onbekend: geef het een printprofiel (tab Printprofiel) of vul hieronder zelf een kost in.</span>}
      {zelfVeld && (!k || (!k.profiel && !k.gemeten)) && <div style={{ marginTop: 6 }}>{zelfVeld}</div>}
    </Veld>
  );
}

export default function ArtikelFormulier() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nieuw = id === 'nieuw';
  const startType = ['filament', 'artikel', 'dienst'].includes(params.get('type')) ? params.get('type') : 'artikel';
  const { melding, bevestig, zetVuil, navigeer } = useOmgeving();
  const { data: art, fout, herlaad } = useData(nieuw ? null : `/voorraad/artikelen/${id}`);
  const { data: alle } = useData('/voorraad/artikelen');
  const { data: categorieen, herlaad: herlaadCat } = useData('/voorraad/categorieen');
  const { data: groepen } = useData('/filament/types');
  const { data: kleuren, herlaad: herlaadKleuren } = useData('/filament/kleuren');
  const { data: leveranciers, herlaad: herlaadLev } = useData('/leveranciers');
  const { data: partijen, herlaad: herlaadPartijen } = useData(nieuw ? null : `/voorraad/artikelen/${id}/partijen`);
  const [prijsBewerk, setPrijsBewerk] = useState(null);   // 23-12: partij waarvan de prijs bewerkt wordt
  const [form, setForm] = useState(() => naarFormulier(null, startType));
  const [tab, setTab] = useState('voorraad');
  const [bezig, setBezig] = useState(false);
  const [versie, setVersie] = useState(0);
  const [boeking, setBoeking] = useState(null);   // 'in' | 'uit' | 'corrigeer'
  const [bijprinten, setBijprinten] = useState(false);

  const origineel = useMemo(() => naarFormulier(nieuw ? null : art, startType), [art, nieuw, startType]);
  useEffect(() => { setForm(origineel); }, [origineel]);
  const vuil = JSON.stringify(form) !== JSON.stringify(origineel);
  useEffect(() => { zetVuil(vuil); return () => zetVuil(false); }, [vuil, zetVuil]);

  const zet = veld => w => setForm(f => ({ ...f, [veld]: w }));
  const t = form.type;
  const heeftVoorraad = t !== 'dienst';
  // Tabblad dat bij dit type niet (meer) bestaat → eerste geldige tonen.
  const tabs = [
    ...(heeftVoorraad && !nieuw ? [['voorraad', 'Voorraad']] : []),
    ...(t === 'artikel' && form.zelf_geprint && origineel.zelf_geprint && !nieuw ? [['printprofiel', 'Printprofiel']] : []),
    ...(t === 'artikel' && origineel.wordt_verkocht && !nieuw ? [['onderdelen', 'Onderdelen']] : []),
    ...(!nieuw && (art?.webshop_slug || (t === 'artikel' && origineel.wordt_verkocht)) ? [['webshop', 'Webshop']] : []),
    ...(!nieuw && t !== 'dienst' && (origineel.wordt_gekocht || art?.besteld > 0) ? [['aankopen', 'Aankopen']] : []),
    ...(form.wordt_gekocht ? [['inkoop', `Inkoop${form.leveranciers.length ? ` (${form.leveranciers.length})` : ''}`]] : []),
    ...(!nieuw ? [['bestanden', "Foto's & bestanden"]] : []),
    ['notities', 'Notities'],
  ];
  const actieveTab = tabs.some(x => x[0] === tab) ? tab : tabs[0][0];

  const groep = (groepen || []).find(g => String(g.id) === String(form.filament_type_id));
  const actieve = alle || [];
  const pos = actieve.findIndex(a => String(a.id) === String(id));
  const voorstel = form.wordt_gekocht && form.wordt_verkocht ? voorstelVerkoopprijs(form.inkoopprijs, form.marge_pct) : null;

  function kiesType(nt) {
    setForm(f => ({
      ...f, type: nt,
      wordt_gekocht: nt === 'filament' ? true : nt === 'artikel' ? (f.wordt_gekocht || !f.zelf_geprint) : f.wordt_gekocht,
      wordt_verkocht: nt === 'filament' ? false : nt === 'dienst' ? (f.wordt_verkocht || !f.wordt_gekocht) : f.wordt_verkocht,
      zelf_geprint: nt === 'artikel' ? f.zelf_geprint : false,
      eenheid: nt === 'filament' ? 'rollen' : f.eenheid === 'rollen' ? 'stuks' : f.eenheid,
    }));
  }

  async function opslaan() {
    // 03-12: nieuwe kleur getypt maar nog niet toegevoegd → nu toevoegen (of de bestaande kiezen)
    let f = form;
    const w = kleurWacht.current;
    if (t === 'filament' && !f.kleur_id && w?.naam?.trim()) {
      try {
        const k = zoekKleur(kleuren || [], w.naam) || await nieuweKleur(w);
        f = { ...f, kleur_id: String(k.id) };
        setForm(x => ({ ...x, kleur_id: String(k.id) }));
      } catch (e) { melding(e.message, 'fout'); return; }
    }
    if (t === 'filament' && (!f.filament_type_id || !f.kleur_id)) { melding(!f.filament_type_id ? 'Kies een prijsgroep.' : 'Kies een kleur (of typ een nieuwe kleur en klik "Toevoegen").', 'fout'); return; }
    if (t !== 'filament' && !form.naam.trim()) { melding('Naam is verplicht.', 'fout'); document.getElementById('a-naam')?.focus(); return; }
    setBezig(true);
    try {
      if (nieuw) {
        const { id: nieuwId } = await api.post('/voorraad/artikelen', naarBody(f));
        zetVuil(false);
        melding('Artikel aangemaakt.');
        navigeer(`/voorraad/artikelen/${nieuwId}`);
      } else {
        await api.put(`/voorraad/artikelen/${id}`, naarBody(f));
        await herlaad(); setVersie(v => v + 1);
        melding('Opgeslagen.');
      }
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); }
  }
  function verwerp() {
    if (nieuw) { zetVuil(false); navigeer('/voorraad/artikelen'); return; }
    setForm(origineel);
  }
  async function kopieer() {
    setBezig(true);
    try {
      const k = await api.post(`/voorraad/artikelen/${id}/kopie`);
      melding(`Kopie gemaakt: "${k.naam}". Pas de naam en de gegevens aan.`);
      navigeer(`/voorraad/artikelen/${k.id}`);
    } catch (e) { melding(e.message, 'fout'); } finally { setBezig(false); }
  }
  async function archiveer(aan) {
    if (vuil) { melding('Sla eerst je wijzigingen op of verwerp ze.', 'fout'); return; }
    if (aan && !await bevestig({
      titel: 'Artikel archiveren',
      tekst: `${art.weergave} verdwijnt uit de lijsten en uit "te bestellen", maar blijft bewaard.${art.voorraad > 0 ? ` Er staat nog ${aantal(art.voorraad)} ${art.eenheid} op voorraad.` : ''} Herstellen kan via de filter "Gearchiveerd".`,
      bevestigLabel: 'Archiveren',
    })) return;
    try {
      await api.patch(`/voorraad/artikelen/${id}/archief`, { gearchiveerd: aan });
      await herlaad(); setVersie(v => v + 1);
      melding(aan ? 'Artikel gearchiveerd.' : 'Artikel hersteld.');
    } catch (e) { melding(e.message, 'fout'); }
  }
  async function verwijder() {
    if (!await bevestig({ titel: 'Artikel verwijderen', tekst: `${art.weergave} wordt definitief verwijderd. Dat kan enkel zolang er geen voorraadbewegingen of aankopen zijn. Archiveren is meestal beter.`, bevestigLabel: 'Definitief verwijderen', gevaarlijk: true })) return;
    try {
      await api.delete(`/voorraad/artikelen/${id}`);
      zetVuil(false); melding('Artikel verwijderd.'); navigeer('/voorraad/artikelen');
    } catch (e) { melding(e.message, 'fout'); }
  }
  function startBoeking(r) {
    if (vuil) { melding('Sla eerst je wijzigingen op of verwerp ze.', 'fout'); return; }
    setBoeking(r);
  }
  async function naBoeking() {
    setBoeking(null);
    await Promise.all([herlaad(), herlaadPartijen()]);
    setVersie(v => v + 1);
  }

  async function nieuweCategorie(naam) { const c = await api.post('/voorraad/categorieen', { naam }); await herlaadCat(); return c; }
  const kleurWacht = useRef(null);   // 03-12: getypte, nog niet toegevoegde kleur
  async function nieuweKleur({ basis, officieel, hex }) { const k = await api.post('/filament/kleuren', { basis, officieel, hex }); await herlaadKleuren(); return k; }
  async function nieuweLeverancier(naam) { const l = await api.post('/leveranciers', { naam }); await herlaadLev(); return l; }

  const zetRegel = (i, veld) => w => setForm(f => ({
    ...f, leveranciers: f.leveranciers.map((r, j) => (j === i ? { ...r, [veld]: w } : veld === 'voorkeur' && w ? { ...r, voorkeur: false } : r)),
  }));

  if (!nieuw && fout) return <><ControlePaneel kruimels={[{ label: 'Artikelen', naar: '/voorraad/artikelen' }, { label: 'Niet gevonden' }]} /><Fout tekst={fout} /></>;
  // Ook net na 'nieuw → opgeslagen' (zelfde scherm, nieuw id): wachten op de gegevens.
  if (!nieuw && !art) return <Laden />;

  const titel = nieuw ? 'Nieuw' : art.weergave;
  const archief = !nieuw && art?.gearchiveerd;
  const typeVast = !nieuw && art?.in_gebruik;

  return (
    <>
      <ControlePaneel
        kruimels={[{ label: 'Artikelen', naar: '/voorraad/artikelen' }, { label: titel }]}
        rechts={!nieuw && pos >= 0 && (
          <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            <span className="pager num">{pos + 1} / {actieve.length}</span>
            <button type="button" className="btn ghost" aria-label="Vorig artikel" disabled={pos <= 0} onClick={() => navigeer(`/voorraad/artikelen/${actieve[pos - 1].id}`)}>‹</button>
            <button type="button" className="btn ghost" aria-label="Volgend artikel" disabled={pos >= actieve.length - 1} onClick={() => navigeer(`/voorraad/artikelen/${actieve[pos + 1].id}`)}>›</button>
          </span>
        )}
      />
      <div className="sheet-wrap">
        <div className="sheet">
          <FormKnoppen vuil={vuil} nieuw={nieuw} bezig={bezig} onOpslaan={opslaan} onVerwerp={verwerp}
            gearchiveerd={archief} onKopieer={nieuw || t === 'filament' ? null : kopieer} onArchiveer={nieuw ? null : archiveer} onVerwijder={nieuw ? null : verwijder}
            terug={{ label: 'Artikelen', naar: '/voorraad/artikelen' }}
            links={!nieuw && heeftVoorraad ? <StatusBadge status={art.status} /> : null} />
          <div className="sheet-head">
            <div className="kop">
              <div className="seg" role="group" aria-label="Type" style={{ marginBottom: 8 }} title={typeVast ? 'Het type ligt vast zodra er voorraadbewegingen of aankopen zijn.' : undefined}>
                {['artikel', 'filament', 'dienst'].map(x => (
                  <button key={x} type="button" aria-pressed={t === x} disabled={typeVast && t !== x} onClick={() => kiesType(x)}>{TYPE_LABEL[x]}</button>
                ))}
              </div>
              {t === 'filament' ? (
                <div className="filkop">
                  <div>
                    <label htmlFor="a-groep" className="lbl">Prijsgroep (merk · materiaal soort)</label>
                    <select id="a-groep" className="inp titelkeuze" value={form.filament_type_id} onChange={e => zet('filament_type_id')(e.target.value)}>
                      <option value="">Kies een prijsgroep…</option>
                      {[...new Set((groepen || []).map(g => g.merk))].map(m => (
                        <optgroup key={m} label={m}>{groepen.filter(g => g.merk === m).map(g => <option key={g.id} value={g.id}>{g.merk} {g.materiaal}</option>)}</optgroup>))}
                    </select>
                    {groepen && groepen.length === 0 && <div className="hint">Nog geen prijsgroepen. Maak er eerst een in <Link naar="/instellingen/materiaal">Instellingen → Materiaalprijzen</Link>.</div>}
                  </div>
                  <div>
                    <label htmlFor="a-kleur" className="lbl">Kleur</label>
                    <KleurKeuze id="a-kleur" waarde={form.kleur_id} kleuren={kleuren || []} onKies={zet('kleur_id')} onNieuw={nieuweKleur} wacht={kleurWacht} />
                  </div>
                </div>
              ) : (
                <>
                  <label className="sr-only" htmlFor="a-naam">Naam</label>
                  <Invoer id="a-naam" waarde={form.naam} onWijzig={zet('naam')} className="inp titelveld" placeholder={t === 'dienst' ? 'Naam van de dienst (verplicht)' : 'Naam van het artikel (verplicht)'} />
                  <div className="vinkjes">
                    <Vinkje id="a-gekocht" aan={form.wordt_gekocht} onWijzig={zet('wordt_gekocht')}>Wordt gekocht</Vinkje>
                    <Vinkje id="a-verkocht" aan={form.wordt_verkocht} onWijzig={zet('wordt_verkocht')}>Wordt verkocht</Vinkje>
                    {t === 'artikel' && <Vinkje id="a-zelf" aan={form.zelf_geprint} onWijzig={zet('zelf_geprint')}>Printen we zelf</Vinkje>}
                  </div>
                </>
              )}
            </div>
            {!nieuw && heeftVoorraad && (
              <div className="smart">
                <SlimmeKnop icoon="spoel" getal={`${aantal(art.voorraad)} ${eenheid(art.voorraad, art.eenheid)}`} label="Op voorraad" onClick={() => setTab('voorraad')} />
                <SlimmeKnop icoon="lijst" getal={art.mutaties} label="Mutaties" naar={`/voorraad/mutaties?artikel=${art.id}`} />
                {art.besteld > 0 && <SlimmeKnop icoon="kar" getal={aantal(art.besteld)} label="Besteld" naar={`/inkoop/aankopen?artikel=${art.id}`} />}
              </div>
            )}
          </div>

          <div className="fields">
            <div>
              <Veld label="Categorie" id="a-cat">
                <KeuzeMetToevoegen id="a-cat" ariaLabel="Categorie" waarde={form.categorie_id} leegLabel="Geen categorie"
                  opties={(categorieen || []).map(c => ({ id: c.id, naam: c.pad }))} onKies={zet('categorie_id')} onNieuw={nieuweCategorie} watLabel="categorie" />
              </Veld>
              {t === 'artikel' && form.wordt_gekocht && (() => {   // 24-12: grondstof of inventaris (voorraadlijst van de boekhouder)
                const auto = art?.boekhouding_auto;
                const autoTekst = auto ? `Automatisch: ${auto.soort === 'inventaris' ? 'inventaris' : 'grondstof'}${auto.post ? ` (gekocht als ${auto.post})` : ''}` : 'Automatisch (volgens de aankoopcategorie)';
                return (
                  <Veld label="Voorraadlijst" id="a-boek" hint="Grondstof = op de voorraadlijst van je boekhoudster. Inventaris = je houdt het bij, maar het telt niet mee (bv. gereedschap).">
                    <select id="a-boek" className="inp" value={form.boekhouding || ''} onChange={e => zet('boekhouding')(e.target.value)}>
                      <option value="">{autoTekst}</option>
                      <option value="grondstof">Grondstof — op de voorraadlijst</option>
                      <option value="inventaris">Inventaris — niet op de voorraadlijst</option>
                    </select>
                  </Veld>
                );
              })()}
              {t !== 'filament' && (
                <Veld label="Eenheid" id="a-eenheid"><Invoer id="a-eenheid" waarde={form.eenheid} onWijzig={zet('eenheid')} placeholder="stuks, m, g, …" list="eenheden" /></Veld>
              )}
              {t === 'artikel' && heeftVoorraad && (   // 31-12: zoals filament: hoeveel rollen/verpakkingen open
                <Veld label="Aangebroken" id="a-open" hint="Bv. verpakkingstape of bubbelfolie: in de Voorraadtelling vul je dan ook in hoeveel er open / in gebruik zijn. Die tellen aan een deel van de prijs op de voorraadlijst.">
                  <Vinkje id="a-open" aan={openBijhouden(form)} onWijzig={zet('open_bijhouden')}>Aangebroken rollen/verpakkingen bijhouden</Vinkje>
                </Veld>
              )}
              {heeftVoorraad && <>
                <Veld label="Minimum" id="a-min" hint={t === 'filament' && groep ? `Leeg = prijsgroep (${groep.min_rollen ?? 'geen'} per kleur)` : 'Leeg = geen opvolging in "te bestellen"'}>
                  <Bedrag id="a-min" waarde={form.min_voorraad} onWijzig={zet('min_voorraad')} eenheid={form.eenheid} placeholder={t === 'filament' && groep?.min_rollen != null ? String(groep.min_rollen) : ''} />
                </Veld>
                <Veld label="Maximum" id="a-max" hint={t === 'filament' && groep ? `Leeg = prijsgroep (${groep.max_rollen ?? 'geen'})` : 'Te bestellen vult aan tot hier'}>
                  <Bedrag id="a-max" waarde={form.max_voorraad} onWijzig={zet('max_voorraad')} eenheid={form.eenheid} placeholder={t === 'filament' && groep?.max_rollen != null ? String(groep.max_rollen) : ''} />
                </Veld>
                <Veld label="Locatie" id="a-loc"><Invoer id="a-loc" waarde={form.locatie} onWijzig={zet('locatie')} placeholder="bv. kast 2, lade B" /></Veld>
              </>}
            </div>
            <div>
              {t === 'filament' ? <>
                <Veld label="Verkoopprijs"><span className="num">{groep ? `${euro(groep.verkoopprijs_per_kg)}/kg` : '—'}</span> <span className="sub">uit de prijsgroep</span></Veld>
                <Veld label="Rolgewicht" id="a-rol" hint={`Leeg = ${groep ? `${aantal(groep.rolgewicht_g)} g uit de prijsgroep` : 'uit de prijsgroep'}. Bv. 200 voor de kleine CaiLab-rolletjes: dezelfde kleur kan als 1 kg én als 200 g bestaan.`}>
                  <span className="unit"><input id="a-rol" className="inp num" inputMode="decimal" value={form.rol_g} onChange={e => zet('rol_g')(e.target.value)} placeholder={groep ? String(groep.rolgewicht_g) : '1000'} /><span>g per rol</span></span>
                </Veld>
                {!nieuw && <Veld label="Kostprijs"><span className="num">{art.kost_per_kg != null ? `${euro(art.kost_per_kg)}/kg` : '—'}</span> <span className="sub">{art.kost_per_kg != null ? `gemiddeld over de rollen op voorraad (${euro(art.gem_prijs)}/rol)` : 'nog geen rollen met een prijs'}</span></Veld>}
                <p className="note">Prijsgroepen (prijs per kg) beheer je in <Link naar="/instellingen/materiaal">Instellingen → Materiaalprijzen</Link>; namen van merken, materialen en kleuren in <Link naar="/voorraad/filament">Voorraad → Filamentcatalogus</Link>.</p>
              </> : <>
                {form.wordt_gekocht && (
                  <Veld label="Inkoopprijs" id="a-inkoop" hint="Incl. btw. Wordt bij elke ontvangst bijgewerkt met de laatste prijs.">
                    <Bedrag id="a-inkoop" waarde={form.inkoopprijs} onWijzig={zet('inkoopprijs')} eenheid={`€/${form.eenheid || 'eenheid'}`} />
                  </Veld>
                )}
                {form.wordt_gekocht && form.wordt_verkocht && (
                  <Veld label="Marge" id="a-marge"><Bedrag id="a-marge" waarde={form.marge_pct} onWijzig={zet('marge_pct')} eenheid="%" /></Veld>
                )}
                {form.wordt_verkocht && (
                  <Veld label="Verkoopprijs" id="a-verkoop"
                    hint={voorstel != null && naarInvoer(voorstel) !== form.verkoopprijs
                      ? <>Voorstel uit inkoop + marge: <button type="button" className="linkish" onClick={() => zet('verkoopprijs')(naarInvoer(voorstel))}>{euro(voorstel)}</button></>
                      : null}>
                    <Bedrag id="a-verkoop" waarde={form.verkoopprijs} onWijzig={zet('verkoopprijs')} eenheid={`€/${form.eenheid || 'eenheid'}`} placeholder="nog in te vullen" />
                  </Veld>
                )}
                {/* 24-10: enkel voor doorgerekende kosten (verzending); bij een zelf geprint product verborgen, tenzij per ongeluk aangevinkt */}
                {form.wordt_verkocht && (!form.zelf_geprint || form.vaste_prijs) && (
                  <Veld label="Doorgerekende kost" hint={form.zelf_geprint && form.vaste_prijs ? 'Let op: dit is bedoeld voor bv. verzendkosten, niet voor een geprint product. Vink het uit.' : null}>
                    <Vinkje id="a-vast" aan={form.vaste_prijs} onWijzig={zet('vaste_prijs')}>Zonder marge en buiten de btw-grondslag (bv. verzending)</Vinkje>
                  </Veld>
                )}
                {form.zelf_geprint && <KostPerStuk id={nieuw ? null : id} verkoopprijs={art?.verkoopprijs}
                  zelfVeld={<label className="sub" htmlFor="a-prod">Zelf ingevuld (enkel zolang er geen printprofiel of meting is)<Bedrag id="a-prod" waarde={form.productieprijs} onWijzig={zet('productieprijs')} eenheid={`€/${form.eenheid || 'eenheid'}`} /></label>} />}
                {!nieuw && heeftVoorraad && art.gem_prijs != null && (
                  <Veld label="Kostprijs voorraad"><span className="num">{euro(art.gem_prijs)}</span> <span className="sub">gemiddeld · waarde {euro(art.waarde)}</span></Veld>
                )}
              </>}
            </div>
          </div>
          <datalist id="eenheden"><option value="stuks" /><option value="m" /><option value="g" /><option value="ml" /><option value="set" /></datalist>

          <Tabs tabs={tabs} actief={actieveTab} onKies={setTab} />
          <div className="tabpanel">
            {actieveTab === 'voorraad' && (
              <>
                <div className="tabacties">
                  <button type="button" className="btn" onClick={() => startBoeking('in')}><Icoon naam="plus" maat={16} /> {form.zelf_geprint && !form.wordt_gekocht ? 'Geproduceerd' : 'Ontvangen'}</button>
                  <button type="button" className="btn" disabled={!art.voorraad} onClick={() => startBoeking('uit')}>{t === 'filament' ? 'Rol eraf / leeg' : 'Eraf boeken'}</button>
                  <button type="button" className="btn ghost" onClick={() => startBoeking('corrigeer')}>Aantal aanpassen</button>
                  {t === 'artikel' && origineel.zelf_geprint && <button type="button" className="btn" onClick={() => setBijprinten(true)}>Bijprinten…</button>}
                </div>
                {!partijen ? <Laden /> : partijen.length === 0 ? <p className="note">Nog geen partijen. Voorraad komt binnen via een aankoop (stap 3b) of met de knop hierboven.</p> : (
                  <div className="tabelvak">
                    <table className="mini">
                      <thead><tr><th>Ontvangen</th><th>Herkomst</th><th className="r">Ontvangen</th><th className="r">Resterend</th><th className="r">Prijs/{t === 'filament' ? 'rol' : 'eenheid'}</th><th>Locatie</th></tr></thead>
                      <tbody>
                        {partijen.map(p => (
                          <tr key={p.id} className={p.aantal_resterend > 0 ? '' : 'op'}>
                            <td className="num">{datum(p.ontvangen_op)}</td>
                            <td>{p.aankoop_nummer ? <Link naar={`/inkoop/aankopen/${p.aankoop_id}`} className="mono linkish">{p.aankoop_nummer}</Link>
                              : p.productie_dossier_nummer ? <span className="sub">geprint · <Link naar={`/dossiers/${p.productie_dossier_id}?tab=productie`} className="mono linkish">{p.productie_dossier_nummer}</Link></span>
                              : <span className="sub">manueel</span>}</td>
                            <td className="r num">{aantal(p.aantal_ontvangen)}</td>
                            <td className="r num"><b>{aantal(p.aantal_resterend)}</b></td>
                            <td className="r num">{prijsBewerk === p.id || p.prijs_per_eenheid == null
                              ? <PrijsInvullen partijId={p.id} waarde={p.prijs_per_eenheid == null ? '' : String(p.prijs_per_eenheid).replace('.', ',')} label={`Prijs partij ${datum(p.ontvangen_op)}`} onKlaar={async () => { setPrijsBewerk(null); await herlaadPartijen(); await herlaad(); }} />
                              : <button type="button" className="linkish" title="Aankoopprijs aanpassen (incl. btw)" onClick={() => setPrijsBewerk(p.id)}>{euro(p.prijs_per_eenheid)}</button>}</td>
                            <td>{p.locatie || <span className="sub">—</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
            {actieveTab === 'printprofiel' && <Printprofiel id={id} naam={form.naam} gewicht={art?.webshop_gewicht_g} onBijprinten={() => setBijprinten(true)} />}
            {actieveTab === 'onderdelen' && <Onderdelen id={id} />}
            {actieveTab === 'aankopen' && art && <ArtikelAankopen art={art} onGewijzigd={herlaad} />}
            {actieveTab === 'bestanden' && <ArtikelBestanden id={id} />}
            {actieveTab === 'webshop' && <WebshopFormulier art={art} onKlaar={herlaad} />}
            {actieveTab === 'inkoop' && (
              <>
                <p className="note" style={{ marginTop: 0 }}>Wat elke leverancier over dit artikel weet. De productcode (of omschrijving) van de leverancier gebruikt de factuurherkenning om een regel automatisch aan dit artikel te koppelen. De voorkeursleverancier verschijnt bij "te bestellen".</p>
                {form.leveranciers.length > 0 && (
                  <div className="tabelvak">
                    <table className="mini levtabel">
                      <thead><tr><th>Leverancier</th><th>Productcode</th><th>Omschrijving bij leverancier</th><th className="r">Prijs</th><th className="r">Levertijd</th><th>Voorkeur</th><th><span className="sr-only">Weg</span></th></tr></thead>
                      <tbody>
                        {form.leveranciers.map((r, i) => (
                          <tr key={i}>
                            <td style={{ minWidth: 170 }}><KeuzeMetToevoegen id={`l-${i}-lev`} ariaLabel="Leverancier" waarde={r.leverancier_id} opties={leveranciers || []} onKies={zetRegel(i, 'leverancier_id')} onNieuw={nieuweLeverancier} watLabel="leverancier" /></td>
                            <td><Invoer id={`l-${i}-code`} waarde={r.productcode} onWijzig={zetRegel(i, 'productcode')} aria-label="Productcode" className="inp mono" /></td>
                            <td><Invoer id={`l-${i}-oms`} waarde={r.omschrijving} onWijzig={zetRegel(i, 'omschrijving')} aria-label="Omschrijving bij leverancier" /></td>
                            <td className="r"><Invoer id={`l-${i}-prijs`} waarde={r.laatste_prijs} onWijzig={zetRegel(i, 'laatste_prijs')} aria-label="Laatste prijs" className="inp num" inputMode="decimal" style={{ width: 80 }} /></td>
                            <td className="r"><Invoer id={`l-${i}-dagen`} waarde={r.levertijd_dagen} onWijzig={zetRegel(i, 'levertijd_dagen')} aria-label="Levertijd in dagen" className="inp num" inputMode="numeric" style={{ width: 56 }} placeholder="d" /></td>
                            <td><input type="radio" name="voorkeur" aria-label="Voorkeursleverancier" checked={r.voorkeur} onChange={() => zetRegel(i, 'voorkeur')(true)} /></td>
                            <td><button type="button" className="btn ghost" aria-label="Regel weghalen" onClick={() => setForm(f => ({ ...f, leveranciers: f.leveranciers.filter((_, j) => j !== i) }))}><Icoon naam="kruis" maat={14} /></button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => setForm(f => ({ ...f, leveranciers: [...f.leveranciers, { ...LEGE_REGEL, voorkeur: f.leveranciers.length === 0 }] }))}>
                  <Icoon naam="plus" maat={16} /> Leverancier toevoegen
                </button>
              </>
            )}
            {actieveTab === 'notities' && (
              <>
                <label className="sr-only" htmlFor="a-notities">Notities</label>
                <textarea id="a-notities" className="inp" rows={4} value={form.notities} onChange={e => zet('notities')(e.target.value)} placeholder="Afmetingen, gebruik, opmerkingen…" />
              </>
            )}
          </div>
        </div>
        {!nieuw && <Historiek entiteit="artikel" id={id} versie={versie} />}
      </div>
      {bijprinten && <PrintopdrachtDialoog a={{ id: Number(id), weergave: art.weergave, voorraad: art.voorraad, in_productie: art.in_productie, voorstel: Math.max(1, (art.min_eff ?? 0) - (art.voorraad ?? 0) - (art.in_productie ?? 0)) }} onSluit={() => setBijprinten(false)} />}
      {boeking && <BoekingDialoog richting={boeking} artikel={art} onSluit={() => setBoeking(null)} onKlaar={naBoeking} />}
    </>
  );
}
