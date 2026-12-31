// 24-12: Voorraad → Startoverzicht. De voorraad als vertrekpunt, per post
// (Filament, Onderdelen, Verpakking, …) met waarde, en een controlelijst van
// wat nog nagekeken moet worden. Is de lijst leeg, dan kan de voorraadlijst
// van 31/12 vastgelegd worden (= beginvoorraad van het nieuwe jaar).
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { useData } from '../../schil/useData.js';
import { useOmgeving } from '../../schil/Omgeving.jsx';
import { ControlePaneel, Laden, Fout } from '../../schil/Weergaven.jsx';
import { Link } from '../../schil/Schil.jsx';
import { euro, aantal, datum } from '../../lib/formaat.js';
import PrijsInvullen from '../../components/PrijsInvullen.jsx';
import { FilterTabel } from '../../components/KolomFilter.jsx';

// 31-12: kolomfilters (zoals Excel)
const KF_POSTEN = [
  { id: 'post', kop: 'Post', waarde: p => p.naam, cel: p => <><b>{p.naam}</b>{p.inventaris && <span className="badge b-neutral" style={{ marginLeft: 6 }} title="Gekocht als kost: telt niet mee op de voorraadlijst van de boekhouder">inventaris</span>}</> },
  { id: 'soort', kop: 'Soort', waarde: p => (p.inventaris ? 'Inventaris' : 'Voorraad') },
  { id: 'artikelen', kop: 'Artikelen', getal: true, klasse: 'r num', waarde: p => p.artikelen },
  { id: 'waarde', kop: 'Waarde', getal: true, klasse: 'r num', waarde: p => p.waarde, label: v => euro(v) },
  { id: 'zonder', kop: 'Zonder prijs', getal: true, klasse: 'r num', waarde: p => p.zonder_prijs || null, cel: p => (p.zonder_prijs ? <span className="badge b-warn">{p.zonder_prijs}</span> : '') },
];
const kfRegels = art => [
  { id: 'omschrijving', kop: 'Artikel', waarde: r => r.omschrijving, cel: r => <><Link naar={art(r.artikel_id)}>{r.omschrijving}</Link>{r.open > 0 && <span className="sub"> · {r.open} open</span>}</> },
  { id: 'post', kop: 'Post', waarde: r => r.post || null },
  { id: 'aantal', kop: 'Aantal', getal: true, klasse: 'r num', waarde: r => r.aantal, label: v => aantal(v) },
  { id: 'prijs', kop: 'Prijs', getal: true, klasse: 'r num', waarde: r => r.prijs ?? null, cel: r => (r.prijs == null ? <span className="badge b-warn">geen</span> : euro(r.prijs)) },
  { id: 'waarde', kop: 'Waarde', getal: true, klasse: 'r num', waarde: r => r.waarde, label: v => euro(v) },
];
// 31-12: met een vinkje per regel voor "Artikel maken"
const kfKost = (gekozen, wissel) => [
  { id: 'kies', kop: null, waarde: x => x.id, cel: x => <input type="checkbox" aria-label={`${x.omschrijving} kiezen`} checked={gekozen.has(x.id)} onChange={() => wissel(x.id)} /> },
  { id: 'datum', kop: 'Datum', klasse: 'num', waarde: x => x.datum || null, label: v => datum(v) },
  { id: 'leverancier', kop: 'Leverancier', waarde: x => x.leverancier || null, cel: x => <>{x.leverancier || '—'}<div className="sub"><Link naar={`/inkoop/aankopen/${x.aankoop_id}`}>{x.nummer}</Link></div></> },
  { id: 'omschrijving', kop: 'Omschrijving', waarde: x => x.omschrijving || null, cel: x => <span style={{ overflowWrap: 'anywhere' }}>{x.omschrijving}</span> },
  { id: 'aantal', kop: 'Aantal', getal: true, klasse: 'r num', waarde: x => x.aantal, label: v => aantal(v) },
  { id: 'bedrag', kop: 'Bedrag', getal: true, klasse: 'r num', waarde: x => x.bedrag, label: v => euro(v) },
  { id: 'post', kop: 'Post', waarde: x => x.post || null },
];

function Blok({ titel, n, uitleg, kleur = 'b-warn', open: start = true, children }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start' }}>
        <button type="button" className="btn ghost klein" aria-expanded={open} onClick={() => setOpen(x => !x)}>{open ? '▾' : '▸'}</button>
        {titel} <span className={`badge ${n ? kleur : 'b-pos'}`}>{n || '✓'}</span>
      </h3>
      {open && <div className="pbody">{uitleg && <p className="sub" style={{ marginTop: 0 }}>{uitleg}</p>}{n > 0 ? children : <p className="sub" style={{ margin: 0 }}>Niets te doen.</p>}</div>}
    </div>
  );
}

