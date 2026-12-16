/**
 * ERP 3D Print & Ontwerp — klantenmappen op Google Drive (16-12)
 *
 * Dit script draait in JOUW Google-account en geeft het ERP toegang tot
 * één map: "klanten" (Google Drive → Andere computers → 3D plezier → klanten).
 * Het ERP kan daarin enkel: mappen zoeken, een klantenmap aanmaken en de
 * bestanden van een klantenmap opsommen. Niets verwijderen of wijzigen.
 *
 * Installeren: zie tools/drive/LEESMIJ.md
 *   1. KLANTEN_MAP_ID: het stuk na /folders/ in de adresbalk als je de map
 *      "klanten" opent op drive.google.com
 *   2. SLEUTEL: een zelfgekozen lange willekeurige tekst. Dezelfde tekst
 *      vul je in bij de add-on (optie drive_sleutel). Deel ze met niemand.
 */
const KLANTEN_MAP_ID = 'PLAK_HIER_DE_ID_VAN_DE_MAP_KLANTEN';
const SLEUTEL = 'PLAK_HIER_JE_EIGEN_SLEUTEL';

function doPost(e) {
  let v;
  try { v = JSON.parse(e.postData.contents); } catch (x) { return uit({ fout: 'ongeldige vraag' }); }
  if (!v || !SLEUTEL || SLEUTEL.indexOf('PLAK_HIER') === 0 || v.sleutel !== SLEUTEL) return uit({ fout: 'sleutel klopt niet (zelfde tekst in het script en in de add-on?)' });
  const actie = ACTIES[v.actie];
  if (!actie) return uit({ fout: 'onbekende actie' });
  try { return uit(actie(v)); } catch (x) { return uit({ fout: String((x && x.message) || x) }); }
}

// Even testen in de editor: kies "test" en klik Uitvoeren (eerste keer: toegang geven).
function test() { Logger.log(JSON.stringify(ACTIES.test({}))); }

function uit(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function norm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function info(f) { return { id: f.getId(), url: f.getUrl(), naam: f.getName() }; }
function klanten() { return DriveApp.getFolderById(KLANTEN_MAP_ID); }
function mapOfNull(id) { try { const f = DriveApp.getFolderById(id); return f.isTrashed() ? null : f; } catch (x) { return null; } }

const ACTIES = {
  test: function () { const k = klanten(); let n = 0; const it = k.getFolders(); while (it.hasNext()) { it.next(); n++; } return { ok: true, map: info(k), mappen: n }; },

  // { namen: [...], naam, maak } → bestaande map (zelfde naam, hoofdletters/accenten maken niet uit) of nieuwe
  zoek: function (v) {
    const root = klanten();
    const wil = (v.namen || []).map(norm).filter(function (x) { return x; });
    const it = root.getFolders();
    while (it.hasNext()) {
      const f = it.next();
      if (!f.isTrashed() && wil.indexOf(norm(f.getName())) >= 0) { const r = info(f); r.nieuw = false; return r; }
    }
    if (!v.maak || !v.naam) return { geen: true };
    const naam = String(v.naam).replace(/[\\/:*?"<>|]/g, '').trim();
    if (!naam) return { fout: 'lege mapnaam' };
    const r = info(root.createFolder(naam)); r.nieuw = true; return r;
  },

  info: function (v) { const f = mapOfNull(v.id); if (!f) return { fout: 'map niet gevonden (of in de prullenbak)' }; return info(f); },

  // { id } → bestanden en submappen (2 niveaus diep)
  lijst: function (v) { const f = mapOfNull(v.id); if (!f) return { weg: true }; return { map: info(f), items: inhoud(f, 0) }; },
};

function inhoud(map, diepte) {
  const lijst = [];
  const fs = map.getFiles();
  while (fs.hasNext() && lijst.length < 500) {
    const x = fs.next();
    if (x.isTrashed()) continue;
    lijst.push({ soort: 'bestand', naam: x.getName(), url: x.getUrl(), grootte: x.getSize(), gewijzigd: x.getLastUpdated().toISOString(), type: x.getMimeType() });
  }
  const ds = map.getFolders();
  while (ds.hasNext()) {
    const d = ds.next();
    if (d.isTrashed()) continue;
    lijst.push({ soort: 'map', naam: d.getName(), url: d.getUrl(), gewijzigd: d.getLastUpdated().toISOString(), items: diepte < 2 ? inhoud(d, diepte + 1) : null });
  }
  return lijst;
}
