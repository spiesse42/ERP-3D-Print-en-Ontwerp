// HTML-sjabloon voor offerte en werkbon (A4). Zelfde opmaak als het oude
// pakket (kleuren, logo, totaalblok), nu met alles ge-escaped en bedragen in
// Belgische notatie. Aankoopfactuurnummers komen hier NOOIT op (vaste
// afspraak): het sjabloon krijgt enkel dossier-, klant- en bedrijfsgegevens.
import { LOGO_DATA_URI } from './logo.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = n => (n == null ? '—' : `€ ${Number(n).toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const getal = n => Number(n).toLocaleString('nl-BE', { maximumFractionDigits: 3 });
const dmj = d => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
const nl = t => esc(t).replace(/\n/g, '<br>');

function klantNaam(k) {
  if (!k) return '';
  if (k.type === 'zakelijk' && k.bedrijfsnaam) return k.bedrijfsnaam;
  return [k.voornaam, k.naam].filter(Boolean).join(' ');
}

// soort: 'OFFERTE' | 'WERKBON' | 'PAKBON' | 'BONNETJE'; info: [[label, waarde]] rechtsboven
// btwKolom (bonnetje, 26-09): btw-tarief per regel (altijd 0 %) + de volledige
// vrijstellingsvermelding — verplichte velden voor het dagontvangstenboek.
export const VRIJSTELLING = 'Vrijstelling van belasting op basis van artikel 56bis van het Btw-Wetboek';
// factuur (29-09): { tekst: vrijstellingsvermelding, betaling: { rekeninghouder,
// iban, bic, mededeling }, qr: SVG (EPC-QR "betaal met je bank-app") } — kolom
// "Prijs (excl. btw)" + btw-tarief, rekeninggegevens en QR onder het totaal.
export const VRIJSTELLING_FACTUUR = 'Bijzondere vrijstellingsregeling kleine ondernemingen - btw niet van toepassing';
export const LANDEN = { BE: 'België', NL: 'Nederland', FR: 'Frankrijk', DE: 'Duitsland', LU: 'Luxemburg', ES: 'Spanje', IT: 'Italië', AT: 'Oostenrijk',
  PT: 'Portugal', IE: 'Ierland', DK: 'Denemarken', SE: 'Zweden', FI: 'Finland', PL: 'Polen', CZ: 'Tsjechië', GB: 'Verenigd Koninkrijk', CH: 'Zwitserland', NO: 'Noorwegen', US: 'Verenigde Staten' };
