// 24-12: aankoopcategorieën (beheer) en het indelen van aankoopregels.
import { Router } from 'express';
import { getDb } from '../db/index.js';
import { DomeinFout, isUniekFout } from '../domein/hulp.js';
import { leesCategorieen, maakCategorie, wijzigCategorie, voegCategorieSamen, zetCategorie, zoekOfMaakCategorie,
  leesRegelsVoorNazicht, deelAllesIn, TELT_ALS, normOms } from '../domein/aankoopcategorieen.js';

const r = Router();
const fout = (res, e) => res.status(e instanceof DomeinFout || isUniekFout(e) ? 400 : 500).json({ error: e.message });
const doe = fn => (req, res) => { try { fn(req, res); } catch (e) { fout(res, e); } };

r.get('/', doe((req, res) => res.json({ categorieen: leesCategorieen(getDb(), { alle: true }), telt_als: TELT_ALS })));
r.post('/', doe((req, res) => res.status(201).json(maakCategorie(getDb(), req.body))));
r.put('/:id', doe((req, res) => res.json(wijzigCategorie(getDb(), req.params.id, req.body))));
r.post('/:id/samenvoegen', doe((req, res) => { const db = getDb(); res.json(db.transaction(() => voegCategorieSamen(db, req.params.id, req.body?.naar))()); }));
r.post('/opnieuw-raden', doe((req, res) => { const db = getDb(); db.transaction(() => deelAllesIn(db))(); res.json({ ok: true }); }));

// alle aankoopregels om in te delen
r.get('/regels', doe((req, res) => {
  const db = getDb();
  const jaar = /^\d{4}$/.test(req.query.jaar || '') ? req.query.jaar : null;
  res.json({ regels: leesRegelsVoorNazicht(db, { jaar }), categorieen: leesCategorieen(db) });
}));
// categorie zetten voor één of meer regels; of meteen een nieuwe categorie maken
r.post('/regels', doe((req, res) => {
  const db = getDb();
  const uit = db.transaction(() => {
    let cat = req.body?.categorie_id ?? null;
    let nieuw = null;
    if (req.body?.nieuwe_categorie?.naam) {
      const nc = req.body.nieuwe_categorie;
      // trefwoord: zelf opgegeven, anders niets (het ERP onthoudt de omschrijvingen al)
      nieuw = zoekOfMaakCategorie(db, nc.naam, { telt_als: TELT_ALS[nc.telt_als] ? nc.telt_als : 'kost', trefwoord: nc.trefwoord ? normOms(nc.trefwoord) : null });
      cat = nieuw.id;
    }
    return { ...zetCategorie(db, req.body?.regel_ids, cat), categorie: nieuw };
  })();
  res.json(uit);
}));
export default r;
