/**
 * Montage du contenu d'un rapport de chantier selon le gabarit fixe (E6).
 *
 * Fonction pure : aucune lecture de base de données. Elle reçoit le chantier,
 * le client, les photos, les notes et les sorties de stock déjà lus par le
 * routeur, et renvoie l'objet `contenu` — sans BLOB — qui sera montré à
 * l'écran, figé à la validation et rendu en PDF (H12).
 *
 * Date d'un élément pour la période = jour de sa date effective (H9) :
 * - photo  : `prise_le` si `source_date === 'photo'`, sinon l'heure d'ajout ;
 * - note   : l'heure d'ajout (le serveur).
 */

/** Jour (AAAA-MM-JJ) de la date effective d'une photo. */
export function jourEffectifPhoto(photo) {
  if (photo.source_date === 'photo' && photo.prise_le) return photo.prise_le.slice(0, 10);
  return new Date(photo.ajoutee_le).toISOString().slice(0, 10);
}

/** Date effective complète (ISO) d'une photo, pour l'affichage. */
export function dateEffectivePhoto(photo) {
  if (photo.source_date === 'photo' && photo.prise_le) return photo.prise_le;
  return new Date(photo.ajoutee_le).toISOString();
}

/** Jour (AAAA-MM-JJ) de la date effective d'une note. */
export function jourEffectifNote(note) {
  return new Date(note.ajoutee_le).toISOString().slice(0, 10);
}

/** Date effective complète (ISO) d'une note, pour l'affichage. */
export function dateEffectiveNote(note) {
  return new Date(note.ajoutee_le).toISOString();
}

/** Clé de tri d'une photo : date effective en millisecondes, sinon l'ajout. */
function triPhoto(photo) {
  const brut = photo.source_date === 'photo' && photo.prise_le ? Date.parse(photo.prise_le) : photo.ajoutee_le;
  return Number.isNaN(brut) ? photo.ajoutee_le : brut;
}

/** Vrai si un bloquant figure dans le rapport : ouvert à `au`, ou levé dans la période. */
function bloquantRetenu(note, du, au) {
  if (note.levee_le === null) return true;
  const jourLevee = new Date(note.levee_le).toISOString().slice(0, 10);
  return du <= jourLevee && jourLevee <= au;
}

/** Clé de tri d'une zone, insensible aux accents et à la casse. */
function cleZone(zone) {
  return zone.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Vrai si l'élément `genre:id` est exclu du rapport. */
function exclu(exclusions, genre, id) {
  return exclusions.includes(`${genre}:${id}`);
}

/**
 * Monte le contenu d'un rapport. `exclusions` est un tableau de chaînes
 * `"photo:<id>"` / `"note:<id>"` (format E6).
 */
export function monterRapport({
  chantier, client, photos, notes, sorties, du, au, exclusions, avancement, mot_du_chef,
}) {
  const listeExclusions = Array.isArray(exclusions) ? exclusions : [];

  // Travaux réalisés : notes Travaux de la période, du plus ancien au plus récent.
  const travaux = notes
    .filter((n) => {
      if (n.type !== 'travaux') return false;
      const jour = jourEffectifNote(n);
      return jour >= du && jour <= au && !exclu(listeExclusions, 'note', n.id);
    })
    .sort((a, b) => a.ajoutee_le - b.ajoutee_le)
    .map((n) => ({ note_id: n.id, texte: n.texte, zone: n.zone ?? null, date: dateEffectiveNote(n) }));

  // Points bloquants : ouverts à `au` (quelle que soit leur date) ou levés dans la période.
  const bloquants = notes
    .filter((n) => n.type === 'blocage' && bloquantRetenu(n, du, au) && !exclu(listeExclusions, 'note', n.id))
    .sort((a, b) => a.ajoutee_le - b.ajoutee_le)
    .map((n) => ({
      note_id: n.id,
      texte: n.texte,
      zone: n.zone ?? null,
      signale_le: dateEffectiveNote(n),
      levee_le: n.levee_le === null ? null : new Date(n.levee_le).toISOString(),
    }));

  // Photos : jamais retirées, de la période, non exclues, ordre chronologique.
  const photosIncluses = photos
    .filter((p) => {
      if (p.retiree_le !== null) return false;
      const jour = jourEffectifPhoto(p);
      return jour >= du && jour <= au && !exclu(listeExclusions, 'photo', p.id);
    })
    .sort((a, b) => triPhoto(a) - triPhoto(b) || a.id - b.id);

  // Regroupement par zone, alphabétique insensible aux accents/majuscules, « Sans zone » en dernier.
  const parZone = new Map();
  for (const p of photosIncluses) {
    const zone = p.zone ?? 'Sans zone';
    if (!parZone.has(zone)) parZone.set(zone, []);
    parZone.get(zone).push(p);
  }
  const photosParZone = [...parZone.entries()]
    .sort(([z1], [z2]) => {
      if (z1 === 'Sans zone') return 1;
      if (z2 === 'Sans zone') return -1;
      return cleZone(z1).localeCompare(cleZone(z2));
    })
    .map(([zone, liste]) => ({
      zone,
      photos: liste.map((p) => ({
        photo_id: p.id,
        legende: p.legende ?? null,
        date: dateEffectivePhoto(p),
        source_date: p.source_date,
        lat: p.lat ?? null,
        lon: p.lon ?? null,
      })),
    }));

  // Matériaux : sorties additionnées par article, triées par nom (D26).
  const parArticle = new Map();
  for (const s of sorties) {
    if (!parArticle.has(s.article)) parArticle.set(s.article, { article: s.article, unite: s.unite, quantite: 0 });
    parArticle.get(s.article).quantite += s.quantite;
  }
  const materiaux = [...parArticle.values()].sort((a, b) => a.article.localeCompare(b.article));

  return {
    entete: {
      titre: 'Rapport de chantier',
      chantier: chantier.nom,
      lieu: chantier.lieu ?? null,
      client: client ? client.nom : null,
      du,
      au,
    },
    avancement: {
      pourcentage: avancement ?? null,
      mot_du_chef: mot_du_chef ?? null,
    },
    travaux,
    bloquants,
    materiaux,
    photos_par_zone: photosParZone,
    compte: {
      photos: photosIncluses.length,
      notes: travaux.length + bloquants.length,
    },
  };
}
