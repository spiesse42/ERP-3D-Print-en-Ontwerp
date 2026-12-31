import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, FormKnoppen, Statusbalk, Veld, Tabs, Laden, Fout } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';
import Historiek from '../../schil/Historiek.jsx';
import Bijlagen from '../../schil/Bijlagen.jsx';
import Icoon from '../../schil/Icoon.jsx';
import KeuzeMetToevoegen from '../../components/KeuzeMetToevoegen.jsx';
import { euro, aantal, datum, naarInvoer, uitInvoer, vandaag } from '../../lib/formaat.js';
import { STAPPEN, STAP_INDEX, AankoopStatus } from './aankoop.jsx';
import AankoopCategorie from '../../components/AankoopCategorie.jsx';
import OntvangDialoog from './OntvangDialoog.jsx';

let volgnr = 0;
const nieuweSleutel = () => `n${++volgnr}`;
const s = v => (v == null ? '' : String(v));

function naarFormulier(a) {
  if (!a) return { kop: { leverancier_id: '', datum: vandaag(), extern_bestelnummer: '', extern_factuurnummer: '', notities: '' }, regels: [] };
  return {
    kop: { leverancier_id: s(a.leverancier_id), datum: a.datum, extern_bestelnummer: a.extern_bestelnummer || '', extern_factuurnummer: a.extern_factuurnummer || '', notities: a.notities || '' },
    regels: a.regels.map(r => ({
      sleutel: `r${r.id}`, id: r.id, soort: r.soort, artikel_id: s(r.artikel_id),
      plaatshouder_materiaal_id: s(r.plaatshouder_materiaal_id), plaatshouder_kleur_id: s(r.plaatshouder_kleur_id),
      omschrijving: r.omschrijving || '', aantal: naarInvoer(r.aantal), prijs_per_eenheid: naarInvoer(r.prijs_per_eenheid), kost_soort: r.kost_soort || '', categorie_id: r.categorie_id ?? null,
    })),
  };
}
const SOORT_LABEL = { artikel: 'Artikel', plaatshouder: 'Filament (merk later)', kost: 'Kost' };
const LEGE_REGEL = { soort: 'artikel', artikel_id: '', plaatshouder_materiaal_id: '', plaatshouder_kleur_id: '', omschrijving: '', aantal: '1', prijs_per_eenheid: '' };

