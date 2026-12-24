// 24-12: tekst uit een PDF (tekstlaag), zonder Gemini. Leeg bij een scan.
// En: de PDF-previews die Accountable zelf maakt (vaste opmaak) meteen
// uitlezen in hetzelfde formaat als het antwoord van Gemini.
import { extractText, getDocumentProxy } from 'unpdf';

export async function pdfTekst(buffer) {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text || '');
  } catch { return ''; }
}

const getal = t => { const s = String(t).replace(/[€\s]/g, ''); const n = Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const r2 = n => Math.round(n * 100) / 100;
const datumVan = t => { const m = String(t || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

// "Deze PDF-preview werd door Accountable gegenereerd": tabel
// Omschrijving | Aantal | Prijs (excl.) | BTW % | Bedrag (excl.)
export function leesAccountablePreview(tekst) {
  const t = String(tekst || '');
  if (!/door Accountable gegenereerd/i.test(t) || !/Omschrijving\s+Aantal\s+Prijs\s+BTW\s*%\s+Bedrag/i.test(t)) return null;
  const lijnen = t.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const van = lijnen.indexOf('Van');
  const leverancier = van >= 0 ? lijnen[van + 1] : null;
  const btw = (t.match(/VAT:\s*(BE\s?[0-9. ]{9,14}|[A-Z]{2}[0-9A-Z]{6,14})/i) || [])[1] || null;
  const start = lijnen.findIndex(x => /^Omschrijving\s+Aantal\s+Prijs/i.test(x));
  const regels = [];
  let blok = [];
  for (let i = start + 1; i < lijnen.length; i++) {
    const l = lijnen[i];
    if (/^Totaalbedrag|^Totaal BTW/i.test(l)) break;
    const m = l.match(/^(-?[\d.,]+)\s+€\s?(-?[\d.,]+)\s+(\d+)%\s+€\s?(-?[\d.,]+)$/);
    if (!m) {
      // korting op het artikel ("↳ Discount (Value)" + "-€0.68"): zit al in het bedrag van de regel erboven; enkel onthouden
      const km = l.match(/^-€\s?([\d.,]+)$/);
      if (km && regels.length) { const v = regels.at(-1); v.korting_regel = r2((v.korting_regel || 0) - getal(km[1]) * (1 + (v.btw_pct || 0) / 100)); continue; }
      if (!/^↳|^-?€\s?-?[\d.,]+$/.test(l)) blok.push(l);
      continue;
    }
    const aantal = getal(m[1]) || 1, pct = Number(m[3]), bedrag = getal(m[4]);
    const incl = bedrag == null ? null : r2(bedrag * (1 + pct / 100));
    regels.push({ soort: 'kost', omschrijving: (blok[0] || 'Regel').slice(0, 120), aantal, prijs_per_eenheid: incl == null ? null : Math.round(incl / aantal * 1e4) / 1e4, regeltotaal: incl, btw_pct: pct });
    blok = [];
  }
  if (!regels.length) return null;
  const totaal = getal((t.match(/Totaalbedrag incl\. BTW\s*€\s?(-?[\d.,]+)/i) || [])[1]);
  return {
    documentsoort: 'factuur', leverancier: { naam: leverancier, btw_nummer: btw ? btw.replace(/\s/g, '') : null },
    factuurnummer: (t.match(/Factuurnummer:\s*(\S+)/i) || [])[1] || null,
    datum: datumVan((t.match(/Factuurdatum:\s*(\S+)/i) || [])[1]),
    totaal_incl_btw: totaal, regels, _model: 'accountable-preview',
  };
}
