import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

// 31-12: sorteren en filteren per kolom, zoals in Excel. Klik op een kolomkop:
// sorteren (oplopend / aflopend), waarden aanvinken, zoeken in de kolom en voor
// getallen een "van – tot". Filters van verschillende kolommen tellen samen.
//
//   const kf = useKolomFilter(rijen, [
//     { id: 'naam', kop: 'Artikel', waarde: r => r.weergave },
//     { id: 'voorraad', kop: 'Voorraad', waarde: r => r.voorraad, getal: true },
//   ], 'voorraad-telling');
//   kf.rijen          → gefilterd en gesorteerd
//   kf.kop('naam')    → de kolomkop (knop met het menu)
//   kf.gesorteerd     → true als de gebruiker zelf sorteerde (groeperen dan best uit)
//
// waarde(r) geeft een getal, tekst of null; label(v) (optioneel) hoe een waarde
// in de lijst staat. De keuze blijft bewaard zolang het tabblad open is.

const LEEG = '(leeg)';
const sleutelVan = v => (v === null || v === undefined || v === '' ? LEEG : String(v));
const vergelijk = (a, b, getal) => {
  const la = a === null || a === undefined || a === '', lb = b === null || b === undefined || b === '';
  if (la || lb) return la === lb ? 0 : la ? 1 : -1;   // lege altijd onderaan
  if (getal) return Number(a) - Number(b);
  return String(a).localeCompare(String(b), 'nl', { sensitivity: 'base', numeric: true });
};
const leesGetal = t => { const s = String(t ?? '').trim().replace(',', '.'); if (s === '') return null; const n = Number(s); return Number.isNaN(n) ? null : n; };

function laad(opslag) {
  if (!opslag) return null;
  try { return JSON.parse(sessionStorage.getItem(`kf:${opslag}`) || 'null'); } catch { return null; }
}

