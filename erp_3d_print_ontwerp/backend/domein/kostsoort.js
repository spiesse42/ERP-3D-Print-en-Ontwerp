// 23-12: soort van een kostregel op een aankoop (geen voorraad): verzending,
// licentie/abonnement, investering (printer, groot gereedschap) of overige.
// Investeringen tellen in Financiën apart (niet in de maandwinst).
export const KOSTSOORTEN = { verzending: 'Verzending', licentie: 'Licentie / abonnement', investering: 'Investering', overige: 'Overige' };
export function raadKostSoort(omschrijving) {
  const t = String(omschrijving || '').toLowerCase();
  if (/verzend|shipping|freight|porto|bezorg|levering|delivery|sendcloud|bpost|postnl|dhl|dpd|gls|ups\b|mondial|label|standard\b/.test(t)) return 'verzending';
  if (/licen|abonnement|subscription|patreon|membership|lidmaatschap|cults|myminifactory|printables|software|fusion|autodesk|adobe|maand|jaar\b/.test(t)) return 'licentie';
  if (/3d[- ]?printer|printer|bambu (lab )?(x1|p1|a1|h2)|kobra|snapmaker|prusa|ender|laser|machine|toestel|computer|laptop|scanner|droogbox|dryer/.test(t)) return 'investering';
  return 'overige';
}
export const geldigeKostSoort = s => (s && KOSTSOORTEN[s] ? s : null);