export default function Startoverzicht() {
  const { data: s, fout, laden, herlaad } = useData('/voorraad/startoverzicht');
  const { melding } = useOmgeving();
  const [toonPost, setToonPost] = useState(null);
  const [gekozen, setGekozen] = useState(() => new Set());
  const [bezig, setBezig] = useState(false);
  if (fout) return <Fout tekst={fout} />;
  if (!s) return laden ? <Laden /> : null;
  const c = s.controles;
  const prijsOk = async v => { try { await api.post('/filament/catalogus/prijs-ok', { partijen: v.partijen }); melding('Prijs bevestigd.'); await herlaad(); } catch (e) { melding(e.message, 'fout'); } };
  const art = id => `/voorraad/artikelen/${id}`;
  // 31-12: gekozen kostregels → artikels in voorraad (enkel regels die nog in de lijst staan)
  const kost = c.gekocht_niet_in_voorraad;
  const keuze = kost.filter(x => gekozen.has(x.id));
  const wissel = id => setGekozen(g => { const n = new Set(g); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const alles = kost.length > 0 && keuze.length === kost.length;
  const artikelenMaken = async () => {
    if (!keuze.length || bezig) return;
    setBezig(true);
    try {
      const { verslag } = await api.post('/voorraad/startoverzicht/artikelen-maken', { regel_ids: keuze.map(x => x.id) });
      const nieuw = verslag.filter(v => v.nieuw).length;
      melding(`${verslag.length} regel${verslag.length === 1 ? '' : 's'} in voorraad geboekt (${nieuw} nieuw artikel${nieuw === 1 ? '' : 's'}${verslag.length - nieuw ? `, ${verslag.length - nieuw} bij een bestaand artikel` : ''}). Zet de aantallen recht in de Voorraadtelling.`);
      setGekozen(new Set());
      await herlaad();
    } catch (e) { melding(e.message, 'fout'); } finally { setBezig(false); }
  };

  return (
    <>
      <ControlePaneel kruimels={[{ label: 'Startoverzicht' }]} rechts={<Link naar="/voorraad/voorraadlijst" className={`btn${s.klaar ? ' primary' : ''}`}>Naar de voorraadlijst 31/12</Link>} />
      <div className="page">
        <div className="kpis">
          <div className="kpi"><div className="l">Voorraad voor de boekhouding</div><div className="w">{euro(s.totaal_lijst)}</div><div className="s">op {datum(s.datum)}, aankoopprijs incl. btw (open rollen {s.open_pct}%)</div></div>
          {s.totaal_inventaris > 0 && <div className="kpi"><div className="l">Inventaris (enkel voor jou)</div><div className="w">{euro(s.totaal_inventaris)}</div><div className="s">gereedschap, bureau, inrichting: niet op de voorraadlijst</div></div>}
          <div className="kpi"><div className="l">Artikelen in voorraad</div><div className="w">{s.regels.length}</div><div className="s">{s.posten.length} post{s.posten.length === 1 ? '' : 'en'}</div></div>
          <div className="kpi"><div className="l">Nog na te kijken</div><div className="w">{s.klaar ? '✓' : s.nog_te_doen}</div><div className="s">{s.klaar ? 'klaar om 31/12 vast te leggen' : 'geen prijs, verdachte prijs of zonder post'}</div></div>
        </div>

        <div className="panel" style={{ marginTop: 12 }}><h3>Per post</h3>
          <FilterTabel rijen={s.posten} kolommen={KF_POSTEN} opslag="voorraad-start-posten" sleutel={p => p.naam}
            rijProps={p => ({ className: `clk${toonPost === p.naam ? ' gekozen' : ''}`, tabIndex: 0, onClick: () => setToonPost(x => (x === p.naam ? null : p.naam)), onKeyDown: e => { if (e.key === 'Enter') setToonPost(x => (x === p.naam ? null : p.naam)); } })}
            voet={rijen => <tr><td colSpan={2}><b>Totaal{rijen.length < s.posten.length ? ' (zichtbaar)' : ''}</b></td><td className="r num">{rijen.reduce((t, p) => t + p.artikelen, 0)}</td><td className="r num"><b>{euro(rijen.length < s.posten.length ? Math.round(rijen.reduce((t, p) => t + p.waarde, 0) * 100) / 100 : s.totaal)}</b></td><td /></tr>} />
          <div style={{ display: 'flex', gap: 8, margin: '8px 16px 0' }}>
            <button type="button" className={`btn klein${toonPost === '*' ? ' primary' : ''}`} onClick={() => setToonPost(x => (x === '*' ? null : '*'))}>Alle artikels tonen</button>
          </div>
          {toonPost && (
            <div style={{ marginTop: 8 }}>
              <FilterTabel key={toonPost} rijen={toonPost === '*' ? s.regels : s.regels.filter(r => r.post === toonPost)} kolommen={kfRegels(art)} opslag="voorraad-start-regels" sleutel={r => r.artikel_id} />
            </div>
          )}
          <p className="note" style={{ margin: '8px 16px' }}>Klik op een post om de artikels te zien, of op "Alle artikels tonen" om in alles te sorteren en filteren. Een artikel zit in de post van de aankoopcategorie waarin het gekocht werd, anders in zijn eigen categorie. Posten die als kost tellen (gereedschap, bureau, inrichting) zijn inventaris: je houdt ze bij, maar ze staan niet op de voorraadlijst van je boekhoudster.</p>
        </div>

        <h2 style={{ fontSize: 16, margin: '20px 0 0' }}>Controlelijst</h2>
        <Blok titel="Geen prijs" n={c.geen_prijs.length} uitleg="Zonder prijs telt het artikel als € 0 op de voorraadlijst. Vul de aankoopprijs per stuk/rol in (incl. btw).">
          <div className="tabelvak"><table className="mini"><tbody>{c.geen_prijs.map(x => (
            <tr key={x.artikel_id}><td><Link naar={art(x.artikel_id)}>{x.omschrijving}</Link><div className="sub">{x.post} · {aantal(x.aantal)} {x.eenheid || 'stuks'} zonder prijs</div></td>
              <td className="r"><PrijsInvullen artikelId={x.artikel_id} label={`Prijs ${x.omschrijving}`} onKlaar={herlaad} /></td></tr>
          ))}</tbody></table></div>
        </Blok>
        <Blok titel="Verdachte prijs (filament)" n={c.verdachte_prijs.length} uitleg="De prijs per kg ligt onder € 8 of boven € 60. Een verkeerd rolgewicht of een prijs excl. btw? Pas het artikel aan, of bevestig dat de prijs klopt.">
          <div className="tabelvak"><table className="mini"><tbody>{c.verdachte_prijs.map(x => (
            <tr key={x.artikel_id}><td><Link naar={art(x.artikel_id)}>{x.omschrijving}</Link><div className="sub">{x.per_kg.map(p => `€ ${String(p).replace('.', ',')}/kg`).join(', ')} {x.te_laag ? '(laag)' : '(hoog)'}</div></td>
              <td className="r"><Link naar={art(x.artikel_id)} className="btn klein">Aanpassen</Link> <button type="button" className="btn klein" onClick={() => prijsOk(x)}>Prijs klopt</button></td></tr>
          ))}</tbody></table></div>
        </Blok>
        <Blok titel="Zonder post" n={c.zonder_post.length} uitleg="Dit artikel werd nooit op een factuur in een categorie gekocht en heeft zelf geen categorie. Geef het een categorie in het artikel (bv. Onderdelen, Verpakking).">
          <div className="tabelvak"><table className="mini"><tbody>{c.zonder_post.map(x => (
            <tr key={x.artikel_id}><td><Link naar={art(x.artikel_id)}>{x.omschrijving}</Link></td><td className="r"><Link naar={art(x.artikel_id)} className="btn klein">Categorie kiezen</Link></td></tr>
          ))}</tbody></table></div>
        </Blok>
        <Blok titel="Gekocht als kost in een voorraadpost" n={c.gekocht_niet_in_voorraad.length} kleur="b-info" open={false}
          uitleg="Op een factuur als kost geboekt, maar in een post die als voorraad telt (bv. sleutelringen, verpakking). Heb je er nog van liggen? Maak er een artikel van en tel het in de voorraadtelling. Is het een gewone kost? Geef de regel een kost-categorie in Inkoop → Indelen.">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
            <button type="button" className="btn klein" onClick={() => setGekozen(alles ? new Set() : new Set(kost.map(x => x.id)))}>{alles ? 'Niets kiezen' : 'Alles kiezen'}</button>
            <button type="button" className="btn klein primary" disabled={!keuze.length || bezig} onClick={artikelenMaken}>
              {bezig ? 'Bezig…' : `Artikel maken${keuze.length ? ` (${keuze.length})` : ''}`}
            </button>
            <span className="sub">Maakt van elke gekozen regel een artikel (of koppelt ze aan een artikel met dezelfde naam) en boekt het gekochte aantal in op de factuurdatum, aan de factuurprijs.</span>
          </div>
          <FilterTabel rijen={kost} kolommen={kfKost(gekozen, wissel)} opslag="voorraad-start-kost" sleutel={x => x.id} />
        </Blok>
        <Blok titel="Prijs niet uit een factuur (ter info)" n={c.niet_uit_factuur.length} kleur="b-neutral" open={false}
          uitleg="De prijs komt uit de telling of werd zelf ingevuld, niet van een aankoopfactuur. Klopt ze, dan hoef je niets te doen.">
          <div className="tabelvak"><table className="mini"><tbody>{c.niet_uit_factuur.map(x => (
            <tr key={x.artikel_id}><td><Link naar={art(x.artikel_id)}>{x.omschrijving}</Link><div className="sub">{x.post}</div></td><td className="r num">{euro(x.prijs)}</td></tr>
          ))}</tbody></table></div>
        </Blok>
        <p className="note">Werkwijze: 1) tel alles in de Voorraadtelling (filament én artikels), 2) werk deze controlelijst af, 3) leg de voorraadlijst van 31/12 vast voor je boekhoudster — dat is meteen de beginvoorraad van het nieuwe jaar.</p>
      </div>
    </>
  );
}
