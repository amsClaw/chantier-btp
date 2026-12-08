/**
 * Lecture EXIF d'un JPEG, en JavaScript pur.
 *
 * Module ES sans aucune API du DOM ni de Node : importable tel quel par le
 * navigateur (H10) comme par `node --test`. Aucune fonction ne lève jamais :
 * un fichier qui n'est pas un JPEG, tronqué ou corrompu renvoie des valeurs
 * nulles plutôt qu'une exception.
 *
 * Contrat public :
 *   lireExif(octets)        → { prise_le: 'AAAA-MM-JJTHH:MM:SS'|null, lat, lon }
 *   dimensionsJpeg(octets)  → { largeur, hauteur, composantes } | null
 *   datePlausible(priseLe, recuLe) → boolean
 */

/** Borne de lecture : l'EXIF vit dans les premiers octets d'un JPEG. */
const TAILLE_LECTURE = 128 * 1024;

/** Seuil bas de plausibilité d'une date EXIF (D5). */
const SEUIL_PLAUSIBLE = Date.parse('2000-01-01T00:00:00');

/** « Exif\0\0 » : signature du payload d'un segment APP1 Exif. */
const SIGNATURE_EXIF = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];

/** Normalise l'entrée en Uint8Array (tronquée à `TAILLE_LECTURE`), sinon null. */
function versOctets(octets) {
  if (octets instanceof ArrayBuffer) {
    return new Uint8Array(octets, 0, Math.min(octets.byteLength, TAILLE_LECTURE));
  }
  if (ArrayBuffer.isView(octets)) {
    return new Uint8Array(
      octets.buffer,
      octets.byteOffset,
      Math.min(octets.byteLength, TAILLE_LECTURE),
    );
  }
  return null;
}

/**
 * Lit la date de prise de vue et la position GPS d'un JPEG à partir de son
 * segment APP1 « Exif ». Ne lève jamais.
 */
export function lireExif(octets) {
  try {
    const u8 = versOctets(octets);
    if (!u8 || u8.length < 4 || u8[0] !== 0xff || u8[1] !== 0xd8) {
      return { prise_le: null, lat: null, lon: null };
    }
    const vue = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    return parcourirSegments(u8, vue);
  } catch {
    return { prise_le: null, lat: null, lon: null };
  }
}

/**
 * Lit la largeur, la hauteur et le nombre de composantes d'un JPEG via son
 * marqueur SOF0 (baseline) ou SOF2 (progressif). `null` si absent ou invalide.
 */
