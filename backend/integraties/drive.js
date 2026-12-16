// Google Drive (16-12) — via een Google Apps Script dat in David's eigen
// Google-account draait (tools/drive/klantenmap.gs, gepubliceerd als
// web-app). Het ERP stuurt een vraag {sleutel, actie, ...}; het script
// zoekt/maakt mappen in "klanten" en geeft de bestanden terug. Geheimen
// (script-URL + sleutel) enkel in de add-on-opties, nooit in de databank.
import { DomeinFout } from '../domein/hulp.js';

let nep = null;                       // tests: vervangDrive(async (vraag) => antwoord)
export function vervangDrive(f) { nep = f; }
export const driveIngesteld = () => !!nep || !!(process.env.DRIVE_SCRIPT_URL && process.env.DRIVE_SLEUTEL);

export async function driveVraag(actie, params = {}) {
  if (!driveIngesteld()) throw new DomeinFout('Google Drive is niet ingesteld (add-on-opties drive_script_url en drive_sleutel).');
  let j;
  if (nep) j = await nep({ actie, ...params });
  else {
    let r;
    try {
      r = await fetch(process.env.DRIVE_SCRIPT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ sleutel: process.env.DRIVE_SLEUTEL, actie, ...params }), redirect: 'follow', signal: AbortSignal.timeout(45000) });
    } catch (e) { throw new DomeinFout(`Google Drive niet bereikbaar: ${e.message}`); }
    const t = await r.text();
    try { j = JSON.parse(t); } catch { throw new DomeinFout('Onverwacht antwoord van het Drive-script. Is het gepubliceerd als web-app met toegang "Iedereen"?'); }
  }
  if (j?.fout) throw new DomeinFout(`Google Drive: ${j.fout}`);
  return j;
}
