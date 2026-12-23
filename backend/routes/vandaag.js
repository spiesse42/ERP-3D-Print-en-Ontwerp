// 24-12: startscherm "Vandaag" — wat er nu te doen is.
import { Router } from 'express';
import { getDb } from '../db/index.js';
import { vandaag } from '../domein/vandaag.js';

const r = Router();
r.get('/', (req, res) => {
  try { res.json(vandaag(getDb())); } catch (e) { res.status(500).json({ error: e.message }); }
});
export default r;
