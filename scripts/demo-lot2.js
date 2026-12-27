/**
 * Données de démonstration du lot 2 (journal photo et rapport de chantier).
 *
 * Appelé par `remplirBase` (`scripts/seed.js`) après le jeu du lot 1, sur le même serveur,
 * **par l'API** comme le reste du seed : aucune règle métier n'est recopiée ici.
 *
 * Pour « Résidence Palmeraie », dans cet ordre :
 *  1. un rapport **validé et envoyé** sur une période ancienne (du début du chantier à J-14),
 *     validé par « Mamadou Camara », 1 envoi WhatsApp. Il est fait AVANT les notes : un
 *     bloquant ouvert entrerait sinon dans ce vieux rapport ;
 *  2. 3 sorties de stock récentes, dont 35 sacs de ciment sur les 7 derniers jours ;
 *  3. les 5 photos de `scripts/demo/photos/`, avec zones (« Façade », « Étage 1 », sans zone) ;
 *  4. 3 notes Travaux et 2 Bloquant, dont 1 levé.
 *
 * Le prochain rapport démarre donc à J-13 (lendemain du rapport validé) et contient tout
 * le journal récent : « Préparer le rapport » marche dès l'ouverture de la démo.
 *
 * Dates relatives au jour du lancement : `prise_le` est calculé par `jour(-N)`, pas lu dans
 * l'EXIF des fichiers (dont la date est figée), pour rester dans la période du prochain
 * rapport quel que soit le jour de la recette.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOSSIER_PHOTOS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'demo', 'photos');

/** Photos du seed : fichier, zone, décalage en jours (EXIF seulement), position fictive. */
export const PHOTOS_DEMO = [
  { fichier: '01-facade-date-position.jpg', zone: 'Façade', legende: 'Façade principale, enduit en cours', jours: -5, heure: '09:42:10', lat: 9.70831, lon: -13.38472 },
  { fichier: '02-ferraillage-date-position.jpg', zone: 'Étage 1', legende: 'Ferraillage de la dalle haute', jours: -4, heure: '11:05:33', lat: 9.71214, lon: -13.39021 },
  { fichier: '03-dalle-date-seule.jpg', zone: 'Étage 1', legende: 'Dalle coulée, cure en cours', jours: -3, heure: '15:20:00' },
  { fichier: '04-murs-sans-exif.jpg', zone: 'Façade', legende: 'Murs pignon montés' },
  { fichier: '05-vue-chantier-sans-exif.jpg', zone: null, legende: 'Vue générale du chantier' },
];

const NOTES_TRAVAUX = [
  { texte: 'Coulage de la dalle haute du 1er étage terminé', zone: 'Étage 1' },
  { texte: 'Pose des linteaux au-dessus des fenêtres de la façade', zone: 'Façade' },
  { texte: 'Nettoyage du chantier et rangement du dépôt', zone: null },
];

const NOTES_BLOQUANT = [
  { texte: 'Livraison de fer de 12 en retard : ferraillage des poteaux à l’arrêt', zone: 'Étage 1', lever: true },
  { texte: 'Pompe à eau en panne : arrosage de la dalle à la main', zone: null, lever: false },
];

/**
 * Remplit le lot 2. `publier(chemin, corps, methode?)` est l'appel API du seed (lève en cas
 * de refus) ; `jour(n)` donne la date `AAAA-MM-JJ` décalée de n jours.
 */
export async function remplirLot2({ publier, lire, jour, chantierId }) {
  const articles = await lire('/api/articles');
  const article = (debut) => {
    const trouve = articles.find((a) => a.nom.startsWith(debut));
    if (!trouve) throw new Error(`Article de démonstration introuvable : ${debut}`);
    return trouve.id;
  };

  /* 1. Rapport ancien, validé puis envoyé (avant les notes : voir l'en-tête). */
  const brouillon = await publier(`/api/chantiers/${chantierId}/rapports`, {});
  await publier(`/api/rapports/${brouillon.id}`, {
    au: jour(-14), avancement: 35, mot_du_chef: 'Fondations et élévation du rez-de-chaussée terminées.',
  }, 'PATCH');
  const ancien = await publier(`/api/rapports/${brouillon.id}/valider`, { valide_par: 'Mamadou Camara' });
  await publier(`/api/rapports/${ancien.id}/envois`, { canal: 'whatsapp', destinataire: 'Société Immobilière Kaba' });

  /* 2. Sorties de stock récentes : 20 + 15 = 35 sacs de ciment sur les 7 derniers jours. */
  const sorties = [
    { article_id: article('Ciment'), quantite: 20, date_mouvement: jour(-6), motif: 'Dalle haute étage 1' },
    { article_id: article('Fer à béton'), quantite: 30, date_mouvement: jour(-4), motif: 'Ferraillage étage 1' },
    { article_id: article('Ciment'), quantite: 15, date_mouvement: jour(-2), motif: 'Enduit de façade' },
  ];
  for (const sortie of sorties) {
    await publier('/api/stock/mouvements', { ...sortie, type: 'sortie', chantier_id: chantierId });
  }

  /* 3. Photos : la même image sert de vignette (pas de canvas côté serveur). */
  for (const [i, photo] of PHOTOS_DEMO.entries()) {
    const image = fs.readFileSync(path.join(DOSSIER_PHOTOS, photo.fichier)).toString('base64');
    await publier(`/api/chantiers/${chantierId}/photos`, {
      cle: `demo-lot2-photo-${i + 1}`,
      image,
      vignette: image,
      zone: photo.zone ?? undefined,
      legende: photo.legende,
      prise_le: photo.jours === undefined ? undefined : `${jour(photo.jours)}T${photo.heure}`,
      lat: photo.lat,
      lon: photo.lon,
    });
  }

  /* 4. Notes : 3 Travaux, 2 Bloquant dont 1 levé. */
  for (const [i, note] of NOTES_TRAVAUX.entries()) {
    await publier(`/api/chantiers/${chantierId}/notes`, { cle: `demo-lot2-travaux-${i + 1}`, type: 'travaux', texte: note.texte, zone: note.zone ?? undefined });
  }
  let leves = 0;
  for (const [i, note] of NOTES_BLOQUANT.entries()) {
    const cree = await publier(`/api/chantiers/${chantierId}/notes`, { cle: `demo-lot2-bloquant-${i + 1}`, type: 'blocage', texte: note.texte, zone: note.zone ?? undefined });
    if (note.lever) {
      await publier(`/api/notes/${cree.id}/lever`, {});
      leves += 1;
    }
  }

  return {
    rapport_valide: `${ancien.numero} (du ${ancien.du} au ${ancien.au}, validé par ${ancien.valide_par}, 1 envoi WhatsApp)`,
    journal: `${PHOTOS_DEMO.length} photos, ${NOTES_TRAVAUX.length} notes Travaux, ${NOTES_BLOQUANT.length} Bloquant (${leves} levé)`,
    sorties_recentes: sorties.length,
  };
}
