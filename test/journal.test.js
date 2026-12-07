import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { datePlausible, dimensionsJpeg, lireExif } from '../public/exif.js';
import { startServer } from '../src/server.js';

/* ------------------------------------------------------------------ */
/* Aides de test : fabrication d'un petit JPEG valide, avec ou sans    */
/* segment EXIF (date, GPS, petit ou gros boutiste). Aucun binaire     */
/* versionné : tout est construit ici, octet par octet.                */
/* ------------------------------------------------------------------ */

/** Segment SOF0 (baseline) : 1 composante, dimensions arbitraires. */
function sof0(largeur, hauteur) {
  return Buffer.from([
    0xff, 0xc0,
    0x00, 0x0b, // longueur (2 octets de longueur + 9 de données)
    0x08, // précision
    (hauteur >> 8) & 0xff, hauteur & 0xff,
    (largeur >> 8) & 0xff, largeur & 0xff,
    0x01, // 1 composante
    0x01, 0x11, 0x00, // composante 1, échantillonnage 1×1, table 0
  ]);
}

/** Segment APP1 « Exif » contenant le TIFF fourni. */
function app1Exif(tiff) {
  const magie = Buffer.from([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // "Exif\0\0"
  const payload = Buffer.concat([magie, tiff]);
  const longueur = payload.length + 2;
  return Buffer.concat([Buffer.from([0xff, 0xe1, (longueur >> 8) & 0xff, longueur & 0xff]), payload]);
}

/** JPEG minimal : SOI + (APP1 Exif ?) + SOF0 + EOI. */
function fabriquerJpeg({ largeur = 16, hauteur = 12, exif = null } = {}) {
  const segments = [Buffer.from([0xff, 0xd8])];
  if (exif) segments.push(app1Exif(exif));
  segments.push(sof0(largeur, hauteur), Buffer.from([0xff, 0xd9]));
  return Buffer.concat(segments);
}

/** Construit un TIFF (en-tête + IFD0 + IFD Exif + IFD GPS) en mémoire. */
function construireExif({ petit = true, dateOriginal = null, gps = null } = {}) {
  const entreesIfd0 = [];
  if (dateOriginal) entreesIfd0.push(0x8769);
  if (gps) entreesIfd0.push(0x8825);

  const tailleIfd0 = 2 + entreesIfd0.length * 12 + 4;
  const ifd0 = 8;
  const exifIfd = ifd0 + tailleIfd0;
  const dateTexte = dateOriginal ? Buffer.from(dateOriginal, 'latin1') : Buffer.alloc(0);
  const tailleExifIfd = dateOriginal ? 2 + 12 + 4 : 0;
  const dateOffset = dateOriginal ? exifIfd + tailleExifIfd : 0;
  const gpsIfd = dateOriginal ? exifIfd + tailleExifIfd + dateTexte.length + 1 : exifIfd;
  const tailleGpsIfd = gps ? 2 + 4 * 12 + 4 : 0;
  const gpsDataOffset = gpsIfd + tailleGpsIfd;
  const total = gps
    ? gpsDataOffset + 48
    : dateOriginal
      ? dateOffset + dateTexte.length + 1
      : ifd0 + tailleIfd0;

  const buf = Buffer.alloc(total);
  const w16 = (pos, v) => (petit ? buf.writeUInt16LE(v, pos) : buf.writeUInt16BE(v, pos));
  const w32 = (pos, v) => (petit ? buf.writeUInt32LE(v, pos) : buf.writeUInt32BE(v, pos));
  const ecrireRationnels = (rats, offset) => {
    rats.forEach(([num, den], i) => {
      const pos = offset + i * 8;
      if (petit) {
        buf.writeUInt32LE(num, pos);
        buf.writeUInt32LE(den, pos + 4);
      } else {
        buf.writeUInt32BE(num, pos);
        buf.writeUInt32BE(den, pos + 4);
      }
    });
  };

  // En-tête TIFF.
  if (petit) buf.write('II', 0, 'latin1');
  else buf.write('MM', 0, 'latin1');
  w16(2, 42);
  w32(4, 8);

  // IFD0 : pointeurs vers les sous-IFD Exif et GPS.
  w16(ifd0, entreesIfd0.length);
  entreesIfd0.forEach((tag, i) => {
    const pos = ifd0 + 2 + i * 12;
    const valeur = tag === 0x8769 ? exifIfd : gpsIfd;
    w16(pos, tag);
    w16(pos + 2, 4); // LONG
    w32(pos + 4, 1); // count = 1
    w32(pos + 8, valeur);
  });
  w32(ifd0 + 2 + entreesIfd0.length * 12, 0);

  // IFD Exif : DateTimeOriginal.
  if (dateOriginal) {
    const pos = exifIfd + 2;
    w16(exifIfd, 1);
    w16(pos, 0x9003); // DateTimeOriginal
    w16(pos + 2, 2); // ASCII
    w32(pos + 4, dateTexte.length + 1);
    w32(pos + 8, dateOffset);
    w32(pos + 12, 0);
    dateTexte.copy(buf, dateOffset);
    buf[dateOffset + dateTexte.length] = 0;
  }

  // IFD GPS : refs (inline) + trois rationnels latitude/longitude.
  if (gps) {
    const entrees = [
      { tag: 0x0001, type: 2, count: 2, inline: [gps.latRef.charCodeAt(0), 0] },
      { tag: 0x0002, type: 5, count: 3, offset: gpsDataOffset },
      { tag: 0x0003, type: 2, count: 2, inline: [gps.lonRef.charCodeAt(0), 0] },
      { tag: 0x0004, type: 5, count: 3, offset: gpsDataOffset + 24 },
    ];
    w16(gpsIfd, entrees.length);
    entrees.forEach((e, i) => {
      const pos = gpsIfd + 2 + i * 12;
      w16(pos, e.tag);
      w16(pos + 2, e.type);
      w32(pos + 4, e.count);
      if (e.type === 2) {
        buf[pos + 8] = e.inline[0];
        buf[pos + 9] = e.inline[1];
      } else {
        w32(pos + 8, e.offset);
      }
    });
    w32(gpsIfd + 2 + entrees.length * 12, 0);
    ecrireRationnels(gps.lat, gpsDataOffset);
    ecrireRationnels(gps.lon, gpsDataOffset + 24);
  }

  return buf;
}

/** GPS de test : Nord / Ouest (longitude négative). */
const GPS_NORD_OUEST = {
  latRef: 'N',
  lat: [[9, 1], [32, 1], [7, 1]],
  lonRef: 'W',
  lon: [[13, 1], [40, 1], [42, 1]],
};

/* ------------------------------------------------------------------ */
/* Aides de test : serveur + client + chantier.                        */
/* ------------------------------------------------------------------ */

async function demarrerServeur() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-journal-'));
  const instance = startServer({ port: 0, dbPath: path.join(dir, 'data', 'chantier.sqlite') });
  if (!instance.server.listening) await once(instance.server, 'listening');
  return instance;
}

async function api(url, chemin, { methode = 'GET', corps } = {}) {
  const res = await fetch(`${url}${chemin}`, {
    method: methode,
    headers: corps === undefined ? {} : { 'content-type': 'application/json' },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  const texte = await res.text();
  let json = null;
  try {
    json = JSON.parse(texte);
  } catch {
    /* réponse non JSON */
  }
  return { status: res.status, json, texte, headers: res.headers };
}

async function creerClient(url, corps = { nom: 'Société Immobilière Kaba' }) {
  const { status, json } = await api(url, '/api/clients', { methode: 'POST', corps });
  assert.equal(status, 201, `création du client attendue en 201, reçue ${status}`);
  return json;
}

async function creerChantier(url, clientId) {
  const { status, json } = await api(url, '/api/chantiers', {
    methode: 'POST',
    corps: { client_id: clientId, nom: 'Résidence Palmeraie', lieu: 'Conakry' },
  });
  assert.equal(status, 201, `création du chantier attendue en 201, reçue ${status}`);
  return json;
}

const CLE_PHOTO = 'photo-0001-abcdef';
const CLE_PHOTO_2 = 'photo-0002-abcdef';
const CLE_NOTE = 'note-0001-abcdef';

/* ------------------------------------------------------------------ */
/* Module pur : lireExif, dimensionsJpeg, datePlausible.               */
/* ------------------------------------------------------------------ */

test('lireExif lit date et GPS (Nord/Ouest → longitude négative), petit boutiste', () => {
  const jpeg = fabriquerJpeg({
    exif: construireExif({ petit: true, dateOriginal: '2025:06:01 10:30:00', gps: GPS_NORD_OUEST }),
  });
  const r = lireExif(jpeg);
  assert.equal(r.prise_le, '2025-06-01T10:30:00');
  assert.equal(r.lat, 9.53528);
  assert.equal(r.lon, -13.67833);
});

test('lireExif boutisme inverse (gros boutiste) donne les mêmes valeurs', () => {
  const jpeg = fabriquerJpeg({
    exif: construireExif({ petit: false, dateOriginal: '2025:06:01 10:30:00', gps: GPS_NORD_OUEST }),
  });
  const r = lireExif(jpeg);
  assert.equal(r.prise_le, '2025-06-01T10:30:00');
  assert.equal(r.lat, 9.53528);
  assert.equal(r.lon, -13.67833);
});

test('lireExif sans segment EXIF renvoie des valeurs nulles', () => {
  const r = lireExif(fabriquerJpeg());
  assert.deepEqual(r, { prise_le: null, lat: null, lon: null });
});

test('lireExif sur un fichier tronqué ou des octets aléatoires ne lève pas', () => {
  const complet = fabriquerJpeg({
    exif: construireExif({ dateOriginal: '2025:06:01 10:30:00', gps: GPS_NORD_OUEST }),
  });
  const tronque = lireExif(complet.subarray(0, 6));
  assert.equal(tronque.prise_le, null);
  assert.equal(tronque.lat, null);
  assert.equal(tronque.lon, null);

  const aleatoire = Buffer.from(Array.from({ length: 128 }, (_, i) => (i * 131) % 256));
  const r = lireExif(aleatoire);
  assert.deepEqual(r, { prise_le: null, lat: null, lon: null });
});

test('dimensionsJpeg lit largeur, hauteur et composantes (SOF0)', () => {
  assert.deepEqual(dimensionsJpeg(fabriquerJpeg({ largeur: 320, hauteur: 240 })), {
    largeur: 320,
    hauteur: 240,
    composantes: 1,
  });
  assert.equal(dimensionsJpeg(Buffer.from('pas un jpeg')), null);
  assert.equal(dimensionsJpeg(Buffer.alloc(0)), null);
});

test('datePlausible : vrai pour une date récente, faux pour 1970 et 2031', () => {
  const maintenant = Date.now();
  assert.equal(datePlausible('2024-06-15T10:30:00', maintenant), true);
  assert.equal(datePlausible('1970-01-01T00:00:00', maintenant), false);
  assert.equal(datePlausible('2031-01-01T00:00:00', maintenant), false);
  assert.equal(datePlausible('pas une date', maintenant), false);
});

/* ------------------------------------------------------------------ */
/* API : photos.                                                       */
/* ------------------------------------------------------------------ */

test('POST photo avec date plausible → source_date "photo"', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  const res = await api(url, `/api/chantiers/${chantier.id}/photos`, {
    methode: 'POST',
    corps: {
      cle: CLE_PHOTO,
      image: fabriquerJpeg({ largeur: 32, hauteur: 24 }).toString('base64'),
      vignette: fabriquerJpeg({ largeur: 8, hauteur: 6 }).toString('base64'),
      prise_le: '2024-06-15T10:30:00',
    },
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.source_date, 'photo');
  assert.equal(res.json.prise_le, '2024-06-15T10:30:00');
  assert.equal(res.json.image, undefined, 'la réponse ne contient pas les BLOB');
});

test('POST photo avec date 1970 ou 2031 → source_date "ajout" et prise_le null', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  for (const [cle, priseLe] of [['photo-1970-abcdef', '1970-01-01T00:00:00'], ['photo-2031-abcdef', '2031-01-01T00:00:00']]) {
    const res = await api(url, `/api/chantiers/${chantier.id}/photos`, {
      methode: 'POST',
      corps: {
        cle,
        image: fabriquerJpeg().toString('base64'),
        vignette: fabriquerJpeg({ largeur: 4, hauteur: 4 }).toString('base64'),
        prise_le: priseLe,
      },
    });
    assert.equal(res.status, 201, `statut ${res.status} pour ${priseLe}`);
    assert.equal(res.json.source_date, 'ajout');
    assert.equal(res.json.prise_le, null);
  }
});

test('double envoi même clé → 200 et une seule ligne en base', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  const corps = {
    cle: CLE_PHOTO,
    image: fabriquerJpeg().toString('base64'),
    vignette: fabriquerJpeg({ largeur: 4, hauteur: 4 }).toString('base64'),
  };
  const premier = await api(url, `/api/chantiers/${chantier.id}/photos`, { methode: 'POST', corps });
  const second = await api(url, `/api/chantiers/${chantier.id}/photos`, { methode: 'POST', corps });
  assert.equal(premier.status, 201);
  assert.equal(second.status, 200);
  assert.equal(second.json.id, premier.json.id);

  const nb = instance.db
    .prepare('SELECT COUNT(*) AS n FROM photos_chantier WHERE chantier_id = ?')
    .get(chantier.id).n;
  assert.equal(nb, 1);
});

test('corps de 3,5 Mo → 413 « Photo trop lourde »', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  const res = await api(url, `/api/chantiers/${chantier.id}/photos`, {
    methode: 'POST',
    corps: {
      cle: CLE_PHOTO,
      image: 'A'.repeat(Math.floor(3.5 * 1024 * 1024)),
      vignette: 'AA==',
    },
  });
  assert.equal(res.status, 413);
  assert.equal(res.json.error, 'Photo trop lourde');
});

