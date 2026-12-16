// 16-12: klantenmap op Google Drive (via het Apps Script, hier nagebootst)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { maakApp } from '../app.js';
import { vervangDrive } from '../integraties/drive.js';
import { mapNamen, idUitLink } from '../domein/klantmap.js';

let server, basis;
const mappen = [{ id: 'map-peeters-1234567890', naam: 'Peeters Jan', url: 'https://drive.google.com/drive/folders/map-peeters-1234567890' }];
const vragen = [];
before(async () => {
  initDb(':memory:');
  server = maakApp().listen(0);
  await new Promise(r => server.once('listening', r));
  basis = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); vervangDrive(null); sluitDb(); });
const vraag = async (m, p, b) => { const r = await fetch(basis + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b !== undefined ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
function nepScript(v) {
  vragen.push(v);
  if (v.actie === 'zoek') {
    const f = mappen.find(m => v.namen.map(norm).includes(norm(m.naam)));
    if (f) return { ...f, nieuw: false };
    if (!v.maak) return { geen: true };
    const n = { id: `map-${mappen.length}-abcdefghijk`, naam: v.naam, url: `https://drive.google.com/drive/folders/map-${mappen.length}` };
    mappen.push(n); return { ...n, nieuw: true };
  }
  if (v.actie === 'info') { const f = mappen.find(m => m.id === v.id); return f || { fout: 'map niet gevonden' }; }
  if (v.actie === 'lijst') {
    const f = mappen.find(m => m.id === v.id);
    if (!f) return { weg: true };
    return { map: f, items: [{ soort: 'bestand', naam: 'ontwerp.stl', url: 'https://drive.google.com/file/d/x', grootte: 2048, gewijzigd: '2026-12-16T10:00:00Z' }] };
  }
  return { fout: 'onbekend' };
}

test('K1. niet ingesteld → melding, geen fout', async () => {
  const k = await vraag('POST', '/klanten', { type: 'particulier', naam: 'Test', voornaam: 'Tine' });
  const d = await vraag('GET', `/klanten/${k.data.id}/drive`);
  assert.equal(d.status, 200);
  assert.equal(d.data.ingesteld, false);
});

test('K2. nieuwe klant → bestaande map (andere volgorde) gekoppeld, anders aangemaakt; bestanden als links', async () => {
  vervangDrive(async v => nepScript(v));
  const a = await vraag('POST', '/klanten', { type: 'particulier', naam: 'Peeters', voornaam: 'Jan' });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(getDb().prepare('SELECT drive_map_id FROM klanten WHERE id = ?').get(a.data.id).drive_map_id, 'map-peeters-1234567890');
  const d = await vraag('GET', `/klanten/${a.data.id}/drive`);
  assert.equal(d.data.map.naam, 'Peeters Jan');
  assert.equal(d.data.items[0].naam, 'ontwerp.stl');

  const b = await vraag('POST', '/klanten', { type: 'zakelijk', naam: 'Janssens', bedrijfsnaam: 'Bakkerij Sú' });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(mappen.at(-1).naam, 'Bakkerij Sú');
  assert.ok(getDb().prepare('SELECT drive_map_id FROM klanten WHERE id = ?').get(b.data.id).drive_map_id);
});

test('K3. bestaande klant zonder map: zoeken zonder aanmaken; aanmaken en koppelen via link', async () => {
  vervangDrive(null);
  const k = await vraag('POST', '/klanten', { type: 'particulier', naam: 'Nieuw', voornaam: 'Nora' });
  vervangDrive(async v => nepScript(v));
  const n = mappen.length;
  const d = await vraag('GET', `/klanten/${k.data.id}/drive`);
  assert.equal(d.data.map, null);
  assert.equal(mappen.length, n, 'niets aangemaakt bij enkel kijken');
  const m = await vraag('POST', `/klanten/${k.data.id}/drive`, { maak: true });
  assert.equal(m.data.map.naam, 'Nora Nieuw');
  await vraag('DELETE', `/klanten/${k.data.id}/drive`);
  const l = await vraag('POST', `/klanten/${k.data.id}/drive`, { link: 'https://drive.google.com/drive/folders/map-peeters-1234567890?usp=sharing' });
  assert.equal(l.data.map.naam, 'Peeters Jan');
  const fout = await vraag('POST', `/klanten/${k.data.id}/drive`, { link: 'onzin' });
  assert.equal(fout.status, 400);
});

test('K4. hulpjes', () => {
  assert.deepEqual(mapNamen({ type: 'particulier', voornaam: 'Jan', naam: 'Peeters' }), ['Jan Peeters', 'Peeters Jan', 'Peeters']);
  assert.equal(idUitLink('https://drive.google.com/open?id=abcdefghijklmnop'), 'abcdefghijklmnop');
});
