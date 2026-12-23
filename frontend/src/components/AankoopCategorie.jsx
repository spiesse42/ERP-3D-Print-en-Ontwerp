// 24-12: categorie van een aankoopregel kiezen (filament, verpakking,
// software, …), of meteen een nieuwe categorie maken. Een voorstel voor een
// nieuwe categorie (bv. van Gemini bij het inlezen) staat bovenaan.
import { useState } from 'react';

export const TELT_ALS = [['voorraad', 'Voorraad'], ['kost', 'Kost'], ['investering', 'Investering'], ['prive', 'Privé']];
export const teltLabel = t => (TELT_ALS.find(([k]) => k === t) || [null, t])[1];

// waarde: categorie-id of null; nieuw: { naam, telt_als } als er een nieuwe gekozen is
export default function AankoopCategorie({ categorieen, waarde, nieuw, voorstel, onKies, label = 'Categorie', disabled, klein }) {
  const [eigen, setEigen] = useState(null);   // { naam, telt_als } tijdens het typen
  const lijst = (categorieen || []).filter(c => !c.gearchiveerd || c.id === waarde);
  const keuze = nieuw ? '__nieuw' : waarde ?? '';
  const kies = v => {
    if (v === '__voorstel') onKies({ categorie_id: null, nieuw: { naam: voorstel, telt_als: 'kost' } });
    else if (v === '__eigen') setEigen({ naam: '', telt_als: 'kost' });
    else onKies({ categorie_id: v === '' ? null : Number(v), nieuw: null });
  };
  if (eigen) return (
    <span className="catkeuze-nieuw">
      <input className="inp" autoFocus aria-label="Naam nieuwe categorie" placeholder="Naam nieuwe categorie" value={eigen.naam} onChange={e => setEigen({ ...eigen, naam: e.target.value })}
        onKeyDown={e => { if (e.key === 'Enter' && eigen.naam.trim()) { e.preventDefault(); onKies({ categorie_id: null, nieuw: { ...eigen, naam: eigen.naam.trim() } }); setEigen(null); } if (e.key === 'Escape') setEigen(null); }} />
      <select className="inp" aria-label="Telt als" value={eigen.telt_als} onChange={e => setEigen({ ...eigen, telt_als: e.target.value })}>
        {TELT_ALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <button type="button" className="btn klein primary" disabled={!eigen.naam.trim()} onClick={() => { onKies({ categorie_id: null, nieuw: { ...eigen, naam: eigen.naam.trim() } }); setEigen(null); }}>OK</button>
      <button type="button" className="btn klein ghost" onClick={() => setEigen(null)}>Annuleer</button>
    </span>
  );
  return (
    <select className={`inp${klein ? ' klein' : ''}${keuze === '' ? ' leeg' : ''}`} aria-label={label} disabled={disabled} value={keuze} onChange={e => kies(e.target.value)}
      title={nieuw ? `Nieuwe categorie "${nieuw.naam}" (${teltLabel(nieuw.telt_als)}) wordt aangemaakt` : undefined}>
      <option value="">— Niet ingedeeld —</option>
      {nieuw && <option value="__nieuw">＋ {nieuw.naam} (nieuw, {teltLabel(nieuw.telt_als).toLowerCase()})</option>}
      {voorstel && !nieuw && <option value="__voorstel">＋ Nieuw: {voorstel} (voorstel)</option>}
      {TELT_ALS.map(([t, l]) => {
        const c = lijst.filter(x => x.telt_als === t);
        return c.length ? <optgroup key={t} label={l}>{c.map(x => <option key={x.id} value={x.id}>{x.naam}</option>)}</optgroup> : null;
      })}
      <option value="__eigen">＋ Nieuwe categorie…</option>
    </select>
  );
}