export function dimensionsJpeg(octets) {
  try {
    const u8 = versOctets(octets);
    if (!u8 || u8.length < 4 || u8[0] !== 0xff || u8[1] !== 0xd8) return null;

    let offset = 2;
    while (offset + 4 <= u8.length) {
      if (u8[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marqueur = u8[offset + 1];
      if (marqueur === 0xff) {
        offset += 1;
        continue;
      }
      if (marqueur === 0xd9 || marqueur === 0xda) break;
      if (marqueur >= 0xd0 && marqueur <= 0xd7) break;
      if (marqueur === 0x01) break;

      const taille = (u8[offset + 2] << 8) | u8[offset + 3];
      if (taille < 2 || offset + 2 + taille > u8.length) break;

      if (marqueur === 0xc0 || marqueur === 0xc2) {
        if (taille < 8) return null;
        const hauteur = (u8[offset + 5] << 8) | u8[offset + 6];
        const largeur = (u8[offset + 7] << 8) | u8[offset + 8];
        const composantes = u8[offset + 9];
        if (largeur > 0 && hauteur > 0) return { largeur, hauteur, composantes };
        return null;
      }
      offset += 2 + taille;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Vrai si `priseLe` (chaîne `AAAA-MM-JJTHH:MM:SS`) est une date de prise de vue
 * utilisable : postérieure au 01/01/2000 et pas plus de 24 h après `recuLe`
 * (décision D5).
 */
export function datePlausible(priseLe, recuLe) {
  const t = Date.parse(priseLe);
  if (Number.isNaN(t)) return false;
  if (t < SEUIL_PLAUSIBLE) return false;
  return t <= recuLe + 24 * 60 * 60 * 1000;
}

/** Parcourt les segments JPEG jusqu'à l'APP1 « Exif » et en extrait les valeurs. */
function parcourirSegments(u8, vue) {
  let offset = 2;
  while (offset + 4 <= u8.length) {
    if (u8[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marqueur = u8[offset + 1];
    if (marqueur === 0xff) {
      offset += 1;
      continue;
    }
    if (marqueur === 0xd8 || marqueur === 0xd9 || marqueur === 0xda) break;
    if (marqueur >= 0xd0 && marqueur <= 0xd7) break;

    const taille = (u8[offset + 2] << 8) | u8[offset + 3];
    if (taille < 2 || offset + 2 + taille > u8.length) break;

    if (marqueur === 0xe1) {
      const exif = lireApp1(u8, vue, offset + 4, taille - 2);
      if (exif !== null) return exif;
    }
    offset += 2 + taille;
  }
  return { prise_le: null, lat: null, lon: null };
}

/** Analyse un payload APP1 : null s'il ne commence pas par « Exif\0\0 ». */
function lireApp1(u8, vue, debut, longueur) {
  if (longueur < SIGNATURE_EXIF.length) return null;
  for (let i = 0; i < SIGNATURE_EXIF.length; i += 1) {
    if (u8[debut + i] !== SIGNATURE_EXIF[i]) return null;
  }
  return parserTiff(vue, debut + SIGNATURE_EXIF.length);
}

/** Analyse un en-tête TIFF (petit ou gros boutiste) et ses IFD. */
function parserTiff(vue, tiff) {
  if (tiff + 8 > vue.byteLength) return { prise_le: null, lat: null, lon: null };

  const ordre = vue.getUint16(tiff, false);
  let petit;
  if (ordre === 0x4949) petit = true; // 'II'
  else if (ordre === 0x4d4d) petit = false; // 'MM'
  else return { prise_le: null, lat: null, lon: null };

  if (vue.getUint16(tiff + 2, petit) !== 42) return { prise_le: null, lat: null, lon: null };

  const ifd0 = lireIfd(vue, tiff + vue.getUint32(tiff + 4, petit), petit);

  let priseLe = null;
  const pointeurExif = ifd0.get(0x8769);
  if (pointeurExif && pointeurExif.type === 4) {
    const ifdExif = lireIfd(vue, tiff + vue.getUint32(pointeurExif.valeurOffset, petit), petit);
    priseLe =
      normaliserDate(lireAscii(vue, tiff, ifdExif, 0x9003, petit)) ??
      normaliserDate(lireAscii(vue, tiff, ifdExif, 0x9004, petit));
  }

  let lat = null;
  let lon = null;
  const pointeurGps = ifd0.get(0x8825);
  if (pointeurGps && pointeurGps.type === 4) {
    const ifdGps = lireIfd(vue, tiff + vue.getUint32(pointeurGps.valeurOffset, petit), petit);
    const refLat = lireAscii(vue, tiff, ifdGps, 0x0001, petit);
    const ratLat = lireRationnels(vue, tiff, ifdGps, 0x0002, petit);
    const refLon = lireAscii(vue, tiff, ifdGps, 0x0003, petit);
    const ratLon = lireRationnels(vue, tiff, ifdGps, 0x0004, petit);
    if (ratLat) {
      lat = Math.round(degresDecimaux(ratLat) * 100000) / 100000;
      if (refLat === 'S') lat = -lat;
    }
    if (ratLon) {
      lon = Math.round(degresDecimaux(ratLon) * 100000) / 100000;
      if (refLon === 'W') lon = -lon;
    }
  }

  return { prise_le: priseLe, lat, lon };
}

/** Lit une IFD et renvoie une Map tag → { type, count, valeurOffset }. */
function lireIfd(vue, ifd, petit) {
  const entrees = new Map();
  if (ifd + 2 > vue.byteLength) return entrees;
  const n = vue.getUint16(ifd, petit);
  for (let i = 0; i < n; i += 1) {
    const pos = ifd + 2 + i * 12;
    if (pos + 12 > vue.byteLength) break;
    entrees.set(vue.getUint16(pos, petit), {
      type: vue.getUint16(pos + 2, petit),
      count: vue.getUint32(pos + 4, petit),
      valeurOffset: pos + 8,
    });
  }
  return entrees;
}

/** Lit une valeur ASCII d'une entrée (inline si ≤ 4 octets, sinon à l'offset). */
function lireAscii(vue, tiff, entrees, tag, petit) {
  const entree = entrees.get(tag);
  if (!entree || entree.type !== 2) return null;

  let debut;
  if (entree.count <= 4) {
    debut = entree.valeurOffset;
  } else {
    debut = tiff + vue.getUint32(entree.valeurOffset, petit);
  }

  let texte = '';
  for (let i = 0; i < entree.count; i += 1) {
    const octet = vue.getUint8(debut + i);
    if (octet === 0) break;
    texte += String.fromCharCode(octet);
  }
  const net = texte.trim();
  return net === '' ? null : net;
}

/** Lit trois rationnels (num/den) d'une entrée GPS, ou null si invalide. */
function lireRationnels(vue, tiff, entrees, tag, petit) {
  const entree = entrees.get(tag);
  if (!entree || entree.type !== 5 || entree.count < 3) return null;
  const base = tiff + vue.getUint32(entree.valeurOffset, petit);
  const valeurs = [];
  for (let i = 0; i < 3; i += 1) {
    const num = vue.getUint32(base + i * 8, petit);
    const den = vue.getUint32(base + i * 8 + 4, petit);
    if (den === 0) return null;
    valeurs.push(num / den);
  }
  return valeurs;
}

/** Convertit trois rationnels degrés/minutes/secondes en degrés décimaux. */
function degresDecimaux([degres, minutes, secondes]) {
  return degres + minutes / 60 + secondes / 3600;
}

/** Convertit une date EXIF « AAAA:MM:JJ HH:MM:SS » en « AAAA-MM-JJTHH:MM:SS ». */
function normaliserDate(texte) {
  if (!texte) return null;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(texte);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
}
