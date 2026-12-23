// 24-12: databank: grootte per tabel, oude wattmetingen dunnen (1 per minuut)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { initDb, sluitDb, getDb } from '../db/index.js';
import { databankInfo, ruimDatabankOp } from '../domein/onderhoud.js';

const pad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'erp-db-')), 'erp.db');
after(() => sluitDb());
test('D1. oude runs: wattmetingen naar 1 per minuut, recente blijven', () => {
  initDb(pad);
  const db = getDb();
  const p = db.prepare('SELECT id FROM printers LIMIT 1').get().id;
  const oud = Number(db.prepare(`INSERT INTO printruns (printer_id, gestart_op, geeindigd_op, uitkomst, kwh) VALUES (?, '2026-01-01 10:00:00', '2026-01-01 11:00:00', 'klaar', 0.1)`).run(p).lastInsertRowid);
  const nieuw = Number(db.prepare(`INSERT INTO printruns (printer_id, gestart_op, geeindigd_op, uitkomst, kwh) VALUES (?, datetime('now', '-2 hours'), datetime('now', '-1 hours'), 'klaar', 0.1)`).run(p).lastInsertRowid);
  const ins = db.prepare('INSERT INTO wattmetingen (run_id, tijdstip, watt) VALUES (?, ?, 100)');
  for (let s = 0; s < 3600; s += 15) {
    ins.run(oud, new Date(Date.UTC(2026, 0, 1, 10, 0, s)).toISOString().replace('T', ' ').slice(0, 19));
    ins.run(nieuw, new Date(Date.now() - 7200e3 + s * 1000).toISOString().replace('T', ' ').slice(0, 19));
  }
  const i = databankInfo();
  assert.equal(i.wattmetingen, 480);
  assert.equal(i.dunbaar, 240 - 60);
  const r = ruimDatabankOp();
  assert.equal(r.verwijderd, 180);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM wattmetingen WHERE run_id = ?').get(oud).n, 60);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM wattmetingen WHERE run_id = ?').get(nieuw).n, 240);
  assert.ok(i.tabellen.length > 0);
});
