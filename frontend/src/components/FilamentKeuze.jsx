import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

// 02-12: filament kiezen MET de kleur (bolletje links van de naam). Een
// gewone <select> kan geen kleuren tonen, dus een eigen keuzelijst: knop →
// lijst met zoekveld, groepen "Filament" en "Enkel prijsgroep", pijltjes +
// Enter, Esc of ernaast klikken sluit. Waarde zoals vroeger: "a:<id>"
// (filament) of "p:<id>" (prijsgroep), "" = niets gekozen.
const naamGroep = g => `${g.merk} ${g.materiaal}`;

export function Kleurbol({ hex, groep = false }) {
  return <span className={`kleurbol${groep ? ' groep' : ''}`} style={hex ? { background: hex } : undefined} aria-hidden="true" />;
}

export default function FilamentKeuze({ value, onChange, filamenten = [], prijsgroepen = [], leeg = 'Filament kiezen…', ariaLabel, id, disabled = false,
  className = '', filamentLabel = 'Filament (merk · type · kleur)', groepLabel = 'Enkel prijsgroep (merk · type)', groepenEerst = false }) {
  const [open, setOpen] = useState(false);
  const [zoek, setZoek] = useState('');
  const [actief, setActief] = useState(0);
  const [plek, setPlek] = useState(null);
  const knop = useRef(null), lijstRef = useRef(null), zoekRef = useRef(null);

  const fil = (filamenten || []).map(f => ({ waarde: `a:${f.id}`, naam: f.weergave, hex: f.kleur_hex || null, groep: false }));
  const grp = (prijsgroepen || []).map(g => ({ waarde: `p:${g.id}`, naam: naamGroep(g), hex: null, groep: true }));
  const alle = groepenEerst ? [...grp, ...fil] : [...fil, ...grp];
  const gekozen = alle.find(x => x.waarde === value) || null;
  const zichtbaar = useMemo(() => {
    const w = zoek.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return w.length ? alle.filter(x => w.every(d => x.naam.toLowerCase().includes(d))) : alle;
  }, [zoek, filamenten, prijsgroepen]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = [{ waarde: '', naam: leeg, leeg: true }, ...zichtbaar];

  // plaats: onder de knop (of erboven als er onderaan te weinig plaats is), vast op het scherm;
  // bij scrollen of een ander venstermaat schuift de lijst mee
  const plaats = () => {
    if (!knop.current) return;
    const r = knop.current.getBoundingClientRect();
    const hoogte = 340, onder = window.innerHeight - r.bottom;
    setPlek({ left: r.left, width: Math.max(r.width, 280), ...(onder < hoogte && r.top > onder ? { bottom: window.innerHeight - r.top + 2 } : { top: r.bottom + 2 }), maxH: Math.min(hoogte, Math.max(onder, r.top) - 12) });
  };
  useLayoutEffect(() => { if (open) plaats(); }, [open]);  
  useEffect(() => {
    if (!open) return undefined;
    const weg = e => { if (!knop.current?.contains(e.target) && !lijstRef.current?.contains(e.target)) setOpen(false); };
    const mee = e => { if (!lijstRef.current?.contains(e.target)) plaats(); };
    document.addEventListener('mousedown', weg);
    window.addEventListener('scroll', mee, true);
    window.addEventListener('resize', mee);
    return () => { document.removeEventListener('mousedown', weg); window.removeEventListener('scroll', mee, true); window.removeEventListener('resize', mee); };
  }, [open]);  
  useEffect(() => { if (open) { setZoek(''); setActief(Math.max(0, items.findIndex(x => x.waarde === value))); setTimeout(() => zoekRef.current?.focus({ preventScroll: true }), 0); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // actieve optie zichtbaar houden, enkel binnen de lijst (de pagina zelf niet scrollen)
  useEffect(() => {
    const doos = lijstRef.current?.querySelector('.filkeuze-opties'), el = doos?.querySelector('[data-actief="1"]');
    if (!doos || !el) return;
    if (el.offsetTop < doos.scrollTop) doos.scrollTop = el.offsetTop - 24;
    else if (el.offsetTop + el.offsetHeight > doos.scrollTop + doos.clientHeight) doos.scrollTop = el.offsetTop + el.offsetHeight - doos.clientHeight;
  }, [actief, open, plek]);

  function kies(w) { onChange(w); setOpen(false); knop.current?.focus(); }
  function toets(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActief(a => Math.min(items.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActief(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[actief]) kies(items[actief].waarde); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); knop.current?.focus(); }
  }

  let vorige = null;
  return (
    <>
      <button ref={knop} type="button" id={id} className={`inp filkeuze ${className}`} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} disabled={disabled}
        onClick={() => setOpen(o => !o)} onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); } }}>
        {gekozen ? <Kleurbol hex={gekozen.hex} groep={gekozen.groep} /> : null}
        <span className={`filkeuze-naam${gekozen ? '' : ' leeg'}`}>{gekozen ? gekozen.naam : (value ? 'Onbekend filament' : leeg)}</span>
        <span className="filkeuze-pijl" aria-hidden="true">▾</span>
      </button>
      {open && plek && (
        <div ref={lijstRef} className="filkeuze-lijst" style={{ position: 'fixed', left: plek.left, width: plek.width, top: plek.top, bottom: plek.bottom, maxHeight: plek.maxH }}>
          <input ref={zoekRef} className="inp filkeuze-zoek" placeholder="Zoeken (merk, type, kleur)…" aria-label="Filament zoeken" value={zoek}
            onChange={e => { setZoek(e.target.value); setActief(e.target.value.trim() ? 1 : 0); }} onKeyDown={toets} />
          <div role="listbox" aria-label={ariaLabel || 'Filament'} className="filkeuze-opties" style={{ position: 'relative' }}>
            {items.map((x, i) => {
              const kop = !x.leeg && x.groep !== vorige ? (x.groep ? groepLabel : filamentLabel) : null;
              if (!x.leeg) vorige = x.groep;
              return (
                <div key={x.waarde || 'leeg'}>
                  {kop && <div className="filkeuze-kop">{kop}</div>}
                  <div role="option" aria-selected={x.waarde === value} data-actief={i === actief ? '1' : undefined}
                    className={`filkeuze-optie${i === actief ? ' actief' : ''}${x.waarde === value ? ' gekozen' : ''}${x.leeg ? ' leeg' : ''}`}
                    onMouseEnter={() => setActief(i)} onMouseDown={e => e.preventDefault()} onClick={() => kies(x.waarde)}>
                    {!x.leeg && <Kleurbol hex={x.hex} groep={x.groep} />}<span>{x.naam}</span>
                  </div>
                </div>
              );
            })}
            {zichtbaar.length === 0 && <div className="filkeuze-kop">Niets gevonden.</div>}
          </div>
        </div>
      )}
    </>
  );
}
