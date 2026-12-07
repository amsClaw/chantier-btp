import express from 'express';

import { createJournalPhotosRouter, FORMAT_CLE, parseurPhotosJson } from './journal-photos.js';
import { corpsObjet, idEntier, texteOuNull } from './validation.js';

export { parseurPhotosJson };

/** Types de notes autorisés. */
const TYPES_NOTE = ['travaux', 'blocage'];

/**
 * Routeur du journal de chantier (H9), monté sous `/api` par src/app.js.
 *
 * Regroupe les routes photos (src/routes/journal-photos.js) et les routes
 * notes + fil + zones ci-dessous.
 */
export function createJournalRouter() {
  const router = express.Router();
  router.use(createJournalPhotosRouter());

  // POST /api/chantiers/:id/notes — { cle, type, texte, zone? }
  router.post('/chantiers/:id/notes', (req, res) => {
    const db = req.app.locals.db;
    const chantierId = idEntier(req.params.id);
    if (!chantierId || !db.prepare('SELECT id FROM chantiers WHERE id = ?').get(chantierId)) {
      res.status(404).json({ error: `Chantier ${req.params.id} introuvable` });
      return;
    }

    const body = corpsObjet(req.body);
    const cle = texteOuNull(body.cle);
    if (!cle || !FORMAT_CLE.test(cle)) {
      res.status(400).json({ error: 'Le champ "cle" doit comporter 8 à 64 caractères [A-Za-z0-9_-]' });
      return;
    }
    const type = texteOuNull(body.type);
    if (!TYPES_NOTE.includes(type)) {
      res.status(400).json({ error: 'Le champ "type" doit valoir travaux ou blocage' });
      return;
    }
    const texte = texteOuNull(body.texte);
    if (texte === null || texte.length < 1 || texte.length > 1000) {
      res.status(400).json({ error: 'Le champ "texte" doit comporter entre 1 et 1000 caractères' });
      return;
    }
    const zone = texteOuNull(body.zone);
    if (zone !== null && zone.length > 60) {
      res.status(400).json({ error: 'La zone ne peut pas dépasser 60 caractères' });
      return;
    }

    const existante = db
      .prepare('SELECT * FROM notes_chantier WHERE chantier_id = ? AND cle = ?')
      .get(chantierId, cle);
    if (existante) {
      res.status(200).json(existante);
      return;
    }

    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO notes_chantier (chantier_id, cle, type, texte, zone, levee_le, ajoutee_le)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(chantierId, cle, type, texte, zone, Date.now());

    res.status(201).json(db.prepare('SELECT * FROM notes_chantier WHERE id = ?').get(lastInsertRowid));
  });

  // POST /api/notes/:id/lever — lève un bloquant, une seule fois.
  router.post('/notes/:id/lever', (req, res) => {
    const db = req.app.locals.db;
    const id = idEntier(req.params.id);
    const note = id === null ? null : db.prepare('SELECT * FROM notes_chantier WHERE id = ?').get(id);
    if (!note) {
      res.status(404).json({ error: `Note ${req.params.id} introuvable` });
      return;
    }
    if (note.type !== 'blocage') {
      res.status(409).json({ error: 'Seule une note bloquante peut être levée' });
      return;
    }
    if (note.levee_le !== null) {
      res.status(409).json({ error: 'Cette note est déjà levée' });
      return;
    }
    db.prepare('UPDATE notes_chantier SET levee_le = ? WHERE id = ?').run(Date.now(), id);
    res.json(db.prepare('SELECT * FROM notes_chantier WHERE id = ?').get(id));
  });

  // GET /api/chantiers/:id/journal?avant=<ms> — fil mêlé, trié par date effective.
  router.get('/chantiers/:id/journal', (req, res) => {
    const db = req.app.locals.db;
    const chantierId = idEntier(req.params.id);
    if (!chantierId || !db.prepare('SELECT id FROM chantiers WHERE id = ?').get(chantierId)) {
      res.status(404).json({ error: `Chantier ${req.params.id} introuvable` });
      return;
    }

    const photos = db
      .prepare(
        'SELECT id, chantier_id, cle, zone, legende, prise_le, source_date, lat, lon, largeur, hauteur, taille, retiree_le, ajoutee_le FROM photos_chantier WHERE chantier_id = ? AND retiree_le IS NULL',
      )
      .all(chantierId);
    const notes = db.prepare('SELECT * FROM notes_chantier WHERE chantier_id = ?').all(chantierId);

    const elements = [
      ...photos.map((p) => {
        const tri = p.source_date === 'photo' && p.prise_le ? Date.parse(p.prise_le) : p.ajoutee_le;
        return {
          genre: 'photo',
          ...p,
          date_effective:
            p.source_date === 'photo' && p.prise_le ? p.prise_le : new Date(p.ajoutee_le).toISOString(),
          _tri: Number.isNaN(tri) ? p.ajoutee_le : tri,
        };
      }),
      ...notes.map((n) => ({
        genre: 'note',
        ...n,
        source_date: null,
        date_effective: new Date(n.ajoutee_le).toISOString(),
        _tri: n.ajoutee_le,
      })),
    ];

    const avant = req.query.avant === undefined ? NaN : Number(req.query.avant);
    const retenus = Number.isNaN(avant) ? elements : elements.filter((e) => e._tri < avant);

    retenus.sort((a, b) => b._tri - a._tri || b.id - a.id);
    res.json(retenus.slice(0, 50).map(({ _tri, ...e }) => e));
  });

  // GET /api/chantiers/:id/zones — zones déjà utilisées, triées, sans doublon.
  router.get('/chantiers/:id/zones', (req, res) => {
    const db = req.app.locals.db;
    const chantierId = idEntier(req.params.id);
    if (!chantierId || !db.prepare('SELECT id FROM chantiers WHERE id = ?').get(chantierId)) {
      res.status(404).json({ error: `Chantier ${req.params.id} introuvable` });
      return;
    }

    const zones = new Set();
    for (const { zone } of db
      .prepare('SELECT zone FROM photos_chantier WHERE chantier_id = ? AND zone IS NOT NULL')
      .all(chantierId)) {
      if (zone) zones.add(zone);
    }
    for (const { zone } of db
      .prepare('SELECT zone FROM notes_chantier WHERE chantier_id = ? AND zone IS NOT NULL')
      .all(chantierId)) {
      if (zone) zones.add(zone);
    }
    res.json([...zones].sort());
  });

  return router;
}
