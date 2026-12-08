import { dimensionsJpeg } from '../../public/exif.js';

/**
 * Petit écrivain PDF 1.4 sans dépendance (H12, D18).
 *
 * - Pages A4 (595 × 842 pt). Les coordonnées de l'API se comptent **depuis le
 *   haut** de la page (plus naturel pour une mise en page qui descend) ; la
 *   conversion vers le repère PDF (origine en bas) est faite ici.
 * - Texte en Helvetica / Helvetica-Bold (polices standard, non embarquées,
 *   `/WinAnsiEncoding`) ; les chaînes sont converties en octets WinAnsi.
 * - Images JPEG intégrées telles quelles (`/DCTDecode`).
 * - Sortie déterministe : ni date de création, ni `/ID` — même contenu, mêmes octets.
 */

export const LARGEUR_PAGE = 595;
export const HAUTEUR_PAGE = 842;

/** Caractères de WinAnsi hors Latin-1 (plage 0x80–0x9F). */
const WINANSI_EXTRA = new Map([
  ['€', 0x80], ['‚', 0x82], ['ƒ', 0x83], ['„', 0x84], ['…', 0x85], ['†', 0x86], ['‡', 0x87],
  ['ˆ', 0x88], ['‰', 0x89], ['Š', 0x8a], ['‹', 0x8b], ['Œ', 0x8c], ['Ž', 0x8e], ['‘', 0x91],
  ['’', 0x92], ['“', 0x93], ['”', 0x94], ['•', 0x95], ['–', 0x96], ['—', 0x97], ['˜', 0x98],
  ['™', 0x99], ['š', 0x9a], ['›', 0x9b], ['œ', 0x9c], ['ž', 0x9e], ['Ÿ', 0x9f],
]);

/**
 * Convertit une chaîne en octets WinAnsi. Tout caractère absent de WinAnsi
 * (émoji, alphabet non latin, caractère de contrôle) devient « ? ».
 */
export function versWinAnsi(texte) {
  const octets = [];
  for (const car of String(texte ?? '').normalize('NFC')) {
    const code = car.codePointAt(0);
    if (code >= 0x20 && code <= 0x7e) octets.push(code);
    else if (code >= 0xa0 && code <= 0xff) octets.push(code);
    else if (WINANSI_EXTRA.has(car)) octets.push(WINANSI_EXTRA.get(car));
    else octets.push(0x3f);
  }
  return Buffer.from(octets);
}

/* Largeurs Helvetica (1/1000 d'em), caractères ASCII 32 → 126. */
const LARGEURS_NORMAL = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const LARGEURS_GRAS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** Lettre de base d'un octet accentué WinAnsi (même largeur que la lettre nue). */
const BASE_ACCENTUEE = {
  A: [0xc0, 0xc5], C: [0xc7, 0xc7], E: [0xc8, 0xcb], N: [0xd1, 0xd1], O: [0xd2, 0xd6],
  U: [0xd9, 0xdc], Y: [0xdd, 0xdd], a: [0xe0, 0xe5], c: [0xe7, 0xe7], e: [0xe8, 0xeb],
  n: [0xf1, 0xf1], o: [0xf2, 0xf6], u: [0xf9, 0xfc], y: [0xfd, 0xfd],
};

/** Largeurs particulières (octets WinAnsi ≥ 0x80) : [normal, gras]. */
const LARGEURS_SPECIALES = new Map([
  [0x80, [556, 556]], [0x85, [1000, 1000]], [0x8c, [1000, 1000]], [0x91, [222, 278]],
  [0x92, [222, 278]], [0x93, [333, 500]], [0x94, [333, 500]], [0x95, [350, 350]],
  [0x96, [556, 556]], [0x97, [1000, 1000]], [0x9c, [944, 944]], [0xa0, [278, 278]],
  [0xab, [556, 556]], [0xbb, [556, 556]], [0xb0, [400, 400]], [0xd7, [584, 584]],
  [0xff, [500, 556]], [0xcc, [278, 278]], [0xcd, [278, 278]], [0xce, [278, 278]],
  [0xcf, [278, 278]], [0xec, [278, 278]], [0xed, [278, 278]], [0xee, [278, 278]], [0xef, [278, 278]],
]);