export default function AankoopFormulier() {
  const { id } = useParams();
  const nieuw = id === 'nieuw';
  const { melding, bevestig, zetVuil, navigeer } = useOmgeving();
  const { data: ak, fout, herlaad } = useData(nieuw ? null : `/inkoop/aankopen/${id}`);
  const { data: leveranciers, herlaad: herlaadLev } = useData('/leveranciers');
  const { data: artikelen } = useData('/voorraad/artikelen');
  const { data: materialen } = useData('/filament/materialen');
  const { data: kleuren } = useData('/filament/kleuren');
  const { data: cats, herlaad: herlaadCats } = useData('/inkoop/categorieen');   // 24-12
  const [form, setForm] = useState(() => naarFormulier(null));
  const [tab, setTab] = useState('regels');
  const [bezig, setBezig] = useState(false);
  const [versie, setVersie] = useState(0);
  const [ontvangen, setOntvangen] = useState(false);
  const { data: prijzen } = useData(form.kop.leverancier_id ? `/inkoop/prijzen?leverancier_id=${form.kop.leverancier_id}` : '/inkoop/prijzen');

  const origineel = useMemo(() => naarFormulier(nieuw ? null : ak), [ak, nieuw]);
  useEffect(() => { setForm(origineel); }, [origineel]);
  const vergelijk = f => JSON.stringify({ kop: f.kop, regels: f.regels.map(({ sleutel, ...r }) => r) });
  const vuil = vergelijk(form) !== vergelijk(origineel);
  useEffect(() => { zetVuil(vuil); return () => zetVuil(false); }, [vuil, zetVuil]);

  const status = nieuw ? 'concept' : ak?.status;
  const alleenLezen = status === 'geannuleerd';
  const oudPerId = new Map((ak?.regels || []).map(r => [r.id, r]));
  const zetKop = k => w => setForm(f => ({ ...f, kop: { ...f.kop, [k]: w } }));
  const zetRegel = (i, k) => w => setForm(f => ({ ...f, regels: f.regels.map((r, j) => {
    if (j !== i) return r;
    const n = { ...r, [k]: w };
    // artikel gekozen en nog geen prijs → laatste prijs bij deze leverancier
    if (k === 'artikel_id' && w && !r.prijs_per_eenheid && prijzen?.[w]?.prijs != null) n.prijs_per_eenheid = naarInvoer(prijzen[w].prijs);
    if (k === 'soort') Object.assign(n, { artikel_id: '', plaatshouder_materiaal_id: '', plaatshouder_kleur_id: '' });
    return n;
  }) }));
  const totaal = form.regels.reduce((t, r) => { const a = uitInvoer(r.aantal), p = uitInvoer(r.prijs_per_eenheid); return t + (a > 0 && p !== null && !Number.isNaN(p) && (p >= 0 || r.soort === 'kost') ? a * p : 0); }, 0);

  const body = () => ({
    ...form.kop,
    regels: form.regels.map(r => ({ ...r, aantal: uitInvoer(r.aantal), prijs_per_eenheid: uitInvoer(r.prijs_per_eenheid) })),
  });

  async function opslaan() {
    setBezig(true);
    try {
      if (nieuw) {
        const { id: nieuwId } = await api.post('/inkoop/aankopen', body());
        zetVuil(false); melding('Aankoop aangemaakt.'); navigeer(`/inkoop/aankopen/${nieuwId}`);
      } else {
        await api.put(`/inkoop/aankopen/${id}`, body());
        await herlaad(); setVersie(v => v + 1); melding('Opgeslagen.');
      }
    } catch (e) { melding(e.message, 'fout'); }
    finally { setBezig(false); }
  }
  function verwerp() {
    if (nieuw) { zetVuil(false); navigeer('/inkoop/aankopen'); return; }
    setForm(origineel);
  }
  async function verwijder() {
    if (!await bevestig({ titel: 'Aankoop verwijderen', tekst: `${ak.nummer} wordt definitief verwijderd, met regels en bijlagen.`, bevestigLabel: 'Definitief verwijderen', gevaarlijk: true })) return;
    try { await api.delete(`/inkoop/aankopen/${id}`); zetVuil(false); melding('Aankoop verwijderd.'); navigeer('/inkoop/aankopen'); }
    catch (e) { melding(e.message, 'fout'); }
  }
  async function actie(pad, tekst, vraag, daarna) {
    if (vuil) { melding('Sla eerst je wijzigingen op of verwerp ze.', 'fout'); return; }
    if (vraag && !await bevestig(vraag)) return;
    try { const na = await api.post(`/inkoop/aankopen/${id}/${pad}`); await herlaad(); setVersie(v => v + 1); if (!daarna?.(na)) melding(tekst); }
    catch (e) { melding(e.message, 'fout'); }
  }
  // 31-12: oude factuur (zonder voorraad) toch in voorraad: meteen het ontvangvenster, of uitleg als er geen artikel op staat
  // 31-12: kostregel → artikel (aangemaakt of op naam gevonden); bij een ingeboekte aankoop meteen in voorraad
  const alsArtikel = async regel => {
    if (vuil) { melding('Sla eerst je wijzigingen op of verwerp ze.', 'fout'); return; }
    const cat = (cats?.categorieen || []).find(c => c.id === regel.categorie_id);
    const kostCat = cat && cat.telt_als !== 'voorraad';
    const ingeboekt = !!ak.besteld_op;
    if (!await bevestig({
      titel: 'Als artikel in voorraad?',
      tekst: `Van "${regel.omschrijving}" wordt een artikel gemaakt (of het bestaande artikel met die naam gebruikt) en deze regel wordt eraan gekoppeld.${ingeboekt ? ` ${aantal(regel.aantal)} komt meteen in voorraad, op de factuurdatum en aan de factuurprijs; wat al verbruikt is zet je recht in de Voorraadtelling.` : ' Het komt in voorraad zodra je de aankoop ontvangt.'}${kostCat ? ` Let op: de categorie "${cat.naam}" telt als kost. Het artikel staat dan als inventaris, niet op de voorraadlijst van je boekhoudster. Moet het meetellen (bv. lijm voor je producten), kies dan eerst een voorraadcategorie zoals "Onderdelen voor producten" en sla op.` : ''}`,
      bevestigLabel: 'Artikel maken', annuleerLabel: 'Terug',
    })) return;
    try {
      const { verslag } = await api.post(`/inkoop/aankopen/${ak.id}/regels/${regel.id}/artikel`, {});
      melding(`${verslag.naam}: ${verslag.nieuw ? 'nieuw artikel aangemaakt' : 'gekoppeld aan het bestaande artikel'}${verslag.ingeboekt ? `, ${aantal(verslag.aantal)} in voorraad` : ''}.`);
      await herlaad(); setVersie(v => v + 1);
    } catch (e) { melding(e.message, 'fout'); }
  };

  const tochOntvangen = () => actie('heropenen', '', { titel: 'Toch in voorraad ontvangen?', tekst: `${ak.nummer} werd ingelezen zonder voorraad (de voorraad was al geteld). Heropenen om (een deel van) de regels toch in voorraad te ontvangen? Je kiest daarna zelf hoeveel.`, bevestigLabel: 'Heropenen', annuleerLabel: 'Terug' },
    na => {
      if (na?.regels?.some(r => r.openstaand > 0)) { setOntvangen(true); return true; }
      melding('Heropend als concept. Op deze factuur staat geen artikel, enkel kosten: zet de juiste regel bij Soort op "Artikel", kies het artikel en sla op. Daarna "Direct ontvangen".');
      return true;
    });
  function startOntvangen() {
    if (vuil) { melding('Sla eerst je wijzigingen op of verwerp ze.', 'fout'); return; }
    if (!ak.leverancier_id) { melding('Kies eerst een leverancier en sla op.', 'fout'); return; }
    setOntvangen(true);
  }
  async function nieuweLeverancier(naam) { const l = await api.post('/leveranciers', { naam }); await herlaadLev(); return l; }

  if (!nieuw && fout) return <><ControlePaneel kruimels={[{ label: 'Aankopen', naar: '/inkoop/aankopen' }, { label: 'Niet gevonden' }]} /><Fout tekst={fout} /></>;
  if (!nieuw && !ak) return <Laden />;

  const heeftOpen = !nieuw && ak.regels.some(r => r.openstaand > 0);
  const workflow = nieuw ? null : ({
    concept: <>
      <button type="button" className="btn primary" onClick={() => actie('bestellen', 'Besteld.')}>Bestellen</button>
      {heeftOpen && <button type="button" className="btn" onClick={startOntvangen}>Direct ontvangen</button>}
      <button type="button" className="btn ghost" onClick={() => actie('annuleren', 'Aankoop geannuleerd.', { titel: 'Aankoop annuleren', tekst: `${ak.nummer} annuleren?`, bevestigLabel: 'Annuleren', annuleerLabel: 'Terug' })}>Annuleren</button>
    </>,
    besteld: <>
      <button type="button" className="btn primary" onClick={startOntvangen}>Ontvangen</button>
      <button type="button" className="btn ghost" onClick={() => actie('heropenen', 'Terug naar concept.')}>Terug naar concept</button>
      <button type="button" className="btn ghost" onClick={() => actie('annuleren', 'Aankoop geannuleerd.', { titel: 'Bestelling annuleren', tekst: `${ak.nummer} annuleren? Niets is al ontvangen.`, bevestigLabel: 'Annuleren', annuleerLabel: 'Terug' })}>Annuleren</button>
    </>,
    deels: <button type="button" className="btn primary" onClick={startOntvangen}>Rest ontvangen</button>,
    ontvangen: null,
    afgesloten: ak?.zonder_voorraad
      ? <button type="button" className="btn" title="Oude factuur, ingelezen zonder voorraad. Heropenen = de regels toch nog (deels) in voorraad ontvangen." onClick={tochOntvangen}>Toch in voorraad ontvangen…</button>
      : <button type="button" className="btn ghost" title="Enkel kosten, niets te ontvangen. Heropenen = terug naar concept om de regels aan te passen (bv. een regel als artikel)." onClick={() => actie('heropenen', 'Terug naar concept: pas de regels aan en sla op.', { titel: 'Heropenen?', tekst: `${ak.nummer} terug naar concept om de regels aan te passen?`, bevestigLabel: 'Heropenen', annuleerLabel: 'Terug' })}>Heropenen om aan te passen…</button>,
    geannuleerd: <button type="button" className="btn" onClick={() => actie('heropenen', 'Aankoop heropend.')}>Heropenen</button>,
  })[status];

  const artOpties = (artikelen || []);
  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Aankopen', naar: '/inkoop/aankopen' }, { label: nieuw ? 'Nieuw' : ak.nummer, mono: true }]} />
      <div className="sheet-wrap">
        <div className="sheet">
          <FormKnoppen vuil={vuil} nieuw={nieuw} bezig={bezig} onOpslaan={opslaan} onVerwerp={verwerp}
            onVerwijder={!nieuw && status === 'concept' ? verwijder : null}
            terug={{ label: 'Aankopen', naar: '/inkoop/aankopen' }}
            links={status === 'geannuleerd' ? <span className="lint">Geannuleerd</span> : null} />
          {!nieuw && (
            <div className="sheet-status">
              <div className="btns">{workflow}</div>
              {status !== 'geannuleerd' && <Statusbalk stappen={STAPPEN} huidig={STAP_INDEX[status]} />}
            </div>
          )}
          <div className="sheet-head">
            <div className="kop">
              <div className="nr">Aankoop</div>
              <h2 className="mono-titel">{nieuw ? 'Nieuw' : ak.nummer}</h2>
            </div>
          </div>
          <div className="fields">
            <div>
              <Veld label="Leverancier" id="ak-lev">
                {alleenLezen ? <span>{ak.leverancier || '—'}</span> : (
                  <KeuzeMetToevoegen id="ak-lev" ariaLabel="Leverancier" waarde={form.kop.leverancier_id} leegLabel="Kies een leverancier…"
                    opties={leveranciers || []} onKies={zetKop('leverancier_id')} onNieuw={nieuweLeverancier} watLabel="leverancier" />
                )}
              </Veld>
              <Veld label="Datum" id="ak-datum" hint="Datum van de bestelling of van de factuur/het bonnetje.">
                <input id="ak-datum" type="date" className="inp" disabled={alleenLezen} value={form.kop.datum} onChange={e => zetKop('datum')(e.target.value)} />
              </Veld>
              <Veld label="Bestelnr. webshop" id="ak-bnr" hint="Van de bestelbon. Een factuur met dit nummer wordt aan deze aankoop gekoppeld.">
                <input id="ak-bnr" className="inp" disabled={alleenLezen} value={form.kop.extern_bestelnummer} onChange={e => zetKop('extern_bestelnummer')(e.target.value)} />
              </Veld>
              <Veld label="Factuurnr. leverancier" id="ak-fnr" hint="Enkel intern, komt nooit op een klantdocument.">
                <input id="ak-fnr" className="inp" disabled={alleenLezen} value={form.kop.extern_factuurnummer} onChange={e => zetKop('extern_factuurnummer')(e.target.value)} />
              </Veld>
            </div>
            <div>
              <Veld label="Status">{nieuw ? <span className="sub">Concept</span> : <AankoopStatus status={status} zonderVoorraad={!!ak?.zonder_voorraad} />}</Veld>
              {!nieuw && <Veld label="Besteld op"><span className="num">{ak.besteld_op ? datum(ak.besteld_op) : '—'}</span></Veld>}
              <Veld label="Totaal"><b className="num">{euro(totaal)}</b> <span className="sub">incl. btw</span></Veld>
            </div>
          </div>

          <Tabs tabs={[['regels', `Regels (${form.regels.length})`], ...(nieuw ? [] : [['bijlagen', 'Bijlagen']]), ['notities', 'Notities']]} actief={tab} onKies={setTab} />
          <div className="tabpanel">
            {tab === 'regels' && (
              <>
                {form.regels.length > 0 && (
                  <div className="tabelvak">
                    <table className="mini regeltabel">
                      <thead><tr>
                        <th>Soort</th><th>Wat</th><th className="r">Aantal</th><th className="r">Prijs/eenheid</th><th className="r">Subtotaal</th>
                        {!nieuw && <th className="r">Ontvangen</th>}<th><span className="sr-only">Weg</span></th>
                      </tr></thead>
                      <tbody>
                        {form.regels.map((r, i) => {
                          const oud = r.id ? oudPerId.get(r.id) : null;
                          const vast = alleenLezen || (oud?.ontvangen > 0);
                          const a = uitInvoer(r.aantal), p = uitInvoer(r.prijs_per_eenheid);
                          const art = artOpties.find(x => String(x.id) === r.artikel_id);
                          return (
                            <tr key={r.sleutel}>
                              <td style={{ width: 170 }}>
                                {vast ? <span className="sub">{SOORT_LABEL[r.soort]}</span> : (
                                  <select className="inp" aria-label="Soort regel" value={r.soort} onChange={e => zetRegel(i, 'soort')(e.target.value)}>
                                    {Object.entries(SOORT_LABEL).map(([w, l]) => <option key={w} value={w}>{l}</option>)}
                                  </select>
                                )}
                              </td>
                              <td style={{ minWidth: 240 }}>
                                {r.soort === 'artikel' && (vast ? <span>{oud?.weergave}</span> : (
                                  <>
                                    <select className="inp" aria-label="Artikel" value={r.artikel_id} onChange={e => zetRegel(i, 'artikel_id')(e.target.value)}>
                                      <option value="">Kies een artikel…</option>
                                      {artOpties.map(x => <option key={x.id} value={x.id}>{x.weergave}{x.type === 'dienst' ? ' (dienst)' : ''}</option>)}
                                    </select>
                                    {prijzen?.[r.artikel_id]?.productcode && <div className="sub mono">{prijzen[r.artikel_id].productcode}</div>}
                                  </>
                                ))}
                                {r.soort === 'plaatshouder' && (vast ? <span>{oud?.weergave}</span> : (
                                  <div style={{ display: 'flex', gap: 6 }}>
                                    <select className="inp" aria-label="Type filament" value={r.plaatshouder_materiaal_id} onChange={e => zetRegel(i, 'plaatshouder_materiaal_id')(e.target.value)}>
                                      <option value="">Type…</option>
                                      {(materialen || []).map(m => <option key={m.id} value={m.id}>{m.naam}</option>)}
                                    </select>
                                    <select className="inp" aria-label="Kleur" value={r.plaatshouder_kleur_id} onChange={e => zetRegel(i, 'plaatshouder_kleur_id')(e.target.value)}>
                                      <option value="">Kleur…</option>
                                      {(kleuren || []).map(k => <option key={k.id} value={k.id}>{k.naam}</option>)}
                                    </select>
                                  </div>
                                ))}
                                {r.soort === 'kost' && (<>
                                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                    <input className="inp" aria-label="Omschrijving" disabled={alleenLezen} placeholder="bv. Verzending" value={r.omschrijving} onChange={e => zetRegel(i, 'omschrijving')(e.target.value)} />
                                    {/* 31-12: een kost (lijm, tape, …) toch als artikel in voorraad */}
                                    {!alleenLezen && oud?.soort === 'kost' && <button type="button" className="btn klein" style={{ whiteSpace: 'nowrap' }}
                                      title="Maak van deze regel een artikel dat in de voorraad meetelt" onClick={() => alsArtikel(oud)}>Als artikel</button>}
                                  </div>
                                </>)}
                                {/* 24-12: categorie (leeg = het ERP raadt bij het bewaren) */}
                                <div style={{ marginTop: 4 }}>
                                  <AankoopCategorie klein disabled={alleenLezen} categorieen={cats?.categorieen} waarde={r.categorie_id ?? null} label={`Categorie regel ${i + 1}`}
                                    onKies={async ({ categorie_id, nieuw: nc }) => {
                                      let cid = categorie_id;
                                      if (nc) { try { cid = (await api.post('/inkoop/categorieen', nc)).id; await herlaadCats(); } catch (e) { melding(e.message, 'fout'); return; } }
                                      setForm(f => ({ ...f, regels: f.regels.map((x, j) => (j === i ? { ...x, categorie_id: cid, categorie_zelf: true } : x)) }));
                                    }} />
                                  {oud?.categorie && r.categorie_id === oud.categorie_id && !oud.categorie_zelf && <span className="sub" title="Geraden door het ERP; kies zelf om het vast te zetten"> geraden</span>}
                                </div>
                              </td>
                              <td className="r"><input className="inp num" aria-label="Aantal" inputMode="decimal" style={{ width: 70 }} disabled={alleenLezen} value={r.aantal} onChange={e => zetRegel(i, 'aantal')(e.target.value)} />{art && (() => {
                                // 31-12: per verpakking gekocht → hoeveel stuks dat in voorraad geeft
                                const fv = r.soort === 'artikel' ? ((oud && String(oud.artikel_id) === String(r.artikel_id) ? oud.per_verpakking : null) ?? art.stuks_per_verpakking) : null;
                                return fv > 0 && fv !== 1 ? <div className="sub" title={`1 verpakking = ${aantal(fv)} stuks (instellen bij het artikel, tabblad Aankopen)`}>× {aantal(fv)}{a > 0 ? ` = ${aantal(Math.round(a * fv * 1e4) / 1e4)} st.` : ''}</div> : <div className="sub">{art.eenheid}</div>;
                              })()}</td>
                              <td className="r"><input className="inp num" aria-label="Prijs per eenheid" inputMode="decimal" style={{ width: 80 }} disabled={vast} value={r.prijs_per_eenheid} onChange={e => zetRegel(i, 'prijs_per_eenheid')(e.target.value)} /></td>
                              <td className="r num">{a > 0 && p !== null && !Number.isNaN(p) && (p >= 0 || r.soort === 'kost') ? euro(a * p) : <span className="sub">—</span>}</td>
                              {!nieuw && <td className="r num">{oud?.ontvangbaar ? `${aantal(oud.ontvangen)} / ${aantal(oud.aantal)}` : <span className="sub">—</span>}</td>}
                              <td>{!vast && <button type="button" className="btn ghost" aria-label="Regel weghalen" onClick={() => setForm(f => ({ ...f, regels: f.regels.filter((_, j) => j !== i) }))}><Icoon naam="kruis" maat={14} /></button>}
                                {/* 29-09: al ontvangen, maar nog niets van gebruikt (bv. een dubbele regel) → mag weg, voorraad gaat terug */}
                                {vast && !alleenLezen && oud?.wegbaar && <button type="button" className="btn ghost" aria-label={`Ontvangen regel ${oud.weergave} weghalen`}
                                  title="Al ontvangen, maar nog niets van gebruikt: weghalen boekt de voorraad terug"
                                  onClick={async () => {
                                    if (!await bevestig({ titel: 'Ontvangen regel weghalen', tekst: `${oud.weergave}: ${aantal(oud.ontvangen)} ${oud.eenheid || 'stuks'} ${oud.ontvangen === 1 ? 'werd' : 'werden'} al ontvangen. Weghalen haalt ze ook uit de voorraad (bv. een dubbele regel). Klik daarna op Opslaan.`, bevestigLabel: 'Weghalen', annuleerLabel: 'Terug', gevaarlijk: true })) return;
                                    setForm(f => ({ ...f, regels: f.regels.filter((_, j) => j !== i) }));
                                  }}><Icoon naam="kruis" maat={14} /></button>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {!alleenLezen && (
                  <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => setForm(f => ({ ...f, regels: [...f.regels, { ...LEGE_REGEL, sleutel: nieuweSleutel() }] }))}>
                    <Icoon naam="plus" maat={16} /> Regel toevoegen
                  </button>
                )}
                <p className="note">Prijzen incl. btw. Verzendkosten als aparte kostregel; die tellen niet mee in de kostprijs van de artikelen. Een ontvangen regel kan nog weg zolang er niets van gebruikt is (de voorraad gaat dan mee terug). Een nieuw artikel maak je eerst aan in <Link naar="/voorraad/artikelen/nieuw">Voorraad → Artikelen</Link>.</p>
              </>
            )}
            {tab === 'bijlagen' && !nieuw && <Bijlagen entiteit="aankoop" id={id} onGewijzigd={() => setVersie(v => v + 1)} />}
            {tab === 'notities' && (
              <>
                <label className="sr-only" htmlFor="ak-notities">Notities</label>
                <textarea id="ak-notities" className="inp" rows={4} disabled={alleenLezen} value={form.kop.notities} onChange={e => zetKop('notities')(e.target.value)} placeholder="Bv. bestelnummer op de website, afspraken over levering…" />
              </>
            )}
          </div>
        </div>
        {!nieuw && <Historiek entiteit="aankoop" id={id} versie={versie} />}
      </div>
      {ontvangen && <OntvangDialoog aankoop={ak} onSluit={() => setOntvangen(false)} onKlaar={async () => { setOntvangen(false); await herlaad(); setVersie(v => v + 1); }} />}
    </>
  );
}