// review (27-10): { google, facebook, google_kort, facebook_kort, qr } → blok "laat een review achter" (pakbon, bonnetje)
export function documentHtml({ soort, nummer, datum, info = [], inhoud, opmerking, concept = false, toonUren = false, btwKolom = false, factuur = null, review = null, opmerkingTitel = null, fotos = [], staffel = null, staffels = null }) {
  // 21-11: prijs per aantal, één tabel per printregel
  const tabellen = (staffels || (staffel ? [staffel] : [])).filter(x => x?.rijen?.length);
  const { bedrijf = {}, klant, dossier, regels, totaal, vast } = inhoud;
  // 05-12: voorschot enkel op werkbon, factuur en bonnetje
  const voorschot = ['WERKBON', 'FACTUUR', 'BONNETJE'].includes(soort) && Number(inhoud.voorschot?.bedrag) > 0 ? inhoud.voorschot : null;
  const saldo = voorschot ? Math.round((Number(totaal) - Number(voorschot.bedrag)) * 100) / 100 : null;
  const k = klant;
  const buitenland = k?.land && k.land !== 'BE' ? (LANDEN[k.land] || k.land) : null;
  const contact = k && [k.type === 'zakelijk' && k.bedrijfsnaam && (k.voornaam || k.naam) ? `t.a.v. ${[k.voornaam, k.naam].filter(Boolean).join(' ')}` : null,
    [[k.straat, k.huisnummer].filter(Boolean).join(' '), [k.postcode, k.gemeente].filter(Boolean).join(' '), buitenland].filter(Boolean).join(', '),
    k.email, k.btw_nummer ? `Btw: ${k.btw_nummer}` : null].filter(Boolean);
  const btwCel = factuur ? '–' : '0 %';
  const metBtw = btwKolom || !!factuur;
  const rijen = regels.map(r => `
    <tr>
      <td class="n">${getal(r.aantal)}</td>
      <td>${r.afbeelding ? `<div class="met-afb"><img class="afb" src="${esc(r.afbeelding)}" alt=""><div>` : ''}${esc(r.omschrijving)}${r.notitie ? `<div class="sub">${esc(r.notitie)}</div>` : ''}${toonUren && r.uren ? `<div class="sub">printtijd ${getal(r.uren)} u</div>` : ''}${r.afbeelding ? '</div></div>' : ''}</td>
      <td class="r">${euro(r.per_stuk)}</td>
      ${metBtw ? `<td class="r">${btwCel}</td>` : ''}
      <td class="r">${euro(r.bedrag)}</td>
    </tr>`).join('');
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="UTF-8"><title>${esc(soort)} ${esc(nummer)}</title>
<style>
  @page { size: A4; margin: 0; }
  body{font-family:'Segoe UI',Arial,sans-serif;background:#fff;color:#1a1a1a;margin:0;padding:40px;font-size:13px}
  .header{display:flex;justify-content:space-between;gap:24px;border-bottom:3px solid #16345a;padding-bottom:20px;margin-bottom:24px}
  .logo img{height:64px;width:auto;display:block}
  .bedrijf{margin-top:8px;font-size:.78rem;color:#777;line-height:1.5}
  .doc{text-align:right;color:#555;font-size:.85rem;line-height:1.6}
  .doc-nr{font-size:1.15rem;font-weight:bold;color:#1a1a1a}
  .klant{background:#f5f7fa;border-radius:8px;padding:14px 18px;margin-bottom:18px}
  .klant h3{margin:0 0 6px;font-size:.68rem;text-transform:uppercase;letter-spacing:1.5px;color:#16345a}
  .object{margin-bottom:16px;font-size:.95rem}
  table{width:100%;border-collapse:collapse;margin-bottom:20px}
  th{background:#16345a;color:#fff;padding:9px 12px;text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.5px}
  td{padding:9px 12px;border-bottom:1px solid #eee;vertical-align:top}
  tr:nth-child(even) td{background:#f8f9fa}
  .n{width:60px}.r{text-align:right;width:110px;white-space:nowrap}
  th.r{text-align:right}
  .sub{color:#888;font-size:.75rem;margin-top:2px}
  .met-afb{display:flex;gap:12px;align-items:center}
  .afb{width:64px;height:64px;object-fit:contain;border:1px solid #e5e7eb;border-radius:6px;background:#fff;flex:none}
  tr{page-break-inside:avoid}
  .totaal{background:#16345a;color:#fff;border-radius:8px;padding:16px 22px;display:flex;justify-content:space-between;align-items:center}
  .totaal-label{color:#b8c4d6;font-size:.8rem;letter-spacing:1px}
  .totaal-bedrag{font-size:1.9rem;font-weight:900;color:#2b9484}
  .opmerking{margin-top:16px;padding:12px 16px;border-left:4px solid #f59e0b;background:#fffbeb;border-radius:4px;color:#664400}
  .opmerking.neutraal{border-left-color:#16345a;background:#f5f7fa;color:#333}
  .opmerking.neutraal h3{margin:0 0 6px;font-size:.68rem;text-transform:uppercase;letter-spacing:1.5px;color:#16345a}
  .slot{break-inside:avoid;page-break-inside:avoid}
  .voorschot{display:flex;justify-content:space-between;padding:8px 22px;font-size:.95rem;border-bottom:1px solid #eee}
  .voorschot.saldo{font-weight:700;font-size:1.05rem;color:#16345a;border-bottom:2px solid #16345a}
  .staffel-kop{margin-top:18px;break-after:avoid;page-break-after:avoid}
  .staffel-kop h3{margin:0;font-size:.68rem;text-transform:uppercase;letter-spacing:1.5px;color:#16345a}
  .staffel{margin-top:8px;break-inside:avoid;page-break-inside:avoid}
  .staffels.twee{display:grid;grid-template-columns:1fr 1fr;column-gap:18px}
  .staffel-naam{font-weight:600;font-size:.9rem}
  .staffel-noot{margin-top:4px}
  .staffel table{margin:4px 0 2px}
  .staffel td,.staffel th{padding:5px 10px}
  .beelden{break-before:page;page-break-before:always;padding-top:40px}
  .beelden h2{margin:0 0 16px;font-size:.8rem;text-transform:uppercase;letter-spacing:1.5px;color:#16345a;border-bottom:3px solid #16345a;padding-bottom:10px}
  .beelden-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .beelden-grid.een{grid-template-columns:1fr}
  .beeld{break-inside:avoid;page-break-inside:avoid;border:1px solid #e5e7eb;border-radius:8px;padding:8px;background:#fff;display:flex;align-items:center;justify-content:center;height:340px}
  .beelden-grid.een .beeld{height:auto;max-height:900px;padding:12px}
  .beelden-grid.een .beeld img{max-height:870px}
  .beeld img{max-width:100%;max-height:100%;object-fit:contain;display:block}
  .footer{margin-top:32px;border-top:1px solid #eee;padding-top:12px;font-size:.72rem;color:#999;text-align:center;line-height:1.6}
  .btw-regel{margin-top:12px;font-size:.85rem;color:#333}
  .betaling{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-top:16px;padding:14px 18px;border:1px solid #e5e7eb;border-radius:8px;line-height:1.6}
  .betaling h3{margin:0 0 4px;font-size:.68rem;text-transform:uppercase;letter-spacing:1.5px;color:#16345a}
  .qr{text-align:center}.qr svg{width:120px;height:120px;display:block}
  .review{display:flex;align-items:center;gap:16px;margin-top:22px;padding:12px 16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;page-break-inside:avoid}
  .review svg{width:84px;height:84px;display:block;flex:none}
  .review strong{color:#16345a}
  .concept{position:fixed;top:40%;left:0;right:0;text-align:center;font-size:110px;font-weight:900;color:rgba(200,40,40,.12);transform:rotate(-24deg)}
</style></head>
<body>
${concept ? '<div class="concept">CONCEPT</div>' : ''}
<div class="header">
  <div>
    <div class="logo"><img src="${LOGO_DATA_URI}" alt="${esc(bedrijf.naam || 'Logo')}"></div>
    <div class="bedrijf">
      ${bedrijf.naam ? `<strong>${esc(bedrijf.naam)}</strong><br>` : ''}
      ${bedrijf.adres ? `${esc(bedrijf.adres)}<br>` : ''}
      ${bedrijf.email ? `${esc(bedrijf.email)}<br>` : ''}
      ${factuur && bedrijf.telefoon ? `${esc(bedrijf.telefoon)}<br>` : ''}
      ${bedrijf.btw ? `Ondernemingsnr.: ${esc(bedrijf.btw)}` : ''}
    </div>
  </div>
  <div class="doc">
    <div class="doc-nr">${esc(soort)} ${esc(nummer)}</div>
    ${factuur ? '' : `<div>${esc(dmj(datum))}</div>`}
    ${info.filter(([, w]) => w).map(([l, w]) => `<div>${esc(l)}: ${esc(w)}</div>`).join('')}
  </div>
</div>
${k ? `<div class="klant"><h3>${factuur ? 'Aan' : 'Klant'}</h3><strong>${esc(klantNaam(k))}</strong>${contact.map(c => `<br>${esc(c)}`).join('')}</div>` : ''}
${dossier?.titel ? `<div class="object"><strong>${esc(dossier.titel)}</strong>${dossier.nummer ? ` <span class="sub">· dossier ${esc(dossier.nummer)}</span>` : ''}</div>` : ''}
<table>
  <thead><tr><th>Aantal</th><th>Omschrijving</th><th class="r">${factuur ? 'Prijs (excl. btw)' : 'Prijs/stuk'}</th>${metBtw ? `<th class="r">${factuur ? 'Btw-tarief' : 'Btw'}</th>` : ''}<th class="r">Totaal</th></tr></thead>
  <tbody>${rijen}</tbody>
</table>
<div class="totaal">
  <div class="totaal-label">${factuur && !voorschot ? 'TE BETALEN' : 'TOTAAL'}${vast > 0 ? `<div class="sub" style="color:#b8c4d6">waarvan ${euro(vast)} vaste kosten (bv. verzending)</div>` : ''}</div>
  <div class="totaal-bedrag">${euro(totaal)}</div>
</div>
${voorschot ? `<div class="voorschot"><span>Voorschot ontvangen${voorschot.datum ? ` op ${esc(dmj(voorschot.datum))}` : ''}</span><span class="num">− ${euro(voorschot.bedrag)}</span></div>
<div class="voorschot saldo"><span>${soort === 'BONNETJE' ? 'Saldo (nu betaald)' : 'Nog te betalen'}</span><span class="num">${euro(Math.max(0, saldo))}</span></div>` : ''}
${btwKolom && !factuur ? `<div class="btw-regel">Btw-tarief: 0 % · ${esc(VRIJSTELLING)}</div>` : ''}
${factuur ? `<div class="btw-regel">${esc(factuur.tekst || VRIJSTELLING_FACTUUR)}</div>
<div class="betaling">
  <div>
    <h3>Betaling</h3>
    ${factuur.betaling.rekeninghouder ? `Rekeninghouder: ${esc(factuur.betaling.rekeninghouder)}<br>` : ''}
    IBAN: <strong>${esc(factuur.betaling.iban || '—')}</strong><br>
    ${factuur.betaling.bic ? `BIC: ${esc(factuur.betaling.bic)}<br>` : ''}
    Mededeling: <strong>${esc(factuur.betaling.mededeling)}</strong>
  </div>
  ${factuur.qr ? `<div class="qr">${factuur.qr}<div class="sub">Betaal met je bank-app</div></div>` : ''}
</div>` : ''}
${tabellen.length ? `<div class="staffel-kop"><h3>Prijs per aantal (indicatief)</h3></div>
<div class="staffels${tabellen.length > 1 ? ' twee' : ''}">${tabellen.map(st => `<div class="staffel">
  <div class="staffel-naam">${esc(st.omschrijving)}${st.extra?.length ? `<span class="sub">, inclusief ${esc(st.extra.join(', '))}</span>` : ''}</div>
  <table>
    <thead><tr><th>Aantal</th><th class="r">Per stuk</th><th class="r">Totaal</th></tr></thead>
    <tbody>${st.rijen.map(x => `<tr><td>${getal(x.aantal)} stuks</td><td class="r">${euro(x.per_stuk)}</td><td class="r">${euro(x.totaal)}</td></tr>`).join('')}</tbody>
  </table>
</div>`).join('')}</div>` : ''}
<div class="slot">
${tabellen.length ? '<div class="sub staffel-noot">Prijs per aantal: indicatieve prijzen bij het vermelde aantal. Eenmalige kosten (bv. ontwerp) en verzending zijn niet inbegrepen. De definitieve prijs volgt het gekozen aantal.</div>' : ''}
${opmerking ? (opmerkingTitel ? `<div class="opmerking neutraal"><h3>${esc(opmerkingTitel)}</h3>${nl(opmerking)}</div>` : `<div class="opmerking">${nl(opmerking)}</div>`) : ''}
${review ? `<div class="review">${review.qr}<div><strong>Tevreden over je bestelling?</strong> Laat een review achter${review.google ? ' op Google' : ''}: het helpt ons enorm. Scan de code${review.google_kort ? ` of ga naar ${esc(review.google_kort)}` : review.facebook_kort ? ` of ga naar ${esc(review.facebook_kort)}` : ''}.${review.google && review.facebook_kort ? `<div class="sub">Of op Facebook: ${esc(review.facebook_kort)}</div>` : ''} <div class="sub">Bedankt!</div></div></div>` : ''}
<div class="footer">
  ${factuur ? esc(factuur.tekst || VRIJSTELLING_FACTUUR) : btwKolom ? esc(VRIJSTELLING) : 'Vrijgesteld van btw — art. 56bis Btw-wetboek'}
  ${bedrijf.iban && !factuur ? `<br>IBAN: ${esc(bedrijf.iban)}` : ''}
  ${factuur && (bedrijf.email || bedrijf.telefoon) ? `<br>${[bedrijf.email, bedrijf.telefoon].filter(Boolean).map(esc).join(' · ')}` : ''}
</div>
</div>
${fotos.length ? `<div class="beelden"><h2>Beelden</h2><div class="beelden-grid${fotos.length === 1 ? ' een' : ''}">${fotos.map(f => `<div class="beeld"><img src="${esc(f)}" alt=""></div>`).join('')}</div></div>` : ''}
</body></html>`;
}

export const dmjDatum = dmj;

// Pakbon: wat er nu geleverd wordt, ZONDER prijzen (beslist 25-09), met
// eerder geleverd en wat nog volgt.
export function pakbonHtml({ nummer, datum, inhoud, regels, opmerking, review = null }) {
  const basis = documentHtml({ soort: 'PAKBON', nummer, datum, inhoud: { ...inhoud, regels: [], totaal: null, vast: 0 }, opmerking, review });
  const rijen = regels.map(r => `
    <tr>
      <td>${esc(r.omschrijving)}</td>
      <td class="r">${getal(r.besteld)}</td>
      <td class="r"><strong>${getal(r.nu)}</strong></td>
      <td class="r">${getal(r.eerder)}</td>
      <td class="r">${getal(r.rest)}</td>
    </tr>`).join('');
  const tabel = `<table>
  <thead><tr><th>Omschrijving</th><th class="r">Besteld</th><th class="r">Nu geleverd</th><th class="r">Eerder geleverd</th><th class="r">Nog te leveren</th></tr></thead>
  <tbody>${rijen}</tbody>
</table>`;
  const handtekening = '<div class="handtekening"><div>Ontvangen op: ....................</div><div>Handtekening: ...................................</div></div>';
  // tabel met prijzen + totaalblok van het basissjabloon vervangen
  return basis
    .replace(/<table>[\s\S]*?<\/table>\s*<div class="totaal">[\s\S]*?<\/div>\s*<\/div>/, tabel)
    .replace('<div class="footer">', `${handtekening}\n<div class="footer">`)
    .replace('</style>', '  .handtekening{display:flex;justify-content:space-between;margin-top:36px;color:#555;font-size:.85rem}\n</style>');
}