test('PNG → 400 « Ce fichier n\'est pas une photo JPEG »', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const res = await api(url, `/api/chantiers/${chantier.id}/photos`, {
    methode: 'POST',
    corps: {
      cle: CLE_PHOTO,
      image: png.toString('base64'),
      vignette: fabriquerJpeg({ largeur: 4, hauteur: 4 }).toString('base64'),
    },
  });
  assert.equal(res.status, 400);
  assert.equal(res.json.error, "Ce fichier n'est pas une photo JPEG");
});

test('image servie octet pour octet avec Cache-Control immutable', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  const image = fabriquerJpeg({ largeur: 40, hauteur: 30 });
  const { json: photo } = await api(url, `/api/chantiers/${chantier.id}/photos`, {
    methode: 'POST',
    corps: {
      cle: CLE_PHOTO,
      image: image.toString('base64'),
      vignette: fabriquerJpeg({ largeur: 5, hauteur: 5 }).toString('base64'),
    },
  });
  assert.equal(photo.source_date, 'ajout', 'sans prise_le, la date est la date d\'ajout');

  const res = await fetch(`${url}/api/photos/${photo.id}/image`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.match(res.headers.get('cache-control'), /immutable/);
  assert.match(res.headers.get('cache-control'), /max-age=31536000/);
  const octets = Buffer.from(await res.arrayBuffer());
  assert.deepEqual(octets, image);
});

