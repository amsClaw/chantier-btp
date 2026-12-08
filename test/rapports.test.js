import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { monterRapport } from '../src/rapport/montage.js';
import { startServer } from '../src/server.js';

/* ------------------------------------------------------------------ */
/* Aides de test.                                                      */
/* ------------------------------------------------------------------ */

const AUJOURD_HUI = () => new Date().toISOString().slice(0, 10);
const ANNEE = () => new Date().getFullYear();

/** Petit JPEG valide (SOI + SOF0 + EOI), sans fichier binaire versionné. */
function jpegMinimal(largeur = 16, hauteur = 12) {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (hauteur >> 8) & 0xff, hauteur & 0xff,
    (largeur >> 8) & 0xff, largeur & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

async function demarrer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-rapports-'));
  const instance = startServer({ port: 0, dbPath: path.join(dir, 'chantier.sqlite') });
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
  return { status: res.status, json, texte };
}

async function contexte({ dateDebut = '2026-01-01', nomChantier = 'Résidence Palmeraie' } = {}) {
  const instance = await demarrer();
  const client = await api(instance.url, '/api/clients', {
    methode: 'POST',
    corps: { nom: 'Société Immobilière Kaba' },
  });
  const chantier = await api(instance.url, '/api/chantiers', {
    methode: 'POST',
    corps: { client_id: client.json.id, nom: nomChantier, date_debut: dateDebut },
  });
  return { instance, url: instance.url, client: client.json, chantier: chantier.json };
}

async function ajouterPhoto(url, chantierId, { cle, zone, legende, priseLe } = {}) {
  return api(url, `/api/chantiers/${chantierId}/photos`, {
    methode: 'POST',
    corps: {
      cle,
      zone,
      legende,
      prise_le: priseLe,
      image: jpegMinimal().toString('base64'),
      vignette: jpegMinimal(4, 4).toString('base64'),
    },
  });
}

async function ajouterNote(url, chantierId, { cle, type, texte, zone } = {}) {
  return api(url, `/api/chantiers/${chantierId}/notes`, {
    methode: 'POST',
    corps: { cle, type, texte, zone },
  });
}

/* ------------------------------------------------------------------ */
/* Fonction pure monterRapport.                                        */
/* ------------------------------------------------------------------ */

const CHANTIER = { nom: 'Résidence Palmeraie', lieu: 'Kagbélen' };
const CLIENT = { nom: 'Société Immobilière Kaba' };

function photo({ id, zone, priseLe, legende = null }) {
  return {
    id,
    zone,
    legende,
    prise_le: priseLe,
    source_date: 'photo',
    lat: null,
    lon: null,
    retiree_le: null,
    ajoutee_le: Date.parse('2026-01-01T00:00:00Z'),
  };
}

test('monterRapport : zones alphabétiques insensibles aux accents/majuscules, « Sans zone » en dernier, chronologie', () => {
  const photos = [
    photo({ id: 1, zone: 'Zebra', priseLe: '2026-05-02T10:00:00' }),
    photo({ id: 2, zone: 'atelier', priseLe: '2026-05-03T10:00:00' }),
    photo({ id: 3, zone: 'atelier', priseLe: '2026-05-01T10:00:00' }),
    photo({ id: 4, zone: 'Étage', priseLe: '2026-05-04T10:00:00' }),
    photo({ id: 5, zone: 'façade', priseLe: '2026-05-05T10:00:00' }),
    photo({ id: 6, zone: null, priseLe: '2026-05-06T10:00:00' }),
  ];
  const contenu = monterRapport({
    chantier: CHANTIER, client: CLIENT, photos, notes: [], sorties: [],
    du: '2026-05-01', au: '2026-05-31', exclusions: [], avancement: null, mot_du_chef: null,
  });
  assert.deepEqual(
    contenu.photos_par_zone.map((z) => z.zone),
    ['atelier', 'Étage', 'façade', 'Zebra', 'Sans zone'],
  );
  assert.deepEqual(contenu.photos_par_zone[0].photos.map((p) => p.photo_id), [3, 2], 'chronologie dans la zone');
  assert.deepEqual(contenu.photos_par_zone[4].photos.map((p) => p.photo_id), [6]);
  assert.equal(contenu.compte.photos, 6);
});