/** Largeur (1/1000 d'em) d'un octet WinAnsi. */
function largeurOctet(octet, gras) {
  const table = gras ? LARGEURS_GRAS : LARGEURS_NORMAL;
  if (octet >= 0x20 && octet <= 0x7e) return table[octet - 0x20];
  const speciale = LARGEURS_SPECIALES.get(octet);
  if (speciale) return speciale[gras ? 1 : 0];
  for (const [lettre, [debut, fin]] of Object.entries(BASE_ACCENTUEE)) {
    if (octet >= debut && octet <= fin) return table[lettre.charCodeAt(0) - 0x20];
  }
  return 556;
}

/** Largeur en points d'un texte en Helvetica (ou Helvetica-Bold) à la taille donnée. */
export function largeurTexte(texte, taille, gras = false) {
  let total = 0;
  for (const octet of versWinAnsi(texte)) total += largeurOctet(octet, gras);
  return (total * taille) / 1000;
}

/**
 * Coupe un texte en lignes de largeur ≤ `largeurMax`, au mot. Les retours à la
 * ligne du texte sont respectés ; un mot plus long qu'une ligne est coupé net.
 */
export function couperLignes(texte, largeurMax, taille, gras = false) {
  const lignes = [];
  for (const paragraphe of String(texte ?? '').split(/\r?\n/)) {
    let courante = '';
    for (const mot of paragraphe.split(/\s+/).filter(Boolean)) {
      const essai = courante ? `${courante} ${mot}` : mot;
      if (largeurTexte(essai, taille, gras) <= largeurMax) {
        courante = essai;
        continue;
      }
      if (courante) lignes.push(courante);
      let reste = mot;
      while (largeurTexte(reste, taille, gras) > largeurMax && reste.length > 1) {
        let n = reste.length - 1;
        while (n > 1 && largeurTexte(reste.slice(0, n), taille, gras) > largeurMax) n -= 1;
        lignes.push(reste.slice(0, n));
        reste = reste.slice(n);
      }
      courante = reste;
    }
    lignes.push(courante);
  }
  return lignes;
}

/** Chaîne littérale PDF « (…) » à partir d'octets WinAnsi, `(`, `)` et `\` échappés. */
function litteral(octets) {
  let s = '(';
  for (const o of octets) {
    if (o === 0x28 || o === 0x29 || o === 0x5c) s += `\\${String.fromCharCode(o)}`;
    else s += String.fromCharCode(o);
  }
  return `${s})`;
}

/** Nombre court et stable pour le flux de contenu. */
function nb(valeur) {
  return String(Math.round(valeur * 100) / 100);
}

/** Couleur RGB 0–1 → opérateur. */
function couleurRemplissage([r, g, b]) {
  return `${nb(r)} ${nb(g)} ${nb(b)} rg`;
}

/** Document PDF en construction. */
export class DocumentPdf {
  constructor() {
    this.pages = [];
    this.images = [];
  }

  /** Ajoute une page vierge et la renvoie. */
  ajouterPage() {
    const page = { ops: [], images: new Set() };
    this.pages.push(page);
    return page;
  }

  /** Texte d'une ligne, ligne de base à `y` pt depuis le haut. */
  texte(page, x, y, texte, { taille = 10, gras = false, couleur = [0, 0, 0] } = {}) {
    page.ops.push(
      `BT ${couleurRemplissage(couleur)} /${gras ? 'F2' : 'F1'} ${nb(taille)} Tf `
      + `${nb(x)} ${nb(HAUTEUR_PAGE - y)} Td ${litteral(versWinAnsi(texte))} Tj ET`,
    );
  }