/* ------------------------------------------------------------------ */
/* API : notes, retrait, journal, zones.                               */
/* ------------------------------------------------------------------ */

test('note bloquante levée une fois, deuxième levée → 409, lever une note Travaux → 409', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  const bloquant = await api(url, `/api/chantiers/${chantier.id}/notes`, {
    methode: 'POST',
    corps: { cle: 'note-bloc-abcdef', type: 'blocage', texte: 'Pas de ciment livré' },
  });
  assert.equal(bloquant.status, 201);
  assert.equal(bloquant.json.levee_le, null);

  const levee = await api(url, `/api/notes/${bloquant.json.id}/lever`, { methode: 'POST' });
  assert.equal(levee.status, 200);
  assert.ok(levee.json.levee_le > 0);

  const deuxieme = await api(url, `/api/notes/${bloquant.json.id}/lever`, { methode: 'POST' });
  assert.equal(deuxieme.status, 409);

  const travaux = await api(url, `/api/chantiers/${chantier.id}/notes`, {
    methode: 'POST',
    corps: { cle: 'note-trav-abcdef', type: 'travaux', texte: 'Dalle coulée' },
  });
  assert.equal(travaux.status, 201);
  const leverTravaux = await api(url, `/api/notes/${travaux.json.id}/lever`, { methode: 'POST' });
  assert.equal(leverTravaux.status, 409);
});

