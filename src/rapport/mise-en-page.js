import { DocumentPdf, HAUTEUR_PAGE, couperLignes, largeurTexte } from './pdf.js';

/**
 * Mise en page du PDF d'un rapport validé (H12, E6 + E9).
 *
 * `pdfDuRapport(contenu, rapport, lireImage)` → `Buffer` :
 * - `contenu` : l'objet figé monté par `monterRapport` (H11) ;
 * - `rapport` : `{ numero, valide_par, valide_le }` ;
 * - `lireImage(photoId)` : octets JPEG de la photo (ou `null`).
 * Fonction pure côté données : aucune lecture de base ici.
 */

const MARGE = 50;
const LARGEUR_UTILE = 595 - 2 * MARGE;
const BAS_UTILE = HAUTEUR_PAGE - 60; // au-delà : zone du pied de page
const LARGEUR_PHOTO = 240;
const HAUTEUR_PHOTO_MAX = 300;
const ECART_PHOTOS = LARGEUR_UTILE - 2 * LARGEUR_PHOTO;
const GRIS = [0.4, 0.4, 0.4];
const BLEU = [0.12, 0.33, 0.6];

const deux = (n) => String(n).padStart(2, '0');

/** Instant (ms, heure du serveur) → « 07/12/2026 à 18h05 ». */
export function formaterInstant(ms) {
  const d = new Date(ms);
  return `${deux(d.getDate())}/${deux(d.getMonth() + 1)}/${d.getFullYear()} à ${deux(d.getHours())}h${deux(d.getMinutes())}`;
}

/** « 2026-12-05 » → « 05/12/2026 ». */
export function formaterJour(jour) {
  const [a, m, j] = String(jour).slice(0, 10).split('-');
  return `${j}/${m}/${a}`;
}

/**
 * Date ISO d'un élément → « 05/12/2026 à 14h32 ». Une date EXIF (sans fuseau)
 * est affichée telle qu'écrite par le téléphone ; une date serveur (`…Z`) est
 * ramenée à l'heure du serveur.
 */
