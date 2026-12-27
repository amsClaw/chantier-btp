#!/usr/bin/env node
/**
 * Fabrique les 5 photos de démonstration du lot 2 (`scripts/demo/photos/`).
 *
 * Ce sont des **dessins synthétiques** (façade, ferraillage, dalle, murs, vue de chantier)
 * portant la mention « Photo de démonstration » : jamais une vraie photo. Ils sont dessinés
 * dans le canvas du Chromium de Playwright, sans réseau, puis encodés en JPEG.
 *
 * EXIF inséré ici (segment APP1 écrit à la main, relu par le lecteur de H9 `public/exif.js`
 * pour s'assurer qu'il est lisible par l'application) :
 *   - 2 photos avec date de prise de vue ET position fictive (environs de Coyah) ;
 *   - 1 photo avec date seule ;
 *   - 2 photos sans EXIF (comme une capture d'écran).
 *
 * Les fichiers produits sont versionnés : ce script ne sert qu'à les refaire.
 *   node scripts/demo/fabriquer-photos.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const DOSSIER = path.join(__dirname, 'photos');
const TAILLE_MAX = 60 * 1024;

/** Les 5 photos : scène dessinée, EXIF éventuel. Dates et positions fictives. */
const PHOTOS = [
  { fichier: '01-facade-date-position.jpg', scene: 'facade', titre: 'Façade', exif: { date: '2026:12:18 09:42:10', lat: 9.70831, lon: -13.38472 } },
  { fichier: '02-ferraillage-date-position.jpg', scene: 'ferraillage', titre: 'Ferraillage', exif: { date: '2026:12:19 11:05:33', lat: 9.71214, lon: -13.39021 } },
  { fichier: '03-dalle-date-seule.jpg', scene: 'dalle', titre: 'Dalle', exif: { date: '2026:12:20 15:20:00' } },
  { fichier: '04-murs-sans-exif.jpg', scene: 'murs', titre: 'Murs en parpaings', exif: null },
  { fichier: '05-vue-chantier-sans-exif.jpg', scene: 'vue', titre: 'Vue du chantier', exif: null },
];

