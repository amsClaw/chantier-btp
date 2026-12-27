import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { lireExif } from '../public/exif.js';
import { DOSSIER_PHOTOS } from '../scripts/demo-lot2.js';
import { remplirBase } from '../scripts/seed.js';
import { startServer } from '../src/server.js';

/**
 * Recette du lot 2 jouée par l'API contre le vrai serveur (port 0, base temporaire remplie
 * par le seed), sans navigateur : le parcours du cahier de recette, de l'ajout de photos à la
 * vérification du PDF, puis les holdouts du lot 2 (docs/SPEC-LOT2.md).
 */

async function demarrer(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-recette-lot2-'));
  const instance = startServer({ port: 0, dbPath: path.join(dir, 'chantier.sqlite') });
  t.after(async () => {
    await instance.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  if (!instance.server.listening) await once(instance.server, 'listening');
  await remplirBase(instance.url);
  return instance.url;
}

/** Appel JSON renvoyant `{ statut, corps }`. */
function client(url) {
  return async (chemin, corps, methode = corps === undefined ? 'GET' : 'POST') => {
    const reponse = await fetch(`${url}${chemin}`, {
      method: methode,
      headers: corps === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: corps === undefined ? undefined : JSON.stringify(corps),
    });
    return { statut: reponse.status, corps: await reponse.json().catch(() => null) };
  };
}

/** Corps d'envoi d'une photo de démonstration, EXIF lu comme le fait le téléphone. */
function corpsPhoto(fichier, cle, extra = {}) {
  const octets = fs.readFileSync(path.join(DOSSIER_PHOTOS, fichier));
  const exif = lireExif(octets);
  const image = octets.toString('base64');
  return { cle, image, vignette: image, prise_le: exif.prise_le ?? undefined, lat: exif.lat ?? undefined, lon: exif.lon ?? undefined, ...extra };
}

test('recette lot 2 : photos → note → rapport → validation → PDF → envoi → vérification', async (t) => {
  const url = await demarrer(t);
  const api = client(url);
  const { corps: chantiers } = await api('/api/chantiers');
  const palmeraie = chantiers.find((c) => c.nom === 'Résidence Palmeraie');
  assert.ok(palmeraie, 'chantier de démonstration attendu');
  const id = palmeraie.id;

  // Cas 1 et 2 : deux photos, une avec EXIF (date de la photo), une sans (date d'ajout).
  const avecExif = await api(`/api/chantiers/${id}/photos`, corpsPhoto('01-facade-date-position.jpg', 'recette-photo-exif', { zone: 'Façade' }));
  const sansExif = await api(`/api/chantiers/${id}/photos`, corpsPhoto('04-murs-sans-exif.jpg', 'recette-photo-sans'));
  assert.equal(avecExif.statut, 201);
  assert.equal(sansExif.statut, 201);
  assert.equal(avecExif.corps.source_date, 'photo');
  assert.equal(avecExif.corps.prise_le, '2026-12-18T09:42:10');
  assert.equal(avecExif.corps.lat, 9.70831);
  assert.equal(sansExif.corps.source_date, 'ajout');

  // Cas 4 : une note Bloquant, puis levée.
  const note = await api(`/api/chantiers/${id}/notes`, { cle: 'recette-bloquant-1', type: 'blocage', texte: 'Grue en panne' });
  assert.equal(note.statut, 201);
  const levee = await api(`/api/notes/${note.corps.id}/lever`, {});
  assert.equal(levee.statut, 200);
  assert.ok(levee.corps.levee_le > 0);

  // Cas 5 : préparer le rapport — sections, ciment du stock, photos groupées par zone.
  const prepare = await api(`/api/chantiers/${id}/rapports`, {});
  assert.equal(prepare.statut, 201);
  const rapport = prepare.corps;
  assert.equal(rapport.statut, 'brouillon');
  assert.deepEqual(rapport.contenu.materiaux.find((m) => m.article.startsWith('Ciment')).quantite, 35);
  assert.deepEqual(rapport.contenu.photos_par_zone.map((z) => z.zone), ['Étage 1', 'Façade', 'Sans zone']);
  assert.ok(rapport.contenu.bloquants.some((b) => b.texte === 'Grue en panne' && b.levee_le));

  // Cas 6 : décocher une photo, régler l'avancement à 60 % : l'aperçu suit.
  const regle = await api(`/api/rapports/${rapport.id}`, { exclusions: [`photo:${sansExif.corps.id}`], avancement: 60 }, 'PATCH');
  assert.equal(regle.statut, 200);
  assert.equal(regle.corps.contenu.avancement.pourcentage, 60);
  assert.equal(regle.corps.contenu.compte.photos, rapport.contenu.compte.photos - 1);
  assert.equal(regle.corps.elements.find((e) => e.genre === 'photo' && e.id === sansExif.corps.id).inclus, false);

  // Cas 7 : valider avec son nom → numéro RAP-…, plus rien de modifiable.
  const valide = await api(`/api/rapports/${rapport.id}/valider`, { valide_par: 'Ams Recette' });
  assert.equal(valide.statut, 200);
  assert.match(valide.corps.numero, /^RAP-\d{4}-0002$/);
  assert.equal(valide.corps.statut, 'valide');
  const apres = await api(`/api/rapports/${rapport.id}`, { avancement: 80 }, 'PATCH');
  assert.equal(apres.statut, 409, 'PATCH après validation refusé');

  // Cas 8 : télécharger le PDF — « %PDF », empreinte en en-tête = SHA-256 du fichier.
  const telechargement = await fetch(`${url}/api/rapports/${rapport.id}/pdf`);
  assert.equal(telechargement.status, 200);
  const pdf = Buffer.from(await telechargement.arrayBuffer());
  assert.equal(pdf.subarray(0, 4).toString('latin1'), '%PDF');
  assert.equal(telechargement.headers.get('x-empreinte'), createHash('sha256').update(pdf).digest('hex'));
  assert.ok(pdf.toString('latin1').includes('Ams Recette'), 'pied de page « validé par … »');

  // Cas 9 : « J'ai envoyé le rapport » → trace « Envoyé le … (WhatsApp) ».
  const envoi = await api(`/api/rapports/${rapport.id}/envois`, { canal: 'whatsapp', destinataire: 'Société Immobilière Kaba' });
  assert.equal(envoi.statut, 201);
  const relu = await api(`/api/rapports/${rapport.id}`);
  assert.match(relu.corps.trace, /Envoyé le .* \(WhatsApp\)/);

  // Cas 10 : vérifier le PDF téléchargé → reconnu ; un autre PDF → non reconnu.
  const verifier = async (octets) => (await fetch(`${url}/api/rapports/verifier`, {
    method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: octets,
  })).json();
  const ok = await verifier(pdf);
  assert.equal(ok.trouve, true);
  assert.equal(ok.rapport.numero, valide.corps.numero);
  assert.equal(ok.rapport.envois.length, 1);
  assert.deepEqual(await verifier(Buffer.from('%PDF-1.4\nune facture quelconque\n%%EOF')), { trouve: false });

  // Holdout : un seul octet modifié → non reconnu.
  const modifie = Buffer.from(pdf);
  modifie[Math.floor(modifie.length / 2)] ^= 0x01;
  assert.deepEqual(await verifier(modifie), { trouve: false });

  // Le rapport ancien du seed reste reconnu, lui aussi.
  const { corps: liste } = await api(`/api/chantiers/${id}/rapports`);
  assert.deepEqual(liste.map((r) => r.etat), ['envoye', 'envoye']);

  const sante = await fetch(`${url}/health`);
  assert.equal(sante.status, 200);
});

test('holdouts lot 2 : double envoi même clé, date EXIF 2031 ignorée, /health 200', async (t) => {
  const url = await demarrer(t);
  const api = client(url);
  const id = 1;
  const avant = (await api(`/api/chantiers/${id}/journal`)).corps.length;

  // Double envoi avec la même clé (réseau qui coupe après l'envoi) : une seule photo.
  const corps = corpsPhoto('05-vue-chantier-sans-exif.jpg', 'holdout-meme-cle-1');
  const premier = await api(`/api/chantiers/${id}/photos`, corps);
  const second = await api(`/api/chantiers/${id}/photos`, corps);
  assert.equal(premier.statut, 201);
  assert.equal(second.statut, 200);
  assert.equal(second.corps.id, premier.corps.id);
  assert.equal((await api(`/api/chantiers/${id}/journal`)).corps.length, avant + 1);

  // Date EXIF en 2031 (horloge d'appareil déréglée) : ignorée, date d'ajout retenue, aucune erreur.
  const futur = await api(`/api/chantiers/${id}/photos`, corpsPhoto('03-dalle-date-seule.jpg', 'holdout-date-2031', { prise_le: '2031-05-01T10:00:00' }));
  assert.equal(futur.statut, 201);
  assert.equal(futur.corps.source_date, 'ajout');
  assert.equal(futur.corps.prise_le, null);

  assert.equal((await fetch(`${url}/health`)).status, 200);
});
