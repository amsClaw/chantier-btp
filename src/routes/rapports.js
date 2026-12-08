import express from 'express';

import {
  avancementValide, chargerRapport, contenuBrouillon, dateValide, detail, exclusionsValides,
  periodeParDefaut, preuve, rapportVide, aujourdHui,
} from '../rapport/support.js';
import { corpsObjet, idEntier, texteOuNull } from './validation.js';
import { createHash } from 'node:crypto';

import { pdfDuRapport } from '../rapport/mise-en-page.js';

/** Champs modifiables par PATCH /api/rapports/:id. */
const CHAMPS_MODIFIABLES = ['du', 'au', 'avancement', 'mot_du_chef', 'exclusions'];

/**
 * Routeur des rapports de chantier (H11), monté sous `/api` par src/app.js.
 */
export function createRapportsRouter() {
  const router = express.Router();

  // POST /api/chantiers/:id/rapports — prépare un brouillon (un seul par chantier).
  router.post('/chantiers/:id/rapports', (req, res) => {
    const db = req.app.locals.db;
    const chantierId = idEntier(req.params.id);
    const chantier = chantierId === null ? null : db.prepare('SELECT * FROM chantiers WHERE id = ?').get(chantierId);
    if (!chantier) {
      res.status(404).json({ error: `Chantier ${req.params.id} introuvable` });
      return;
    }
    const existant = db
      .prepare("SELECT id FROM rapports_chantier WHERE chantier_id = ? AND statut = 'brouillon'")
      .get(chantierId);
    if (existant) {
      res.status(409).json({ error: 'Un brouillon existe déjà pour ce chantier', rapport_id: existant.id });
      return;
    }

    const { du, au, avancement } = periodeParDefaut(db, chantierId, chantier);
    const brouillon = { chantier_id: chantierId, du, au, avancement, mot_du_chef: null, exclusions: '[]' };
    if (rapportVide(contenuBrouillon(db, brouillon))) {
      res.status(400).json({ error: 'Rien à mettre dans ce rapport sur cette période' });
      return;
    }

    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO rapports_chantier (chantier_id, numero, statut, du, au, avancement, mot_du_chef, exclusions, remplace_id, genere_le)
         VALUES (?, NULL, 'brouillon', ?, ?, ?, NULL, '[]', NULL, ?)`,
      )
      .run(chantierId, du, au, avancement, Date.now());
    res.status(201).json(detail(db, chargerRapport(db, lastInsertRowid)));
  });

  // GET /api/chantiers/:id/rapports — liste, plus récent d'abord.
  router.get('/chantiers/:id/rapports', (req, res) => {
    const db = req.app.locals.db;
    const chantierId = idEntier(req.params.id);
    if (!chantierId || !db.prepare('SELECT id FROM chantiers WHERE id = ?').get(chantierId)) {
      res.status(404).json({ error: `Chantier ${req.params.id} introuvable` });
      return;
    }
    res.json(db.prepare(
      `SELECT r.id, r.numero, r.statut, r.du, r.au, r.genere_le, r.valide_le, r.valide_par, r.remplace_id, r.empreinte,
              (SELECT r2.numero FROM rapports_chantier r2 WHERE r2.remplace_id = r.id ORDER BY r2.id LIMIT 1) AS remplace_par_numero
         FROM rapports_chantier r WHERE r.chantier_id = ? ORDER BY r.id DESC`,
    ).all(chantierId).map((r) => ({ ...r, ...preuve(db, r) })));
  });

  // GET /api/rapports/:id — brouillon recalculé, validé figé.
  router.get('/rapports/:id', (req, res) => {
    const rapport = chargerRapport(req.app.locals.db, idEntier(req.params.id));
    if (!rapport) {
      res.status(404).json({ error: `Rapport ${req.params.id} introuvable` });
      return;
    }
    res.json(detail(req.app.locals.db, rapport));
  });

  // PATCH /api/rapports/:id — réglages du chef avant validation.
  router.patch('/rapports/:id', (req, res) => {
    const db = req.app.locals.db;
    const id = idEntier(req.params.id);
    const rapport = id === null ? null : chargerRapport(db, id);
    if (!rapport) {
      res.status(404).json({ error: `Rapport ${req.params.id} introuvable` });
      return;
    }
    if (rapport.statut === 'valide') {
      res.status(409).json({ error: 'Rapport validé : il ne se modifie plus. Faites un rapport corrigé.' });
      return;
    }

    const body = corpsObjet(req.body);
    const inconnus = Object.keys(body).filter((c) => !CHAMPS_MODIFIABLES.includes(c));
    if (inconnus.length > 0) {
      res.status(400).json({ error: `Champs non modifiables : ${inconnus.join(', ')}` });
      return;
    }

    const modifications = {};
    let du = rapport.du;
    let au = rapport.au;
    if (Object.hasOwn(body, 'du')) {
      du = dateValide(body.du);
      if (!du) return res.status(400).json({ error: 'Le champ "du" doit être une date au format AAAA-MM-JJ' });
      modifications.du = du;
    }
    if (Object.hasOwn(body, 'au')) {
      au = dateValide(body.au);
      if (!au) return res.status(400).json({ error: 'Le champ "au" doit être une date au format AAAA-MM-JJ' });
      modifications.au = au;
    }
    if (du > au) return res.status(400).json({ error: 'La date de début doit précéder ou égaler la date de fin' });
    if (au > aujourdHui()) return res.status(400).json({ error: 'La date de fin ne peut pas être dans le futur' });

    if (Object.hasOwn(body, 'avancement')) {
      const r = avancementValide(body.avancement);
      if (!r.ok) return res.status(400).json({ error: 'Le champ "avancement" doit être un entier entre 0 et 100' });
      modifications.avancement = r.valeur;
    }
    if (Object.hasOwn(body, 'mot_du_chef')) {
      const m = texteOuNull(body.mot_du_chef);
      if (m !== null && m.length > 500) return res.status(400).json({ error: 'Le mot du chef ne peut pas dépasser 500 caractères' });
      modifications.mot_du_chef = m;
    }
    if (Object.hasOwn(body, 'exclusions')) {
      const e = exclusionsValides(body.exclusions);
      if (!e.ok) return res.status(400).json({ error: 'Le champ "exclusions" doit être un tableau de chaînes "photo:<id>" ou "note:<id>"' });
      modifications.exclusions = JSON.stringify(e.valeur);
    }
    if (Object.keys(modifications).length === 0) {
      return res.status(400).json({ error: `Aucun champ modifiable fourni (${CHAMPS_MODIFIABLES.join(', ')})` });
    }

    const affectations = Object.keys(modifications).map((c) => `${c} = @${c}`).join(', ');
    db.prepare(`UPDATE rapports_chantier SET ${affectations} WHERE id = @id`).run({ ...modifications, id });
    res.json(detail(db, chargerRapport(db, id)));
  });

  // POST /api/rapports/:id/valider — fige le rapport, attribue le numéro.
  router.post('/rapports/:id/valider', (req, res) => {
    const db = req.app.locals.db;
    const id = idEntier(req.params.id);
    const rapport = id === null ? null : chargerRapport(db, id);
    if (!rapport) {
      res.status(404).json({ error: `Rapport ${req.params.id} introuvable` });
      return;
    }
    if (rapport.statut === 'valide') {
      res.status(409).json({ error: 'Ce rapport est déjà validé' });
      return;
    }

    const validePar = texteOuNull(corpsObjet(req.body).valide_par);
    if (!validePar || validePar.length < 2 || validePar.length > 60) {
      return res.status(400).json({ error: 'Le nom du validateur doit comporter entre 2 et 60 caractères' });
    }

    const contenu = contenuBrouillon(db, rapport);
    if (rapportVide(contenu)) {
      return res.status(400).json({ error: 'Rien à mettre dans ce rapport sur cette période' });
    }
    if (contenu.compte.photos > 40) {
      return res.status(400).json({ error: '40 photos au plus par rapport : décochez-en' });
    }

    const valideLe = Date.now();
    // PDF fabriqué dans la même transaction (D17) : un échec annule toute la validation.
    const fabriquer = req.app.locals.fabriquerPdf ?? pdfDuRapport;
    const lireImage = (photoId) => db.prepare('SELECT image FROM photos_chantier WHERE id = ?').get(photoId)?.image ?? null;
    try {
      db.transaction(() => {
        const annee = new Date(valideLe).getFullYear();
        const compte = db.prepare('SELECT COUNT(*) AS n FROM rapports_chantier WHERE numero LIKE ?').get(`RAP-${annee}-%`).n;
        const numero = `RAP-${annee}-${String(compte + 1).padStart(4, '0')}`;
        const pdf = fabriquer(contenu, { numero, valide_par: validePar, valide_le: valideLe }, lireImage);
        const empreinte = createHash('sha256').update(pdf).digest('hex');
        db.prepare(
          `UPDATE rapports_chantier SET numero = ?, statut = 'valide', valide_le = ?, valide_par = ?, contenu = ?, pdf = ?, empreinte = ?
            WHERE id = ?`,
        ).run(numero, valideLe, validePar, JSON.stringify(contenu), pdf, empreinte, id);
      })();
    } catch (erreur) {
      console.error(`Validation du rapport ${id} annulée : ${erreur && erreur.stack ? erreur.stack : erreur}`);
      return res.status(500).json({ error: "Le PDF du rapport n'a pas pu être fabriqué : le rapport reste en brouillon" });
    }
    res.json(detail(db, chargerRapport(db, id)));
  });

  // POST /api/rapports/:id/corriger — nouveau brouillon de même période qui remplace.
  router.post('/rapports/:id/corriger', (req, res) => {
    const db = req.app.locals.db;
    const id = idEntier(req.params.id);
    const rapport = id === null ? null : chargerRapport(db, id);
    if (!rapport) {
      res.status(404).json({ error: `Rapport ${req.params.id} introuvable` });
      return;
    }
    if (rapport.statut !== 'valide') {
      res.status(409).json({ error: 'Seul un rapport validé peut être corrigé' });
      return;
    }
    const existant = db
      .prepare("SELECT id FROM rapports_chantier WHERE chantier_id = ? AND statut = 'brouillon'")
      .get(rapport.chantier_id);
    if (existant) {
      res.status(409).json({ error: 'Un brouillon existe déjà pour ce chantier', rapport_id: existant.id });
      return;
    }

    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO rapports_chantier (chantier_id, numero, statut, du, au, avancement, mot_du_chef, exclusions, remplace_id, genere_le)
         VALUES (?, NULL, 'brouillon', ?, ?, ?, NULL, '[]', ?, ?)`,
      )
      .run(rapport.chantier_id, rapport.du, rapport.au, rapport.avancement, rapport.id, Date.now());
    res.status(201).json(detail(db, chargerRapport(db, lastInsertRowid)));
  });

  return router;
}