test('monterRapport : bloquant ouvert ancien inclus, levé avant la période exclu, levé pendant inclus', () => {
  const notes = [
    { id: 1, type: 'blocage', texte: 'Ouvert ancien', zone: null, levee_le: null, ajoutee_le: Date.parse('2026-01-01T00:00:00Z') },
    { id: 2, type: 'blocage', texte: 'Levé avant', zone: null, levee_le: Date.parse('2026-02-01T00:00:00Z'), ajoutee_le: Date.parse('2026-01-05T00:00:00Z') },
    { id: 3, type: 'blocage', texte: 'Levé pendant', zone: null, levee_le: Date.parse('2026-04-15T00:00:00Z'), ajoutee_le: Date.parse('2026-04-01T00:00:00Z') },
  ];
  const contenu = monterRapport({
    chantier: CHANTIER, client: CLIENT, photos: [], notes, sorties: [],
    du: '2026-03-01', au: '2026-05-31', exclusions: [], avancement: null, mot_du_chef: null,
  });
  assert.deepEqual(contenu.bloquants.map((b) => b.note_id), [1, 3]);
  assert.equal(contenu.bloquants[0].levee_le, null);
  assert.equal(contenu.bloquants[1].levee_le, '2026-04-15T00:00:00.000Z');
});

test('monterRapport : matériaux additionnés par article et triés par nom', () => {
  const sorties = [
    { article: 'Ciment CIM II 42,5', unite: 'sac', quantite: 30 },
    { article: 'Fer à béton 12 mm', unite: 'barre', quantite: 5 },
    { article: 'Ciment CIM II 42,5', unite: 'sac', quantite: 20 },
  ];
  const contenu = monterRapport({
    chantier: CHANTIER, client: CLIENT, photos: [], notes: [], sorties,
    du: '2026-01-01', au: '2026-12-31', exclusions: [], avancement: null, mot_du_chef: null,
  });
  assert.deepEqual(contenu.materiaux, [
    { article: 'Ciment CIM II 42,5', unite: 'sac', quantite: 50 },
    { article: 'Fer à béton 12 mm', unite: 'barre', quantite: 5 },
  ]);
});

test('monterRapport : une photo exclue est retirée du compte et des zones', () => {
  const photos = [
    photo({ id: 1, zone: 'A', priseLe: '2026-05-01T10:00:00' }),
    photo({ id: 2, zone: 'A', priseLe: '2026-05-02T10:00:00' }),
  ];
  const contenu = monterRapport({
    chantier: CHANTIER, client: CLIENT, photos, notes: [], sorties: [],
    du: '2026-05-01', au: '2026-05-31', exclusions: ['photo:2'], avancement: null, mot_du_chef: null,
  });
  assert.deepEqual(contenu.photos_par_zone[0].photos.map((p) => p.photo_id), [1]);
  assert.equal(contenu.compte.photos, 1);
});

/* ------------------------------------------------------------------ */
/* API : rapports.                                                     */
/* ------------------------------------------------------------------ */

test('période par défaut : premier rapport depuis date_debut, suivant au lendemain du précédent validé', async (t) => {
  const { instance, url, chantier } = await contexte({ dateDebut: '2026-01-01' });
  t.after(() => instance.close());

  await ajouterPhoto(url, chantier.id, { cle: 'photo-periode1-abcdef', priseLe: '2026-03-15T10:00:00' });
  const premier = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(premier.status, 201);
  assert.equal(premier.json.du, '2026-01-01');
  assert.equal(premier.json.au, AUJOURD_HUI());

  const patch = await api(url, `/api/rapports/${premier.json.id}`, {
    methode: 'PATCH', corps: { au: '2026-06-30', avancement: 40 },
  });
  assert.equal(patch.status, 200);
  const valide = await api(url, `/api/rapports/${premier.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(valide.status, 200);

  await ajouterPhoto(url, chantier.id, { cle: 'photo-periode2-abcdef', priseLe: '2026-08-01T10:00:00' });
  const second = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(second.status, 201);
  assert.equal(second.json.du, '2026-07-01');
  assert.equal(second.json.au, AUJOURD_HUI());
  assert.equal(second.json.avancement, 40, 'avancement prérempli depuis le dernier validé');
});

test('l\'en-tête porte le nom du client après création, et il est figé à la validation', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  await ajouterNote(url, chantier.id, { cle: 'note-client-abcdef', type: 'travaux', texte: 'Coulage de la dalle du rez-de-chaussée' });
  const rapport = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(rapport.status, 201);
  assert.equal(rapport.json.contenu.entete.client, 'Société Immobilière Kaba');
  assert.equal(rapport.json.contenu.entete.chantier, 'Résidence Palmeraie');

  const valide = await api(url, `/api/rapports/${rapport.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(valide.status, 200);
  assert.equal(valide.json.contenu.entete.client, 'Société Immobilière Kaba');

  const relu = await api(url, `/api/rapports/${rapport.json.id}`);
  assert.equal(relu.json.contenu.entete.client, 'Société Immobilière Kaba', 'contenu figé en base');
});

test('une photo retirée du journal n\'est jamais incluse dans le rapport', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  const p1 = await ajouterPhoto(url, chantier.id, { cle: 'photo-retiree1-abcdef', priseLe: '2026-05-01T10:00:00' });
  const p2 = await ajouterPhoto(url, chantier.id, { cle: 'photo-retiree2-abcdef', priseLe: '2026-05-02T10:00:00' });
  await api(url, `/api/photos/${p2.json.id}/retirer`, { methode: 'POST' });

  const rapport = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(rapport.status, 201);
  const ids = rapport.json.contenu.photos_par_zone.flatMap((z) => z.photos.map((p) => p.photo_id));
  assert.deepEqual(ids, [p1.json.id]);
});

test('le brouillon est recalculé après l\'ajout d\'une photo', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  await ajouterPhoto(url, chantier.id, { cle: 'photo-recalc1-abcdef' });
  const rapport = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(rapport.status, 201);
  assert.equal(rapport.json.contenu.compte.photos, 1);

  await ajouterPhoto(url, chantier.id, { cle: 'photo-recalc2-abcdef' });
  const relu = await api(url, `/api/rapports/${rapport.json.id}`);
  assert.equal(relu.json.contenu.compte.photos, 2);
});

