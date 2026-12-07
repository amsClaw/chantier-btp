import express from 'express';

import { datePlausible, dimensionsJpeg } from '../../public/exif.js';
import { corpsObjet, idEntier, texteOuNull } from './validation.js';

/** Clé anti-double : 8 à 64 caractères parmi [A-Za-z0-9_-]. */
export const FORMAT_CLE = /^[A-Za-z0-9_-]{8,64}$/;

/** Format attendu d'une date de prise de vue dans le corps JSON. */
const FORMAT_PRISE_LE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

const CHAMPS_PHOTO_SANS_BLOB =
  'id, chantier_id, cle, zone, legende, prise_le, source_date, lat, lon, largeur, hauteur, taille, retiree_le, ajoutee_le';

/** Retire les BLOB d'une ligne de photo avant de la renvoyer au client. */
function sansBlob(ligne) {
  if (!ligne) return ligne;
  const copie = { ...ligne };
  delete copie.image;
  delete copie.vignette;
  return copie;
}

/** Photo complète (avec BLOB) relue depuis la base, sinon null. */
function photoEntiere(db, id) {
  return id === null ? null : db.prepare('SELECT * FROM photos_chantier WHERE id = ?').get(id);
}

/** Vrai si `valeur` est un nombre fini dans [min, max], ou absent. */
function coordonneeValide(valeur, min, max) {
  if (valeur === undefined || valeur === null || valeur === '') return true;
  const n = Number(valeur);
  return Number.isFinite(n) && n >= min && n <= max;
}

/**
 * Parseur JSON dédié à `POST /api/chantiers/:id/photos`, avec une limite de
 * 3 Mo (le parseur global d'app.js plafonne à 100 Ko). Monté avant le parseur
 * global : un corps déjà lu n'est pas relu. Au-delà de 3 Mo → 413.
 */
export function parseurPhotosJson() {
  const parseur = express.json({ limit: '3mb' });
  return (req, res, next) => {
    parseur(req, res, (erreur) => {
      if (erreur && erreur.type === 'entity.too.large') {
        res.status(413).json({ error: 'Photo trop lourde' });
        return;
      }
      next(erreur);
    });
  };
}

/**
 * Routes photos du journal (H9) : ajout, lecture de l'image/vignette,
 * modification de la légende/zone et retrait. Monté sous `/api`.
 */