export function useKolomFilter(rijen, kolommen, opslag = null) {
  const begin = useMemo(() => laad(opslag), [opslag]);
  const [sort, setSort] = useState(begin?.sort || null);            // { id, op: true|false }
  const [filters, setFilters] = useState(begin?.filters || {});     // id → { uit: [sleutels], zoek, van, tot }
  useEffect(() => {
    if (!opslag) return;
    try { sessionStorage.setItem(`kf:${opslag}`, JSON.stringify({ sort, filters })); } catch { /* niets */ }
  }, [opslag, sort, filters]);

  const kol = useMemo(() => Object.fromEntries(kolommen.map(k => [k.id, k])), [kolommen]);
  const actiefFilter = f => !!f && ((f.uit?.length > 0) || !!String(f.zoek || '').trim() || leesGetal(f.van) !== null || leesGetal(f.tot) !== null);

  const past = (r, id, f) => {
    const k = kol[id];
    if (!k || !actiefFilter(f)) return true;
    const v = k.waarde(r);
    if (f.uit?.length && f.uit.includes(sleutelVan(v))) return false;
    const z = String(f.zoek || '').trim().toLowerCase();
    if (z && !String(k.label ? k.label(v) : (v ?? '')).toLowerCase().includes(z)) return false;
    const van = leesGetal(f.van), tot = leesGetal(f.tot);
    if ((van !== null || tot !== null) && (v === null || v === undefined || v === '')) return false;
    if (van !== null && Number(v) < van) return false;
    if (tot !== null && Number(v) > tot) return false;
    return true;
  };
  const filterBehalve = (lijst, behalve) => lijst.filter(r => Object.entries(filters).every(([id, f]) => id === behalve || past(r, id, f)));

  const uit = useMemo(() => {
    const l = filterBehalve(rijen || [], null);
    const k = sort && kol[sort.id];
    if (!k) return l;
    return l.map((r, i) => [r, i]).sort((x, y) => {
      const c = vergelijk(k.waarde(x[0]), k.waarde(y[0]), k.getal);
      const lx = sleutelVan(k.waarde(x[0])) === LEEG, ly = sleutelVan(k.waarde(y[0])) === LEEG;
      return (lx || ly ? c : sort.op ? c : -c) || x[1] - y[1];
    }).map(x => x[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rijen, filters, sort, kol]);

  const zetFilter = (id, f) => setFilters(o => { const n = { ...o }; if (actiefFilter(f)) n[id] = f; else delete n[id]; return n; });
  const aantalActief = Object.values(filters).filter(actiefFilter).length;
  const wisAlles = () => { setFilters({}); setSort(null); };

  const kop = id => {
    const k = kol[id];
    if (!k) return null;
    return <KolomKop k={k} sort={sort?.id === id ? sort.op : null} filter={filters[id]} actief={actiefFilter(filters[id])}
      onSort={op => setSort(op === null ? null : { id, op })} onFilter={f => zetFilter(id, f)}
      bron={() => filterBehalve(rijen || [], id)} />;
  };

  return { rijen: uit, kop, gesorteerd: !!(sort && kol[sort.id]), aantalActief, actief: aantalActief > 0 || !!sort, wisAlles };
}

function KolomKop({ k, sort, filter, actief, onSort, onFilter, bron }) {
  const [open, setOpen] = useState(false);
  const knop = useRef(null);
  return (
    <span className="kf-kop">
      <button type="button" ref={knop} className={`kf-knop${actief ? ' aan' : ''}${sort !== null ? ' gesorteerd' : ''}`}
        aria-haspopup="dialog" aria-expanded={open} title="Sorteren en filteren"
        onClick={e => { e.stopPropagation(); setOpen(o => !o); }}>
        <span>{k.kop}</span>
        <span className="kf-ico" aria-hidden="true">{sort === true ? '▲' : sort === false ? '▼' : ''}{actief ? '⧩' : '▾'}</span>
        {actief && <span className="sr-only"> (gefilterd)</span>}
      </button>
      {open && <KolomMenu k={k} anker={knop} sort={sort} filter={filter || {}} onSort={onSort} onFilter={onFilter} bron={bron} onSluit={() => setOpen(false)} />}
    </span>
  );
}

function KolomMenu({ k, anker, sort, filter, onSort, onFilter, bron, onSluit }) {
  const doos = useRef(null);
  const [pos, setPos] = useState(null);
  const [zoekLijst, setZoekLijst] = useState('');
  useLayoutEffect(() => {
    const zet = () => {
      const r = anker.current?.getBoundingClientRect();
      if (!r) return;
      const b = Math.min(300, window.innerWidth - 16);
      setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 120), left: Math.max(8, Math.min(r.left, window.innerWidth - b - 8)), width: b });
    };
    zet();
    window.addEventListener('resize', zet);
    window.addEventListener('scroll', zet, true);
    return () => { window.removeEventListener('resize', zet); window.removeEventListener('scroll', zet, true); };
  }, [anker]);
  useEffect(() => {
    const klik = e => { if (!doos.current?.contains(e.target) && !anker.current?.contains(e.target)) onSluit(); };
    const toets = e => { if (e.key === 'Escape') { onSluit(); anker.current?.focus(); } };
    document.addEventListener('mousedown', klik);
    document.addEventListener('keydown', toets);
    return () => { document.removeEventListener('mousedown', klik); document.removeEventListener('keydown', toets); };
  }, [anker, onSluit]);
  useEffect(() => { doos.current?.querySelector('input, button')?.focus(); }, [pos === null]);   // eslint-disable-line react-hooks/exhaustive-deps

  // alle waarden van de kolom (binnen de filters van de ANDERE kolommen), met aantal
  const waarden = useMemo(() => {
    const m = new Map();
    for (const r of bron()) {
      const v = k.waarde(r); const s = sleutelVan(v);
      const x = m.get(s) || { s, v, n: 0 }; x.n += 1; m.set(s, x);
    }
    return [...m.values()].sort((a, b) => vergelijk(a.v, b.v, k.getal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const label = w => (w.s === LEEG ? LEEG : k.label ? k.label(w.v) : String(w.v));
  const zichtbaar = waarden.filter(w => !zoekLijst.trim() || label(w).toLowerCase().includes(zoekLijst.trim().toLowerCase()));
  const uit = new Set(filter.uit || []);
  const zet = d => onFilter({ ...filter, ...d });
  const wissel = s => { const n = new Set(uit); if (n.has(s)) n.delete(s); else n.add(s); zet({ uit: [...n] }); };
  const alleAan = zichtbaar.every(w => !uit.has(w.s));
  const alles = () => { const n = new Set(uit); zichtbaar.forEach(w => (alleAan ? n.add(w.s) : n.delete(w.s))); zet({ uit: [...n] }); };
  const enkel = () => zet({ uit: waarden.filter(w => !zichtbaar.includes(w)).map(w => w.s) });
  const MAX = 400;

  return (
    <div ref={doos} className="kf-menu" role="dialog" aria-label={`Sorteren en filteren: ${k.kop}`} onClick={e => e.stopPropagation()}
      style={pos ? { top: pos.top, left: pos.left, width: pos.width } : { visibility: 'hidden' }}>
      <div className="kf-sort">
        <button type="button" className={sort === true ? 'aan' : ''} onClick={() => onSort(sort === true ? null : true)}>{k.getal ? '▲ Klein → groot' : '▲ A → Z'}</button>
        <button type="button" className={sort === false ? 'aan' : ''} onClick={() => onSort(sort === false ? null : false)}>{k.getal ? '▼ Groot → klein' : '▼ Z → A'}</button>
      </div>
      {k.getal && (
        <div className="kf-bereik">
          <label>Van<input className="inp num" inputMode="decimal" value={filter.van ?? ''} onChange={e => zet({ van: e.target.value })} /></label>
          <label>Tot<input className="inp num" inputMode="decimal" value={filter.tot ?? ''} onChange={e => zet({ tot: e.target.value })} /></label>
        </div>
      )}
      <input className="inp kf-zoek" placeholder="Zoeken in de lijst…" aria-label={`Zoeken in ${k.kop}`} value={zoekLijst} onChange={e => setZoekLijst(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && zoekLijst.trim()) { e.preventDefault(); enkel(); } }} />
      <div className="kf-lijst">
        <label className="kf-alles"><input type="checkbox" checked={alleAan} onChange={alles} /> {zoekLijst.trim() ? '(Alle gevonden)' : '(Alles selecteren)'}</label>
        {zichtbaar.slice(0, MAX).map(w => (
          <label key={w.s}><input type="checkbox" checked={!uit.has(w.s)} onChange={() => wissel(w.s)} /> <span className="kf-w">{label(w)}</span> <span className="sub">{w.n}</span></label>
        ))}
        {zichtbaar.length > MAX && <span className="sub">… nog {zichtbaar.length - MAX}; zoek om te verfijnen</span>}
        {!zichtbaar.length && <span className="sub">Niets gevonden.</span>}
      </div>
      <div className="kf-voet">
        {zoekLijst.trim() && <button type="button" className="btn" onClick={enkel} title="Enkel de gevonden waarden tonen (Enter)">Enkel gevonden</button>}
        <button type="button" className="btn" disabled={!(filter.uit?.length || filter.van || filter.tot) && sort === null} onClick={() => { onFilter({}); onSort(null); }}>Wissen</button>
        <button type="button" className="btn primary" onClick={onSluit}>Sluiten</button>
      </div>
    </div>
  );
}

// Balk "Kolomfilters actief · alles wissen" (optioneel boven een lijst)
export function KolomFilterBalk({ kf }) {
  if (!kf.actief) return null;
  return (
    <div className="kf-balk">
      <span>{kf.aantalActief ? `${kf.aantalActief} kolomfilter${kf.aantalActief === 1 ? '' : 's'} actief` : 'Eigen sortering'}</span>
      <button type="button" className="linkish" onClick={kf.wisAlles}>Alles wissen</button>
    </div>
  );
}

// Eenvoudige tabel met kolomfilters: kolommen = [{ id, kop, waarde, getal?, label?, cel?(r), klasse? }]
// voet(rijen) (optioneel): <tr>… onderaan, krijgt de zichtbare rijen.
export function FilterTabel({ rijen, kolommen, opslag, sleutel, rijProps, voet, klasse = 'mini' }) {
  const kf = useKolomFilter(rijen, kolommen, opslag);
  return (
    <>
      <KolomFilterBalk kf={kf} />
      <div className="tabelvak"><table className={klasse}>
        <thead><tr>{kolommen.map(k => <th key={k.id} className={k.klasse || ''}>{k.kop === null ? null : kf.kop(k.id)}</th>)}</tr></thead>
        <tbody>
          {kf.rijen.map(r => (
            <tr key={sleutel(r)} {...(rijProps ? rijProps(r) : {})}>
              {kolommen.map(k => <td key={k.id} className={k.klasse || ''}>{k.cel ? k.cel(r) : (k.label ? k.label(k.waarde(r)) : k.waarde(r))}</td>)}
            </tr>
          ))}
          {!kf.rijen.length && <tr><td colSpan={kolommen.length} className="sub">Niets gevonden met deze filters.</td></tr>}
        </tbody>
        {voet && <tfoot>{voet(kf.rijen, kf)}</tfoot>}
      </table></div>
    </>
  );
}