test('numérotation sans trou : un brouillon jamais validé ne consomme pas de numéro', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  await ajouterPhoto(url, chantier.id, { cle: 'photo-num1-abcdef', priseLe: '2026-03-15T10:00:00' });
  const r1 = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  await api(url, `/api/rapports/${r1.json.id}`, { methode: 'PATCH', corps: { au: '2026-06-30' } });
  const v1 = await api(url, `/api/rapports/${r1.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(v1.json.numero, `RAP-${ANNEE()}-0001`);

  // Brouillon laissé tel quel sur le même chantier : pas de numéro.
  await ajouterPhoto(url, chantier.id, { cle: 'photo-num2-abcdef', priseLe: '2026-08-01T10:00:00' });
  const brouillon = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(brouillon.status, 201);
  assert.equal(brouillon.json.numero, null);

  // Second chantier : le prochain rapport validé reçoit 0002, sans trou.
  const client2 = await api(url, '/api/clients', { methode: 'POST', corps: { nom: 'Ets Camara & Fils' } });
  const chantier2 = await api(url, '/api/chantiers', {
    methode: 'POST', corps: { client_id: client2.json.id, nom: 'Villa Kipé', date_debut: '2026-01-01' },
  });
  await ajouterPhoto(url, chantier2.json.id, { cle: 'photo-num3-abcdef', priseLe: '2026-03-15T10:00:00' });
  const r2 = await api(url, `/api/chantiers/${chantier2.json.id}/rapports`, { methode: 'POST' });
  const v2 = await api(url, `/api/rapports/${r2.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(v2.json.numero, `RAP-${ANNEE()}-0002`);
});

test('matériaux additionnés par article et sortie annulée exclue (D26)', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  const article = await api(url, '/api/articles', { methode: 'POST', corps: { nom: 'Ciment CIM II 42,5', unite: 'sac' } });
  await api(url, '/api/stock/mouvements', {
    methode: 'POST', corps: { article_id: article.json.id, type: 'entree', quantite: 100, date_mouvement: '2026-01-10' },
  });
  await api(url, '/api/stock/mouvements', {
    methode: 'POST', corps: { article_id: article.json.id, type: 'sortie', quantite: 30, chantier_id: chantier.id, date_mouvement: '2026-05-01' },
  });
  const sortieAnnulee = await api(url, '/api/stock/mouvements', {
    methode: 'POST', corps: { article_id: article.json.id, type: 'sortie', quantite: 20, chantier_id: chantier.id, date_mouvement: '2026-05-02' },
  });
  await api(url, `/api/stock/mouvements/${sortieAnnulee.json.id}/annuler`, {
    methode: 'POST', corps: { motif: 'Erreur de saisie' },
  });

  const rapport = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(rapport.status, 201);
  assert.deepEqual(rapport.json.contenu.materiaux, [
    { article: 'Ciment CIM II 42,5', unite: 'sac', quantite: 30 },
  ]);
});