export function formaterDateElement(iso) {
  const texte = String(iso ?? '');
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(texte)) return formaterInstant(Date.parse(texte));
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(texte);
  if (!m) return texte;
  return m[4] ? `${m[3]}/${m[2]}/${m[1]} à ${m[4]}h${m[5]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

/** Curseur de mise en page : page courante et position verticale (depuis le haut). */
class Curseur {
  constructor(doc) {
    this.doc = doc;
    this.nouvellePage();
  }

  nouvellePage() {
    this.page = this.doc.ajouterPage();
    this.y = MARGE;
  }

  /** Garantit `hauteur` pt libres sur la page, sinon passe à la suivante. */
  besoin(hauteur) {
    if (this.y + hauteur > BAS_UTILE && this.y > MARGE) this.nouvellePage();
  }

  /** Paragraphe coupé au mot ; saut de page entre deux lignes si nécessaire. */
  paragraphe(texte, { taille = 10, gras = false, couleur, retrait = 0, apres = 4 } = {}) {
    const interligne = taille * 1.35;
    for (const ligne of couperLignes(texte, LARGEUR_UTILE - retrait, taille, gras)) {
      this.besoin(interligne);
      this.y += interligne;
      this.doc.texte(this.page, MARGE + retrait, this.y - taille * 0.3, ligne, { taille, gras, couleur });
    }
    this.y += apres;
  }

  /** Titre de section, jamais seul en bas de page. */
  titre(texte) {
    this.besoin(60);
    this.y += 10;
    this.paragraphe(texte, { taille: 14, gras: true, couleur: BLEU, apres: 6 });
  }

  /** Puce « • texte ». */
  puce(texte) {
    this.paragraphe(`• ${texte}`, { retrait: 8, apres: 2 });
  }
}

/** Avancement : pourcentage, barre, mot du chef. */
function avancement(c, { pourcentage, mot_du_chef: motDuChef }) {
  c.titre('Avancement');
  if (pourcentage === null || pourcentage === undefined) {
    c.paragraphe('Avancement non renseigné');
  } else {
    c.paragraphe(`${pourcentage} %`, { taille: 12, gras: true });
    c.besoin(16);
    c.doc.rectangle(c.page, MARGE, c.y, LARGEUR_UTILE, 10, [0.88, 0.88, 0.88]);
    if (pourcentage > 0) c.doc.rectangle(c.page, MARGE, c.y, (LARGEUR_UTILE * pourcentage) / 100, 10, BLEU);
    c.y += 16;
  }
  if (motDuChef) {
    c.paragraphe('Mot du chef', { gras: true, apres: 0 });
    c.paragraphe(`« ${motDuChef} »`);
  }
}

/** Lignes de légende d'une photo (légende, date + source, position). */
function legendePhoto(photo) {
  const lignes = [];
  if (photo.legende) {
    for (const l of couperLignes(photo.legende, LARGEUR_PHOTO, 9, true)) lignes.push({ texte: l, gras: true });
  }
  const source = photo.source_date === 'photo' ? 'date de la photo' : "date d'ajout";
  lignes.push({ texte: `${formaterDateElement(photo.date)} · ${source}`, couleur: GRIS });
  if (photo.lat !== null && photo.lat !== undefined && photo.lon !== null && photo.lon !== undefined) {
    lignes.push({ texte: `Position : ${Number(photo.lat).toFixed(5)}, ${Number(photo.lon).toFixed(5)}`, couleur: GRIS });
  }
  return lignes;
}

/** Prépare une photo : image enregistrée et taille affichée (proportions gardées). */
function preparerPhoto(doc, photo, lireImage) {
  const octets = lireImage(photo.photo_id);
  const image = octets ? doc.ajouterImage(octets) : null;
  let largeur = LARGEUR_PHOTO;
  let hauteur = 120;
  if (image) {
    const echelle = Math.min(LARGEUR_PHOTO / image.largeur, HAUTEUR_PHOTO_MAX / image.hauteur);
    largeur = image.largeur * echelle;
    hauteur = image.hauteur * echelle;
  }
  const lignes = legendePhoto(photo);
  return { image, largeur, hauteur, lignes, total: hauteur + 6 + lignes.length * 12 };
}

/** Dessine une photo préparée en colonne `x`, à partir de `y`. */
function dessinerPhoto(c, p, x, y) {
  if (p.image) {
    c.doc.dessinerImage(c.page, p.image, x, y, p.largeur, p.hauteur);
  } else {
    c.doc.rectangle(c.page, x, y, p.largeur, p.hauteur, [0.9, 0.9, 0.9]);
    c.doc.texte(c.page, x + 8, y + p.hauteur / 2, 'Photo illisible', { taille: 9, couleur: GRIS });
  }
  let ligneY = y + p.hauteur + 6;
  for (const l of p.lignes) {
    ligneY += 12;
    c.doc.texte(c.page, x, ligneY - 3, l.texte, { taille: 9, gras: Boolean(l.gras), couleur: l.couleur });
  }
}

/** Photos par zone, deux par ligne ; une rangée n'est jamais coupée. */
function photos(c, photosParZone, lireImage) {
  if (photosParZone.length === 0) {
    c.titre('Photos');
    c.paragraphe('Aucune photo sur la période');
    return;
  }
  const zones = photosParZone.map(({ zone, photos: liste }) => {
    const preparees = liste.map((p) => preparerPhoto(c.doc, p, lireImage));
    const rangees = [];
    for (let i = 0; i < preparees.length; i += 2) rangees.push(preparees.slice(i, i + 2));
    return { zone, rangees, entree: 24 + Math.max(...rangees[0].map((p) => p.total)) };
  });
  c.besoin(40 + zones[0].entree); // le titre « Photos » n'est jamais seul en bas de page
  c.titre('Photos');
  for (const { zone, rangees, entree } of zones) {
    c.besoin(entree);
    c.paragraphe(zone, { taille: 11, gras: true, apres: 6 });
    for (const rangee of rangees) {
      const hauteur = Math.max(...rangee.map((p) => p.total)) + 14;
      c.besoin(hauteur);
      rangee.forEach((p, i) => dessinerPhoto(c, p, MARGE + i * (LARGEUR_PHOTO + ECART_PHOTOS), c.y));
      c.y += hauteur;
    }
  }
}

/** Pied de page « RAP-… — validé par … le … — page n/N » sur chaque page. */
function piedsDePage(doc, rapport) {
  const total = doc.pages.length;
  doc.pages.forEach((page, i) => {
    const texte = `${rapport.numero} — validé par ${rapport.valide_par} le ${formaterInstant(rapport.valide_le)} — page ${i + 1}/${total}`;
    const x = Math.max(MARGE, (595 - largeurTexte(texte, 8)) / 2);
    doc.rectangle(page, MARGE, HAUTEUR_PAGE - 42, LARGEUR_UTILE, 0.5, [0.75, 0.75, 0.75]);
    doc.texte(page, x, HAUTEUR_PAGE - 28, texte, { taille: 8, couleur: GRIS });
  });
}

/** Fabrique le PDF du rapport validé. */
export function pdfDuRapport(contenu, rapport, lireImage) {
  const doc = new DocumentPdf();
  const c = new Curseur(doc);
  const { entete } = contenu;

  // 1. En-tête.
  c.paragraphe(entete.titre || 'Rapport de chantier', { taille: 20, gras: true, couleur: BLEU, apres: 0 });
  c.paragraphe(rapport.numero, { taille: 12, gras: true, couleur: GRIS, apres: 8 });
  c.paragraphe(`Chantier : ${entete.chantier}`, { apres: 1 });
  if (entete.lieu) c.paragraphe(`Lieu : ${entete.lieu}`, { apres: 1 });
  if (entete.client) c.paragraphe(`Client : ${entete.client}`, { apres: 1 });
  c.paragraphe(`Période : du ${formaterJour(entete.du)} au ${formaterJour(entete.au)}`);

  // 2. Avancement.
  avancement(c, contenu.avancement);

  // 3. Travaux réalisés.
  c.titre('Travaux réalisés');
  if (contenu.travaux.length === 0) c.paragraphe('Aucun travail noté sur la période');
  for (const t of contenu.travaux) {
    c.puce(`${formaterDateElement(t.date)}${t.zone ? ` — ${t.zone}` : ''} : ${t.texte}`);
  }

  // 4. Points bloquants.
  c.titre('Points bloquants');
  if (contenu.bloquants.length === 0) c.paragraphe('Aucun point bloquant');
  for (const b of contenu.bloquants) {
    const etat = b.levee_le ? `levé le ${formaterDateElement(b.levee_le)}` : 'toujours ouvert';
    c.puce(`${b.texte}${b.zone ? ` (${b.zone})` : ''} — signalé le ${formaterDateElement(b.signale_le)}, ${etat}`);
  }

  // 5. Matériaux utilisés.
  c.titre('Matériaux utilisés');
  if (contenu.materiaux.length === 0) c.paragraphe('Aucune sortie de stock enregistrée sur la période');
  for (const m of contenu.materiaux) c.puce(`${m.article} — ${m.quantite} ${m.unite}`);

  // 6. Photos.
  photos(c, contenu.photos_par_zone, lireImage);

  // Mention finale.
  c.y += 10;
  c.paragraphe(
    `Document validé le ${formaterInstant(rapport.valide_le)}. Pour vérifier qu'il n'a pas été modifié, `
    + "demandez à l'émetteur de le passer dans « Vérifier un PDF ».",
    { taille: 9, couleur: GRIS },
  );

  piedsDePage(doc, rapport);
  return doc.enOctets();
}
