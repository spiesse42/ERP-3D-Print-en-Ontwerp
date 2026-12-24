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
  if (fout) return <Fout tekst={fout} />;
  if (!s) return laden ? <Laden /> : null;
  const c = s.controles;
  const prijsOk = async v => { try { await api.post('/filament/catalogus/prijs-ok', { partijen: v.partijen }); melding('Prijs bevestigd.'); await herlaad(); } catch (e) { melding(e.message, 'fout'); } };
  const art = id => `/voorraad/artikelen/${id}`;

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
          <div className="tabelvak"><table className="mini">
            <thead><tr><th>Post</th><th className="r">Artikelen</th><th className="r">Waarde</th><th className="r">Zonder prijs</th></tr></thead>
            <tbody>{s.posten.map(p => (
              <tr key={p.naam} className={`clk${toonPost === p.naam ? ' gekozen' : ''}`} tabIndex={0} onClick={() => setToonPost(x => (x === p.naam ? null : p.naam))} onKeyDown={e => { if (e.key === 'Enter') setToonPost(x => (x === p.naam ? null : p.naam)); }}>
                <td><b>{p.naam}</b>{p.inventaris && <span className="badge b-neutral" style={{ marginLeft: 6 }} title="Gekocht als kost: telt niet mee op de voorraadlijst van de boekhouder">inventaris</span>}</td><td className="r num">{p.artikelen}</td><td className="r num">{euro(p.waarde)}</td>
                <td className="r num">{p.zonder_prijs ? <span className="badge b-warn">{p.zonder_prijs}</span> : ''}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td><b>Totaal</b></td><td className="r num">{s.regels.length}</td><td className="r num"><b>{euro(s.totaal)}</b></td><td /></tr></tfoot>
          </table></div>
          {toonPost && (
            <div className="tabelvak" style={{ marginTop: 8 }}><table className="mini">
              <thead><tr><th>{toonPost}</th><th className="r">Aantal</th><th className="r">Prijs</th><th className="r">Waarde</th></tr></thead>
              <tbody>{s.regels.filter(r => r.post === toonPost).map(r => (
                <tr key={r.artikel_id}><td><Link naar={art(r.artikel_id)}>{r.omschrijving}</Link>{r.open > 0 && <span className="sub"> · {r.open} open</span>}</td>
                  <td className="r num">{aantal(r.aantal)}</td><td className="r num">{r.prijs == null ? <span className="badge b-warn">geen</span> : euro(r.prijs)}</td><td className="r num">{euro(r.waarde)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          <p className="note" style={{ margin: '8px 16px' }}>Klik op een post om de artikels te zien. Een artikel zit in de post van de aankoopcategorie waarin het gekocht werd, anders in zijn eigen categorie. Posten die als kost tellen (gereedschap, bureau, inrichting) zijn inventaris: je houdt ze bij, maar ze staan niet op de voorraadlijst van je boekhoudster.</p>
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
          <div className="tabelvak"><table className="mini">
            <thead><tr><th>Datum</th><th>Leverancier</th><th>Omschrijving</th><th className="r">Aantal</th><th className="r">Bedrag</th><th>Post</th></tr></thead>
            <tbody>{c.gekocht_niet_in_voorraad.map(x => (
              <tr key={x.id}><td className="num">{datum(x.datum)}</td><td>{x.leverancier || '—'}<div className="sub"><Link naar={`/inkoop/aankopen/${x.aankoop_id}`}>{x.nummer}</Link></div></td>
                <td style={{ overflowWrap: 'anywhere' }}>{x.omschrijving}</td><td className="r num">{aantal(x.aantal)}</td><td className="r num">{euro(x.bedrag)}</td><td>{x.post}</td></tr>
            ))}</tbody>
          </table></div>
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