test('journal trié par date effective, photo retirée absente, pagination avant', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  const envoyer = (cle, priseLe) =>
    api(url, `/api/chantiers/${chantier.id}/photos`, {
      methode: 'POST',
      corps: {
        cle,
        image: fabriquerJpeg().toString('base64'),
        vignette: fabriquerJpeg({ largeur: 4, hauteur: 4 }).toString('base64'),
        prise_le: priseLe,
      },
    });

  const ancienne = await envoyer(CLE_PHOTO, '2024-01-01T00:00:00');
  const recente = await envoyer(CLE_PHOTO_2, '2025-06-01T00:00:00');
  const note = await api(url, `/api/chantiers/${chantier.id}/notes`, {
    methode: 'POST',
    corps: { cle: CLE_NOTE, type: 'travaux', texte: 'Dalle coulée' },
  });

  await api(url, `/api/photos/${ancienne.json.id}/retirer`, { methode: 'POST' });

  const journal = await api(url, `/api/chantiers/${chantier.id}/journal`);
  assert.equal(journal.status, 200);
  assert.equal(journal.json.length, 2, 'photo retirée absente du journal');
  assert.equal(journal.json[0].genre, 'note', 'la note (datée maintenant) est la plus récente');
  assert.equal(journal.json[1].genre, 'photo');
  assert.equal(journal.json[1].source_date, 'photo');
  assert.equal(journal.json[1].prise_le, '2025-06-01T00:00:00');
  assert.equal(journal.json.some((e) => e.genre === 'photo' && e.id === ancienne.json.id), false);

  // Pagination : `avant` = date effective de la photo la plus récente →
  // elle-même exclue, il ne reste que des éléments plus anciens.
  const avant = Date.parse('2025-06-01T00:00:00');
  const page = await api(url, `/api/chantiers/${chantier.id}/journal?avant=${avant}`);
  assert.equal(page.json.some((e) => e.id === recente.json.id), false);
  assert.equal(note.status, 201);
});

