import { Link } from '../schil/Schil.jsx';

// 16-12: klantnaam als link naar de klantenfiche, ook in een klikbare
// lijstrij (de klik opent dan de klant, niet de rij). De klantenfiche toont
// een terugknop naar waar je vandaan kwam (terug = pad, label = knoptekst).
export const klantPad = (id, terug, label) => `/klanten/${id}${terug ? `?terug=${encodeURIComponent(terug)}&terug_label=${encodeURIComponent(label || '')}` : ''}`;

export default function KlantLink({ id, naam, terug, label, leeg = '—' }) {
  if (!naam) return leeg;
  if (!id) return naam;
  return (
    <span onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
      <Link naar={klantPad(id, terug, label)} title="Naar de klantenfiche">{naam}</Link>
    </span>
  );
}