  /** Rectangle plein, coin haut-gauche (`x`, `y`) depuis le haut. */
  rectangle(page, x, y, largeur, hauteur, couleur = [0, 0, 0]) {
    page.ops.push(`${couleurRemplissage(couleur)} ${nb(x)} ${nb(HAUTEUR_PAGE - y - hauteur)} ${nb(largeur)} ${nb(hauteur)} re f`);
  }

  /**
   * Enregistre un JPEG (intégré tel quel). Renvoie `{ nom, largeur, hauteur }`,
   * ou `null` si les octets ne sont pas un JPEG lisible.
   */
  ajouterImage(octets) {
    const dims = dimensionsJpeg(octets);
    if (!dims) return null;
    const espace = dims.composantes === 1 ? '/DeviceGray' : (dims.composantes === 4 ? '/DeviceCMYK' : '/DeviceRGB');
    const image = { nom: `Im${this.images.length + 1}`, octets: Buffer.from(octets), espace, ...dims };
    this.images.push(image);
    return image;
  }

  /** Place une image enregistrée, coin haut-gauche (`x`, `y`) depuis le haut. */
  dessinerImage(page, image, x, y, largeur, hauteur) {
    page.images.add(image);
    page.ops.push(`q ${nb(largeur)} 0 0 ${nb(hauteur)} ${nb(x)} ${nb(HAUTEUR_PAGE - y - hauteur)} cm /${image.nom} Do Q`);
  }

  /** Sérialise le document : objets, table `xref`, `trailer`. */
  enOctets() {
    const objets = []; // objets[i] = Buffer du corps de l'objet i+1
    const reserver = () => objets.push(null);
    reserver(); // 1 : catalogue
    reserver(); // 2 : arbre des pages
    objets.push(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', 'latin1'));
    objets.push(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>', 'latin1'));
    const numeroImage = new Map();
    for (const image of this.images) {
      const entete = `<< /Type /XObject /Subtype /Image /Width ${image.largeur} /Height ${image.hauteur} `
        + `/ColorSpace ${image.espace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.octets.length} >>\nstream\n`;
      objets.push(Buffer.concat([Buffer.from(entete, 'latin1'), image.octets, Buffer.from('\nendstream', 'latin1')]));
      numeroImage.set(image, objets.length);
    }
    const kids = [];
    for (const page of this.pages) {
      const flux = Buffer.from(page.ops.join('\n'), 'latin1');
      objets.push(Buffer.concat([
        Buffer.from(`<< /Length ${flux.length} >>\nstream\n`, 'latin1'), flux, Buffer.from('\nendstream', 'latin1'),
      ]));
      const contenu = objets.length;
      const xobjets = [...page.images].map((im) => `/${im.nom} ${numeroImage.get(im)} 0 R`).join(' ');
      objets.push(Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${LARGEUR_PAGE} ${HAUTEUR_PAGE}] `
        + `/Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjets ? ` /XObject << ${xobjets} >>` : ''} >> `
        + `/Contents ${contenu} 0 R >>`,
        'latin1',
      ));
      kids.push(`${objets.length} 0 R`);
    }
    objets[0] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1');
    objets[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${this.pages.length} >>`, 'latin1');

    const morceaux = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let position = morceaux[0].length;
    const decalages = [];
    objets.forEach((corps, i) => {
      const bloc = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), corps, Buffer.from('\nendobj\n', 'latin1')]);
      decalages.push(position);
      morceaux.push(bloc);
      position += bloc.length;
    });
    const xref = [`xref\n0 ${objets.length + 1}\n`, '0000000000 65535 f \n'];
    for (const d of decalages) xref.push(`${String(d).padStart(10, '0')} 00000 n \n`);
    xref.push(`trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF`);
    morceaux.push(Buffer.from(xref.join(''), 'latin1'));
    return Buffer.concat(morceaux);
  }
}