test('PATCH après validation → 409, UPDATE SQL direct → exception, légende modifiée → contenu figé inchangé', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  await ajouterPhoto(url, chantier.id, { cle: 'photo-figee-abcdef', legende: 'Avant validation', priseLe: '2026-05-01T10:00:00' });
  const rapport = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  const valide = await api(url, `/api/rapports/${rapport.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(valide.status, 200);
  assert.equal(valide.json.statut, 'valide');

  // PATCH refusé avec le message exact.
  const patch = await api(url, `/api/rapports/${rapport.json.id}`, { methode: 'PATCH', corps: { avancement: 50 } });
  assert.equal(patch.status, 409);
  assert.equal(patch.json.error, 'Rapport validé : il ne se modifie plus. Faites un rapport corrigé.');

  // UPDATE SQL direct → exception levée par le déclencheur.
  assert.throws(
    () => instance.db.prepare('UPDATE rapports_chantier SET avancement = 99 WHERE id = ?').run(rapport.json.id),
    /Rapport validé : il ne se modifie plus/,
  );

  // Légende modifiée après validation → contenu figé inchangé.
  const photoId = rapport.json.contenu.photos_par_zone[0].photos[0].photo_id;
  await api(url, `/api/photos/${photoId}`, { methode: 'PATCH', corps: { legende: 'Après validation' } });
  const relu = await api(url, `/api/rapports/${rapport.json.id}`);
  assert.equal(relu.json.contenu.photos_par_zone[0].photos[0].legende, 'Avant validation');
});

test('rapport corrigé lié à l\'original, remplace_par_numero renseigné une fois validé', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  await ajouterPhoto(url, chantier.id, { cle: 'photo-corr1-abcdef', priseLe: '2026-03-15T10:00:00' });
  const original = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  const valide = await api(url, `/api/rapports/${original.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(valide.status, 200);

  const corrige = await api(url, `/api/rapports/${original.json.id}/corriger`, { methode: 'POST' });
  assert.equal(corrige.status, 201);
  assert.equal(corrige.json.statut, 'brouillon');
  assert.equal(corrige.json.remplace_id, original.json.id);
  assert.equal(corrige.json.du, original.json.du);
  assert.equal(corrige.json.au, original.json.au);

  const valideCorrige = await api(url, `/api/rapports/${corrige.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(valideCorrige.status, 200);

  const liste = await api(url, `/api/chantiers/${chantier.id}/rapports`);
  const originalListe = liste.json.find((r) => r.id === original.json.id);
  assert.equal(originalListe.remplace_par_numero, valideCorrige.json.numero);
  assert.equal(originalListe.numero, valide.json.numero);
});

test('41 photos incluses → 400 « 40 photos au plus par rapport : décochez-en »', async (t) => {
  const { instance, url, chantier } = await contexte();
  t.after(() => instance.close());

  const img = jpegMinimal();
  const insert = instance.db.prepare(
    `INSERT INTO photos_chantier (chantier_id, cle, zone, legende, prise_le, source_date, lat, lon, largeur, hauteur, taille, image, vignette, retiree_le, ajoutee_le)
     VALUES (?, ?, NULL, NULL, NULL, 'ajout', NULL, NULL, 16, 12, ?, ?, ?, NULL, ?)`,
  );
  for (let i = 0; i < 41; i += 1) {
    insert.run(chantier.id, `photo-direct-${String(i).padStart(2, '0')}-abcdef`, img.length, img, img, Date.now() - 100_000);
  }

  const rapport = await api(url, `/api/chantiers/${chantier.id}/rapports`, { methode: 'POST' });
  assert.equal(rapport.status, 201);
  assert.equal(rapport.json.contenu.compte.photos, 41);

  const valide = await api(url, `/api/rapports/${rapport.json.id}/valider`, {
    methode: 'POST', corps: { valide_par: 'Mamadou Camara' },
  });
  assert.equal(valide.status, 400);
  assert.equal(valide.json.error, '40 photos au plus par rapport : décochez-en');
});

test('404 chantier/rapport inconnus, puis GET /health → 200', async (t) => {
  const { instance, url } = await contexte();
  t.after(() => instance.close());
  assert.equal((await api(url, '/api/chantiers/99999/rapports', { methode: 'POST' })).status, 404);
  assert.equal((await api(url, '/api/rapports/99999')).status, 404);
  assert.deepEqual((await api(url, '/health')).json, { status: 'ok' });
});
