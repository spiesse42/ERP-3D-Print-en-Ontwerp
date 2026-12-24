// 24-12: wisselkoers naar EUR (referentiekoersen van de ECB via frankfurter.app,
// gratis, geen sleutel). Per datum en munt één keer opgehaald en bewaard.
// Niet bereikbaar → null (de gebruiker vult dan het bedrag in EUR in).
const BRON = 'https://api.frankfurter.app';
let fetchFn = (...a) => fetch(...a);
export function vervangKoersFetch(fn) { fetchFn = fn || ((...a) => fetch(...a)); }

export const normMunt = m => { const t = String(m || '').trim().toUpperCase().replace('US$', 'USD').replace('$', 'USD').replace('£', 'GBP').replace('€', 'EUR'); return /^[A-Z]{3}$/.test(t) ? t : null; };

export function bewaardeKoers(db, munt, datum) {
  return db.prepare('SELECT koers, koersdatum FROM wisselkoersen WHERE munt = ? AND datum = ?').get(munt, datum) || null;
}
export async function haalKoers(db, munt, datum) {
  const m = normMunt(munt);
  if (!m || m === 'EUR') return { koers: 1, koersdatum: datum };
  const d = /^\d{4}-\d{2}-\d{2}$/.test(datum || '') ? datum : new Date().toISOString().slice(0, 10);
  const b = bewaardeKoers(db, m, d);
  if (b) return b;
  try {
    const res = await fetchFn(`${BRON}/${d}?from=${m}&to=EUR`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const j = await res.json();
    const koers = Number(j?.rates?.EUR);
    if (!Number.isFinite(koers) || koers <= 0) return null;
    db.prepare('INSERT OR REPLACE INTO wisselkoersen (datum, munt, koers, koersdatum) VALUES (?,?,?,?)').run(d, m, koers, j.date || d);
    return { koers, koersdatum: j.date || d };
  } catch { return null; }
}
// Voor een gelezen factuur: munt ≠ EUR → koers ophalen en meegeven (_koers)
export async function vulKoersAan(db, g) {
  const m = normMunt(g?.munt);
  if (!g || !m || m === 'EUR' || g._koers?.koers) return g;
  const k = await haalKoers(db, m, g.datum);
  return { ...g, munt: m, _koers: k ? { munt: m, koers: k.koers, koersdatum: k.koersdatum } : { munt: m, koers: null } };
}
