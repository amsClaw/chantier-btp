import { createHash } from 'node:crypto';

import express from 'express';

import { CANAUX, chargerRapport, envoisDu } from '../rapport/support.js';
import { corpsObjet, idEntier, texteOuNull } from './validation.js';

/**
 * Routes de preuve d'un rapport validé (H12, E7/E10/E12) : téléchargement du
 * PDF, envois notés, vérification d'un PDF reçu par son empreinte SHA-256.
 * Montées sous `/api` par src/app.js, avant le routeur des rapports.
 */

/** Taille maximale d'un PDF soumis à la vérification. */
const LIMITE_PDF = '20mb';

/**
 * Parseur du corps brut de `POST /api/rapports/verifier`, monté avant le
 * `express.json` global : le PDF arrive tel quel, sans base64.
 */
export function parseurPdfBrut() {
  return express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: LIMITE_PDF });
}

/** « Résidence Palmeraie » → « residence-palmeraie » (sans accents ni espaces). */
export function nomDeFichier(texte) {
  return String(texte ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Rapport validé ou réponse d'erreur déjà envoyée (`null`). */
function rapportValide(req, res, messageBrouillon) {
  const rapport = chargerRapport(req.app.locals.db, idEntier(req.params.id));
  if (!rapport) {
    res.status(404).json({ error: `Rapport ${req.params.id} introuvable` });
    return null;
  }
  if (rapport.statut !== 'valide') {
    res.status(409).json({ error: messageBrouillon });
    return null;
  }
  return rapport;
}

export function createPreuveRouter() {
  const router = express.Router();

  // POST /api/rapports/verifier — le PDF reçu est-il un rapport validé non modifié ?
  router.post('/rapports/verifier', (req, res) => {
    const corps = req.body;
    if (!Buffer.isBuffer(corps) || corps.length < 4 || corps.subarray(0, 4).toString('latin1') !== '%PDF') {
      res.status(400).json({ error: 'Envoyez un fichier PDF' });
      return;
    }
    const db = req.app.locals.db;
    const empreinte = createHash('sha256').update(corps).digest('hex');
    const rapport = db.prepare(
      `SELECT r.id, r.numero, r.valide_par, r.valide_le, c.nom AS chantier,
              (SELECT r2.numero FROM rapports_chantier r2 WHERE r2.remplace_id = r.id AND r2.statut = 'valide'
                ORDER BY r2.id LIMIT 1) AS remplace_par_numero
         FROM rapports_chantier r JOIN chantiers c ON c.id = r.chantier_id
        WHERE r.empreinte = ? AND r.statut = 'valide'`,
    ).get(empreinte);
    if (!rapport) {
      res.json({ trouve: false });
      return;
    }
    res.json({ trouve: true, rapport: { ...rapport, envois: envoisDu(db, rapport.id) } });
  });

  // GET /api/rapports/:id/pdf — le fichier exact stocké à la validation.
  router.get('/rapports/:id/pdf', (req, res) => {
    const rapport = rapportValide(req, res, 'Validez le rapport avant de le télécharger');
    if (!rapport) return;
    let chantier = '';
    try {
      chantier = JSON.parse(rapport.contenu).entete.chantier;
    } catch {
      /* contenu illisible : le nom de fichier se limite au numéro */
    }
    const suffixe = nomDeFichier(chantier);
    const fichier = `${rapport.numero}${suffixe ? `-${suffixe}` : ''}.pdf`;
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fichier}"`,
      'X-Empreinte': rapport.empreinte,
    });
    res.send(Buffer.from(rapport.pdf));
  });

  // POST /api/rapports/:id/envois — « J'ai envoyé le rapport », daté par le serveur.
  router.post('/rapports/:id/envois', (req, res) => {
    const rapport = rapportValide(req, res, 'Validez le rapport avant de le marquer envoyé');
    if (!rapport) return;
    const body = corpsObjet(req.body);
    if (!Object.hasOwn(CANAUX, body.canal)) {
      res.status(400).json({ error: 'Le canal doit être whatsapp, partage ou autre' });
      return;
    }
    const destinataire = texteOuNull(body.destinataire);
    if (destinataire !== null && destinataire.length > 80) {
      res.status(400).json({ error: 'Le destinataire ne peut pas dépasser 80 caractères' });
      return;
    }
    const db = req.app.locals.db;
    db.prepare('INSERT INTO envois_rapport (rapport_id, canal, destinataire, envoye_le) VALUES (?, ?, ?, ?)')
      .run(rapport.id, body.canal, destinataire, Date.now());
    res.status(201).json(envoisDu(db, rapport.id));
  });

  return router;
}