/** Dessin exécuté dans la page : renvoie le JPEG en base64. */
function dessiner({ scene, titre }) {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  const g = c.getContext('2d');
  const ciel = g.createLinearGradient(0, 0, 0, 600);
  ciel.addColorStop(0, '#9cc9e8');
  ciel.addColorStop(1, '#e8dcc2');
  g.fillStyle = ciel;
  g.fillRect(0, 0, 800, 600);
  g.fillStyle = '#b5835a'; // latérite
  g.fillRect(0, 470, 800, 130);
  const parpaings = (x0, y0, l, h) => {
    g.fillStyle = '#a9a9a3';
    g.fillRect(x0, y0, l, h);
    g.strokeStyle = '#6f6f6a';
    g.lineWidth = 2;
    for (let y = y0, rang = 0; y < y0 + h; y += 30, rang += 1) {
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + l, y); g.stroke();
      for (let x = x0 + (rang % 2 ? 40 : 0); x < x0 + l; x += 80) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 30); g.stroke(); }
    }
  };
  if (scene === 'facade') {
    parpaings(120, 170, 560, 300);
    g.fillStyle = '#d9d2c3'; g.fillRect(100, 150, 600, 22); g.fillRect(100, 300, 600, 16);
    g.fillStyle = '#3c4a57';
    for (const x of [180, 340, 500]) { g.fillRect(x, 200, 90, 80); g.fillRect(x, 340, 90, 90); }
    g.fillStyle = '#7a5230'; g.fillRect(360, 360, 70, 110);
  } else if (scene === 'ferraillage') {
    g.fillStyle = '#9b9b95'; g.fillRect(60, 360, 680, 110);
    g.strokeStyle = '#7b3f1d'; g.lineWidth = 6;
    for (let x = 80; x <= 720; x += 40) { g.beginPath(); g.moveTo(x, 120); g.lineTo(x, 470); g.stroke(); }
    g.lineWidth = 4;
    for (let y = 150; y <= 450; y += 45) { g.beginPath(); g.moveTo(70, y); g.lineTo(730, y); g.stroke(); }
  } else if (scene === 'dalle') {
    g.fillStyle = '#8f8f8a';
    g.beginPath(); g.moveTo(40, 470); g.lineTo(760, 470); g.lineTo(640, 250); g.lineTo(160, 250); g.closePath(); g.fill();
    g.strokeStyle = '#6a6a65'; g.lineWidth = 3;
    for (let i = 1; i < 6; i += 1) { const t = i / 6; g.beginPath(); g.moveTo(160 + 480 * t, 250); g.lineTo(40 + 720 * t, 470); g.stroke(); }
    g.fillStyle = '#4b4b47';
    for (const x of [190, 400, 610]) g.fillRect(x - 10, 470, 20, 70);
  } else if (scene === 'murs') {
    parpaings(60, 230, 330, 240);
    parpaings(430, 290, 310, 180);
    g.fillStyle = '#c9b48a'; g.beginPath(); g.ellipse(600, 480, 110, 30, 0, 0, Math.PI * 2); g.fill();
  } else {
    parpaings(90, 260, 250, 210);
    g.fillStyle = '#d4a017'; g.fillRect(460, 380, 200, 60); g.fillRect(600, 330, 60, 50); // bétonnière / engin
    g.fillStyle = '#333'; for (const x of [490, 630]) { g.beginPath(); g.arc(x, 450, 22, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = '#555'; g.lineWidth = 5; g.beginPath(); g.moveTo(420, 470); g.lineTo(420, 90); g.lineTo(720, 90); g.stroke();
  }
  g.fillStyle = 'rgba(255,255,255,0.86)';
  g.fillRect(0, 0, 800, 92);
  g.fillStyle = '#b3261e';
  g.font = 'bold 40px "DejaVu Sans", sans-serif';
  g.fillText('Photo de démonstration', 24, 50);
  g.fillStyle = '#222';
  g.font = '24px "DejaVu Sans", sans-serif';
  g.fillText(`${titre} — image dessinée, fictive`, 24, 82);
  return c.toDataURL('image/jpeg', 0.72).split(',')[1];
}

/** TIFF petit-boutiste : IFD0 → (IFD Exif : DateTimeOriginal) + (IFD GPS : lat/lon). */
function tiffExif({ date, lat, lon }) {
  const gps = lat !== undefined && lon !== undefined;
  const entrees0 = 1 + (gps ? 1 : 0);
  const ifd0 = 8;
  const ifdExif = ifd0 + 2 + entrees0 * 12 + 4;
  const texteDate = Buffer.from(`${date}\0`, 'latin1'); // 20 octets
  const posDate = ifdExif + 2 + 12 + 4;
  const ifdGps = posDate + texteDate.length;
  const posRationnels = ifdGps + 2 + 4 * 12 + 4;
  const buf = Buffer.alloc(gps ? posRationnels + 48 : ifdGps);
  buf.write('II', 0, 'latin1'); buf.writeUInt16LE(42, 2); buf.writeUInt32LE(ifd0, 4);
  const entree = (pos, tag, type, nombre, valeur) => {
    buf.writeUInt16LE(tag, pos); buf.writeUInt16LE(type, pos + 2); buf.writeUInt32LE(nombre, pos + 4);
    if (Buffer.isBuffer(valeur)) valeur.copy(buf, pos + 8); else buf.writeUInt32LE(valeur, pos + 8);
  };
  buf.writeUInt16LE(entrees0, ifd0);
  entree(ifd0 + 2, 0x8769, 4, 1, ifdExif);
  if (gps) entree(ifd0 + 14, 0x8825, 4, 1, ifdGps);
  buf.writeUInt16LE(1, ifdExif);
  entree(ifdExif + 2, 0x9003, 2, texteDate.length, posDate);
  texteDate.copy(buf, posDate);
  if (gps) {
    const dms = (valeur) => {
      const a = Math.abs(valeur);
      const d = Math.floor(a);
      const m = Math.floor((a - d) * 60);
      const s = Math.round(((a - d) * 60 - m) * 60 * 100);
      return [[d, 1], [m, 1], [s, 100]];
    };
    buf.writeUInt16LE(4, ifdGps);
    entree(ifdGps + 2, 0x0001, 2, 2, Buffer.from(lat >= 0 ? 'N\0' : 'S\0', 'latin1'));
    entree(ifdGps + 14, 0x0002, 5, 3, posRationnels);
    entree(ifdGps + 26, 0x0003, 2, 2, Buffer.from(lon >= 0 ? 'E\0' : 'W\0', 'latin1'));
    entree(ifdGps + 38, 0x0004, 5, 3, posRationnels + 24);
    [...dms(lat), ...dms(lon)].forEach(([n, d], i) => {
      buf.writeUInt32LE(n, posRationnels + i * 8); buf.writeUInt32LE(d, posRationnels + i * 8 + 4);
    });
  }
  return buf;
}

/** Insère un APP1 « Exif » juste après le SOI (et retire un éventuel APP0 JFIF). */
function avecExif(jpeg, exif) {
  const charge = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiffExif(exif)]);
  const longueur = charge.length + 2;
  let reste = jpeg.subarray(2);
  if (reste[0] === 0xff && reste[1] === 0xe0) reste = reste.subarray(2 + reste.readUInt16BE(2));
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, longueur >> 8, longueur & 0xff]), charge, reste]);
}

async function principal() {
  const { chromium } = require('playwright');
  const { lireExif } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'public', 'exif.js')).href);
  fs.mkdirSync(DOSSIER, { recursive: true });
  const navigateur = await chromium.launch();
  try {
    const page = await navigateur.newPage();
    for (const photo of PHOTOS) {
      const brut = Buffer.from(await page.evaluate(dessiner, photo), 'base64');
      const jpeg = photo.exif ? avecExif(brut, photo.exif) : brut;
      if (jpeg.length > TAILLE_MAX) throw new Error(`${photo.fichier} pèse ${jpeg.length} octets (> 60 Ko)`);
      const relu = lireExif(jpeg);
      const attendu = photo.exif ? photo.exif.date.replace(/^(\d{4}):(\d{2}):(\d{2}) /, '$1-$2-$3T') : null;
      if (relu.prise_le !== attendu) throw new Error(`${photo.fichier} : date relue ${relu.prise_le}, attendue ${attendu}`);
      fs.writeFileSync(path.join(DOSSIER, photo.fichier), jpeg);
      console.log(`${photo.fichier} — ${jpeg.length} o — EXIF relu : ${JSON.stringify(relu)}`);
    }
  } finally {
    await navigateur.close();
  }
}

module.exports = { PHOTOS, tiffExif, avecExif };

if (require.main === module) {
  principal().catch((erreur) => { console.error(erreur.message); process.exitCode = 1; });
}