test('GET zones retourne les zones triées sans doublon', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;
  const client = await creerClient(url);
  const chantier = await creerChantier(url, client.id);

  await api(url, `/api/chantiers/${chantier.id}/photos`, {
    methode: 'POST',
    corps: {
      cle: 'photo-zone-a-abcdef',
      image: fabriquerJpeg().toString('base64'),
      vignette: fabriquerJpeg({ largeur: 4, hauteur: 4 }).toString('base64'),
      zone: 'Étage 1',
    },
  });
  await api(url, `/api/chantiers/${chantier.id}/notes`, {
    methode: 'POST',
    corps: { cle: 'note-zone-abcdef', type: 'travaux', texte: 'Ok', zone: 'Façade' },
  });
  await api(url, `/api/chantiers/${chantier.id}/notes`, {
    methode: 'POST',
    corps: { cle: 'note-zone-abcdef2', type: 'travaux', texte: 'Ok', zone: 'Étage 1' },
  });

  const zones = await api(url, `/api/chantiers/${chantier.id}/zones`);
  assert.equal(zones.status, 200);
  assert.deepEqual(zones.json, ['Façade', 'Étage 1']);
});

test('chantier inconnu → 404, puis GET /health → 200', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const url = instance.url;

  const photos = await api(url, '/api/chantiers/99999/photos', {
    methode: 'POST',
    corps: { cle: CLE_PHOTO, image: 'AA==', vignette: 'AA==' },
  });
  assert.equal(photos.status, 404);

  const notes = await api(url, '/api/chantiers/99999/notes', {
    methode: 'POST',
    corps: { cle: CLE_NOTE, type: 'travaux', texte: 'x' },
  });
  assert.equal(notes.status, 404);

  const sante = await api(url, '/health');
  assert.equal(sante.status, 200);
  assert.deepEqual(sante.json, { status: 'ok' });
});