export function createJournalPhotosRouter() {
  const router = express.Router();

  // POST /api/chantiers/:id/photos — { cle, image, vignette, zone?, legende?, prise_le?, lat?, lon? }
  router.post('/chantiers/:id/photos', (req, res) => {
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

    const imageBase64 = texteOuNull(body.image);
    const vignetteBase64 = texteOuNull(body.vignette);
    if (!imageBase64 || !vignetteBase64) {
      res.status(400).json({ error: 'Les champs "image" et "vignette" sont obligatoires' });
      return;
    }

    const image = Buffer.from(imageBase64, 'base64');
    const vignette = Buffer.from(vignetteBase64, 'base64');
    const dimensionsImage = dimensionsJpeg(image);
    if (image[0] !== 0xff || image[1] !== 0xd8 || !dimensionsImage) {
      res.status(400).json({ error: "Ce fichier n'est pas une photo JPEG" });
      return;
    }
    if (vignette[0] !== 0xff || vignette[1] !== 0xd8 || !dimensionsJpeg(vignette)) {
      res.status(400).json({ error: "Ce fichier n'est pas une photo JPEG" });
      return;
    }

    const zone = texteOuNull(body.zone);
    if (zone !== null && zone.length > 60) {
      res.status(400).json({ error: 'La zone ne peut pas dépasser 60 caractères' });
      return;
    }
    const legende = texteOuNull(body.legende);
    if (legende !== null && legende.length > 200) {
      res.status(400).json({ error: 'La légende ne peut pas dépasser 200 caractères' });
      return;
    }
    if (!coordonneeValide(body.lat, -90, 90)) {
      res.status(400).json({ error: 'Le champ "lat" doit être compris entre -90 et 90' });
      return;
    }
    if (!coordonneeValide(body.lon, -180, 180)) {
      res.status(400).json({ error: 'Le champ "lon" doit être compris entre -180 et 180' });
      return;
    }

    const ajouteeLe = Date.now();
    const lat = body.lat === undefined || body.lat === null || body.lat === '' ? null : Number(body.lat);
    const lon = body.lon === undefined || body.lon === null || body.lon === '' ? null : Number(body.lon);

    // Date de prise de vue : conservée seulement si fournie, au format attendu
    // et plausible (D5). Sinon, on retombe sur la date d'ajout — jamais d'erreur.
    const priseLeFourni = texteOuNull(body.prise_le);
    let priseLe = null;
    let sourceDate = 'ajout';
    if (priseLeFourni !== null && FORMAT_PRISE_LE.test(priseLeFourni) && datePlausible(priseLeFourni, ajouteeLe)) {
      priseLe = priseLeFourni;
      sourceDate = 'photo';
    }

    const existante = db
      .prepare('SELECT * FROM photos_chantier WHERE chantier_id = ? AND cle = ?')
      .get(chantierId, cle);
    if (existante) {
      res.status(200).json(sansBlob(existante));
      return;
    }

    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO photos_chantier
           (chantier_id, cle, zone, legende, prise_le, source_date, lat, lon,
            largeur, hauteur, taille, image, vignette, retiree_le, ajoutee_le)
         VALUES (@chantier_id, @cle, @zone, @legende, @prise_le, @source_date, @lat, @lon,
                 @largeur, @hauteur, @taille, @image, @vignette, NULL, @ajoutee_le)`,
      )
      .run({
        chantier_id: chantierId,
        cle,
        zone,
        legende,
        prise_le: priseLe,
        source_date: sourceDate,
        lat,
        lon,
        largeur: dimensionsImage.largeur,
        hauteur: dimensionsImage.hauteur,
        taille: image.length,
        image,
        vignette,
        ajoutee_le: ajouteeLe,
      });

    res.status(201).json(sansBlob(photoEntiere(db, lastInsertRowid)));
  });

  // GET /api/photos/:id/image et /vignette — JPEG, cache long et immuable.
  router.get('/photos/:id/image', (req, res) => {
    const photo = photoEntiere(req.app.locals.db, idEntier(req.params.id));
    if (!photo) {
      res.status(404).json({ error: `Photo ${req.params.id} introuvable` });
      return;
    }
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(photo.image);
  });

  router.get('/photos/:id/vignette', (req, res) => {
    const photo = photoEntiere(req.app.locals.db, idEntier(req.params.id));
    if (!photo) {
      res.status(404).json({ error: `Photo ${req.params.id} introuvable` });
      return;
    }
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(photo.vignette);
  });

  // PATCH /api/photos/:id — { legende?, zone? } seulement.
  router.patch('/photos/:id', (req, res) => {
    const db = req.app.locals.db;
    const id = idEntier(req.params.id);
    if (!photoEntiere(db, id)) {
      res.status(404).json({ error: `Photo ${req.params.id} introuvable` });
      return;
    }

    const body = corpsObjet(req.body);
    const champsInconnus = Object.keys(body).filter((champ) => !['legende', 'zone'].includes(champ));
    if (champsInconnus.length > 0) {
      res.status(400).json({ error: `Champs non modifiables : ${champsInconnus.join(', ')}` });
      return;
    }

    const modifications = {};
    if (Object.hasOwn(body, 'legende')) {
      const valeur = texteOuNull(body.legende);
      if (valeur !== null && valeur.length > 200) {
        res.status(400).json({ error: 'La légende ne peut pas dépasser 200 caractères' });
        return;
      }
      modifications.legende = valeur;
    }
    if (Object.hasOwn(body, 'zone')) {
      const valeur = texteOuNull(body.zone);
      if (valeur !== null && valeur.length > 60) {
        res.status(400).json({ error: 'La zone ne peut pas dépasser 60 caractères' });
        return;
      }
      modifications.zone = valeur;
    }

    if (Object.keys(modifications).length === 0) {
      res.status(400).json({ error: 'Aucun champ modifiable fourni (legende, zone)' });
      return;
    }

    const affectations = Object.keys(modifications)
      .map((champ) => `${champ} = @${champ}`)
      .join(', ');
    db.prepare(`UPDATE photos_chantier SET ${affectations} WHERE id = @id`).run({ ...modifications, id });

    res.json(sansBlob(photoEntiere(db, id)));
  });

  // POST /api/photos/:id/retirer — pose retiree_le, une seule fois.
  router.post('/photos/:id/retirer', (req, res) => {
    const db = req.app.locals.db;
    const id = idEntier(req.params.id);
    const photo = photoEntiere(db, id);
    if (!photo) {
      res.status(404).json({ error: `Photo ${req.params.id} introuvable` });
      return;
    }
    if (photo.retiree_le !== null) {
      res.status(409).json({ error: 'Cette photo est déjà retirée' });
      return;
    }
    db.prepare('UPDATE photos_chantier SET retiree_le = ? WHERE id = ?').run(Date.now(), id);
    res.json(sansBlob(photoEntiere(db, id)));
  });

  return router;
}
