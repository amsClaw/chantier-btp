import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DocumentPdf, couperLignes, largeurTexte, versWinAnsi } from '../src/rapport/pdf.js';
import { pdfDuRapport } from '../src/rapport/mise-en-page.js';
import { nomDeFichier } from '../src/routes/preuve.js';
import { startServer } from '../src/server.js';

/* ------------------------------------------------------------------ */
/* Aides de test.                                                      */
/* ------------------------------------------------------------------ */

/** Petit JPEG valide (SOI + SOF0 + EOI), `composantes` 1 (gris) ou 3 (couleur). */
function jpegMinimal(largeur = 16, hauteur = 12, composantes = 1) {
  const comp = [];
  for (let i = 1; i <= composantes; i += 1) comp.push(i, 0x11, 0x00);
  const longueur = 8 + 3 * composantes;
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xc0, 0x00, longueur, 0x08,
    (hauteur >> 8) & 0xff, hauteur & 0xff, (largeur >> 8) & 0xff, largeur & 0xff,
    composantes, ...comp, 0xff, 0xd9,
  ]);
}

const sha256 = (octets) => createHash('sha256').update(octets).digest('hex');

async function demarrer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-preuve-'));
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
  return { status: res.status, json };
}

async function telecharger(url, id) {
  const res = await fetch(`${url}/api/rapports/${id}/pdf`);
  return { res, octets: Buffer.from(await res.arrayBuffer()) };
}

async function verifier(url, octets, type = 'application/pdf') {
  const res = await fetch(`${url}/api/rapports/verifier`, { method: 'POST', headers: { 'content-type': type }, body: octets });
  return { status: res.status, json: await res.json() };
}

/** Chantier « Résidence Palmeraie » avec `photos` photos et une note, brouillon prêt. */
async function brouillon(t, { photos = 1, legende = 'Coulage dalle étage 1' } = {}) {
  const instance = await demarrer();
  t.after(() => instance.close());
  const { url } = instance;
  const client = await api(url, '/api/clients', { methode: 'POST', corps: { nom: 'Société Immobilière Kaba' } });
  const chantier = await api(url, '/api/chantiers', {
    methode: 'POST', corps: { client_id: client.json.id, nom: 'Résidence Palmeraie', lieu: 'Kagbélen', date_debut: '2026-01-01' },
  });
  for (let i = 0; i < photos; i += 1) {
    const r = await api(url, `/api/chantiers/${chantier.json.id}/photos`, {
      methode: 'POST',
      corps: {
        cle: `photo-cle-${i}`, zone: i % 2 ? 'Façade' : 'Étage 1', legende, prise_le: `2026-05-0${(i % 9) + 1}T14:32:00`,
        image: jpegMinimal(40 + i, 30).toString('base64'), vignette: jpegMinimal(4, 4).toString('base64'),
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
  }
  await api(url, `/api/chantiers/${chantier.json.id}/notes`, {
    methode: 'POST', corps: { cle: 'note-cle-1', type: 'blocage', texte: 'Pas de ciment livré 🚚' },
  });
  const rapport = await api(url, `/api/chantiers/${chantier.json.id}/rapports`, { methode: 'POST' });
  assert.equal(rapport.status, 201);
  return { instance, url, chantier: chantier.json, rapport: rapport.json };
}

async function valide(t, options) {
  const ctx = await brouillon(t, options);
  const v = await api(ctx.url, `/api/rapports/${ctx.rapport.id}/valider`, { methode: 'POST', corps: { valide_par: 'Mamadou Camara' } });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  return { ...ctx, rapport: v.json };
}

/** Vérifie la table xref : chaque décalage « n » pointe sur « <num> 0 obj ». */
function verifierXref(pdf) {
  const texte = pdf.toString('latin1');
  const debut = Number(/startxref\n(\d+)\n%%EOF$/.exec(texte)[1]);
  assert.equal(texte.slice(debut, debut + 4), 'xref');
  const [, premier, nombre] = /^xref\n(\d+) (\d+)\n/.exec(texte.slice(debut));
  assert.equal(Number(premier), 0);
  const entrees = texte.slice(debut).split('\n').slice(2, 2 + Number(nombre));
  assert.equal(entrees[0], '0000000000 65535 f ');
  for (let i = 1; i < entrees.length; i += 1) {
    const decalage = Number(entrees[i].slice(0, 10));
    assert.ok(entrees[i].endsWith(' 00000 n '), entrees[i]);
    assert.equal(texte.slice(decalage, decalage + `${i} 0 obj`.length), `${i} 0 obj`, `objet ${i}`);
  }
  assert.match(texte, new RegExp(`/Size ${nombre} /Root 1 0 R`));
}

/* ------------------------------------------------------------------ */
/* Écrivain PDF.                                                       */
/* ------------------------------------------------------------------ */

test('versWinAnsi : accents, œ, ’, « », € en octets WinAnsi ; émoji et non-latin → « ? »', () => {
  assert.deepEqual([...versWinAnsi('é')], [0xe9]);
  assert.deepEqual([...versWinAnsi('œ’«»€')], [0x9c, 0x92, 0xab, 0xbb, 0x80]);
  assert.equal(versWinAnsi('ok 🚚 Ж').toString('latin1'), 'ok ? ?');
  assert.deepEqual([...versWinAnsi('e\u0301')], [0xe9], 'forme décomposée normalisée');
});

test('écrivain PDF : en-tête, %%EOF, xref cohérente, parenthèses et antislash échappés, déterministe', () => {
  const fabriquer = () => {
    const doc = new DocumentPdf();
    const page = doc.ajouterPage();
    doc.texte(page, 50, 60, 'Texte (entre) parenthèses \\ fin');
    doc.rectangle(page, 50, 80, 100, 10, [0.2, 0.4, 0.6]);
    const image = doc.ajouterImage(jpegMinimal(20, 10, 3));
    doc.dessinerImage(page, image, 50, 100, 200, 100);
    doc.ajouterPage();
    return doc.enOctets();
  };
  const pdf = fabriquer();
  assert.equal(pdf.subarray(0, 8).toString('latin1'), '%PDF-1.4');
  assert.ok(pdf.toString('latin1').endsWith('%%EOF'));
  verifierXref(pdf);
  const texte = pdf.toString('latin1');
  assert.ok(texte.includes('(Texte \\(entre\\) parenth\xe8ses \\\\ fin) Tj'));
  assert.ok(texte.includes('/ColorSpace /DeviceRGB'));
  assert.ok(texte.includes('/Count 2'));
  assert.ok(!/CreationDate|\/ID/.test(texte));
  assert.ok(fabriquer().equals(pdf), 'mêmes entrées → mêmes octets');
});

test('largeurs Helvetica : coupe au mot sans dépasser la largeur', () => {
  assert.equal(largeurTexte('a', 10), 5.56);
  assert.ok(largeurTexte('W', 10, true) > largeurTexte('i', 10, true));
  const lignes = couperLignes('Coulage de la dalle du premier étage terminé avant la pluie', 120, 10);
  assert.ok(lignes.length > 1);
  for (const l of lignes) assert.ok(largeurTexte(l, 10) <= 120, l);
  assert.equal(lignes.join(' '), 'Coulage de la dalle du premier étage terminé avant la pluie');
});

test('mise en page : matériaux absents, saut de page sur 12 photos, pied de page n/N sur chaque page', () => {
  const photos = Array.from({ length: 12 }, (_, i) => ({
    photo_id: i + 1, legende: `Photo ${i + 1}`, date: '2026-05-01T10:00:00', source_date: 'photo', lat: 9.5, lon: -13.7,
  }));
  const contenu = {
    entete: { titre: 'Rapport de chantier', chantier: 'Résidence Palmeraie', lieu: 'Kagbélen', client: 'Kaba', du: '2026-05-01', au: '2026-05-31' },
    avancement: { pourcentage: 40, mot_du_chef: 'RAS' },
    travaux: [], bloquants: [], materiaux: [], photos_par_zone: [{ zone: 'Façade', photos }], compte: { photos: 12, notes: 0 },
  };
  const rapport = { numero: 'RAP-2026-0007', valide_par: 'Awa', valide_le: Date.parse('2026-05-31T12:00:00Z') };
  const pdf = pdfDuRapport(contenu, rapport, () => jpegMinimal(160, 120, 3));
  const texte = pdf.toString('latin1');
  const pages = Number(/\/Count (\d+)/.exec(texte)[1]);
  assert.ok(pages >= 3, `${pages} pages`);
  for (let n = 1; n <= pages; n += 1) assert.ok(texte.includes(`page ${n}/${pages}`), `pied de page ${n}`);
  assert.ok(texte.includes(Buffer.from('Aucune sortie de stock enregistrée sur la période', 'latin1').toString('latin1')));
  assert.ok(texte.includes('Position : 9.50000, -13.70000'));
  assert.equal(texte.match(/\/DCTDecode/g).length, 12);
  verifierXref(pdf);
});

/* ------------------------------------------------------------------ */
/* Validation, téléchargement, envois, vérification (API).             */
/* ------------------------------------------------------------------ */

test('PDF validé : %PDF-1.4…%%EOF, xref, « Matériaux utilisés », validateur, « é » en 0xE9, émoji → ?', async (t) => {
  const { url, rapport } = await valide(t);
  const { res, octets } = await telecharger(url, rapport.id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(octets.subarray(0, 8).toString('latin1'), '%PDF-1.4');
  assert.ok(octets.toString('latin1').endsWith('%%EOF'));
  verifierXref(octets);
  assert.ok(octets.includes(Buffer.from('Matériaux utilisés', 'latin1')));
  assert.ok(octets.includes(Buffer.from('Mamadou Camara', 'latin1')));
  assert.ok(octets.includes(0xe9));
  assert.ok(octets.includes(Buffer.from('Pas de ciment livr\xe9 ?', 'latin1')), 'émoji remplacé par ?');
  assert.ok(octets.includes(Buffer.from(`${rapport.numero} \x97 valid\xe9 par Mamadou Camara le `, 'latin1')));
  assert.ok(octets.includes(Buffer.from('page 1/1', 'latin1')));
});

test('5 photos → 5 objets /DCTDecode ; nom de fichier sans accents ni espaces', async (t) => {
  const { url, rapport } = await valide(t, { photos: 5 });
  const { res, octets } = await telecharger(url, rapport.id);
  assert.equal(octets.toString('latin1').match(/\/Filter \/DCTDecode/g).length, 5);
  assert.ok(octets.toString('latin1').includes('/ColorSpace /DeviceGray'));
  assert.equal(res.headers.get('content-disposition'), `attachment; filename="${rapport.numero}-residence-palmeraie.pdf"`);
  assert.equal(nomDeFichier('Œuvre « Étage 1 »'), 'oeuvre-etage-1');
});

test('deux téléchargements → mêmes octets ; empreinte = X-Empreinte = base = GET /api/rapports/:id', async (t) => {
  const { instance, url, rapport } = await valide(t);
  const a = await telecharger(url, rapport.id);
  const b = await telecharger(url, rapport.id);
  assert.ok(a.octets.equals(b.octets));
  const empreinte = sha256(a.octets);
  assert.match(empreinte, /^[0-9a-f]{64}$/);
  assert.equal(a.res.headers.get('x-empreinte'), empreinte);
  assert.equal(instance.db.prepare('SELECT empreinte FROM rapports_chantier WHERE id = ?').get(rapport.id).empreinte, empreinte);
  assert.equal(rapport.empreinte, empreinte);
  assert.equal(rapport.etat, 'valide');
  assert.match(rapport.trace, /^Généré le \d{2}\/\d{2}\/\d{4} à \d{2}h\d{2} · Validé par Mamadou Camara le \d{2}\/\d{2}\/\d{4} à \d{2}h\d{2}$/);
});

test('vérification : PDF téléchargé → trouve ; un octet modifié → non trouvé ; corps vide ou non PDF → 400', async (t) => {
  const { url, rapport } = await valide(t);
  const { octets } = await telecharger(url, rapport.id);
  const ok = await verifier(url, octets);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.trouve, true);
  assert.deepEqual(
    { id: ok.json.rapport.id, numero: ok.json.rapport.numero, chantier: ok.json.rapport.chantier, valide_par: ok.json.rapport.valide_par },
    { id: rapport.id, numero: rapport.numero, chantier: 'Résidence Palmeraie', valide_par: 'Mamadou Camara' },
  );
  assert.equal(ok.json.rapport.valide_le, rapport.valide_le);
  assert.deepEqual(ok.json.rapport.envois, []);
  assert.equal(ok.json.rapport.remplace_par_numero, null);

  const modifie = Buffer.from(octets);
  modifie[Math.floor(modifie.length / 2)] ^= 0x01;
  assert.deepEqual((await verifier(url, modifie)).json, { trouve: false });

  assert.equal((await verifier(url, Buffer.alloc(0))).status, 400);
  assert.equal((await verifier(url, Buffer.from('bonjour'))).status, 400);
  assert.equal((await api(url, '/health')).status, 200);
});

test('brouillon : PDF → 409, envoi → 409, état brouillon et trace « Généré le … » seule', async (t) => {
  const { url, rapport } = await brouillon(t);
  const pdf = await api(url, `/api/rapports/${rapport.id}/pdf`);
  assert.equal(pdf.status, 409);
  assert.equal(pdf.json.error, 'Validez le rapport avant de le télécharger');
  const envoi = await api(url, `/api/rapports/${rapport.id}/envois`, { methode: 'POST', corps: { canal: 'whatsapp' } });
  assert.equal(envoi.status, 409);
  assert.equal(rapport.etat, 'brouillon');
  assert.equal(rapport.empreinte, null);
  assert.deepEqual(rapport.envois, []);
  assert.match(rapport.trace, /^Généré le \d{2}\/\d{2}\/\d{4} à \d{2}h\d{2}$/);
  assert.equal((await api(url, '/api/rapports/999/pdf')).status, 404);
});

test('deux envois listés, état « envoye », trace et liste à jour, vérification avec envois', async (t) => {
  const { url, chantier, rapport } = await valide(t);
  const e1 = await api(url, `/api/rapports/${rapport.id}/envois`, { methode: 'POST', corps: { canal: 'whatsapp', destinataire: 'M. Kaba' } });
  assert.equal(e1.status, 201);
  const e2 = await api(url, `/api/rapports/${rapport.id}/envois`, { methode: 'POST', corps: { canal: 'partage' } });
  assert.equal(e2.json.length, 2);
  assert.deepEqual(e2.json.map((e) => [e.canal, e.destinataire]), [['whatsapp', 'M. Kaba'], ['partage', null]]);
  assert.ok(e2.json.every((e) => Number.isInteger(e.envoye_le)));

  const lu = await api(url, `/api/rapports/${rapport.id}`);
  assert.equal(lu.json.etat, 'envoye');
  assert.equal(lu.json.envois.length, 2);
  assert.match(lu.json.trace, / · Envoyé le \d{2}\/\d{2}\/\d{4} à \d{2}h\d{2} \(Partage\)$/);
  const liste = await api(url, `/api/chantiers/${chantier.id}/rapports`);
  assert.equal(liste.json[0].etat, 'envoye');
  assert.equal(liste.json[0].empreinte, rapport.empreinte);
  assert.equal(liste.json[0].envois.length, 2);

  const { octets } = await telecharger(url, rapport.id);
  assert.equal((await verifier(url, octets)).json.rapport.envois.length, 2);

  const mauvais = await api(url, `/api/rapports/${rapport.id}/envois`, { methode: 'POST', corps: { canal: 'sms' } });
  assert.equal(mauvais.status, 400);
  const long = await api(url, `/api/rapports/${rapport.id}/envois`, { methode: 'POST', corps: { canal: 'autre', destinataire: 'x'.repeat(81) } });
  assert.equal(long.status, 400);
});

test('échec simulé de fabrication du PDF → 500 JSON, le rapport reste brouillon sans numéro', async (t) => {
  const { instance, url, rapport } = await brouillon(t);
  instance.app.locals.fabriquerPdf = () => {
    throw new Error('panne simulée');
  };
  const erreurConsole = console.error;
  console.error = () => {};
  const v = await api(url, `/api/rapports/${rapport.id}/valider`, { methode: 'POST', corps: { valide_par: 'Mamadou Camara' } });
  console.error = erreurConsole;
  assert.equal(v.status, 500);
  assert.match(v.json.error, /reste en brouillon/);
  const ligne = instance.db.prepare('SELECT statut, numero, pdf, empreinte FROM rapports_chantier WHERE id = ?').get(rapport.id);
  assert.deepEqual({ ...ligne }, { statut: 'brouillon', numero: null, pdf: null, empreinte: null });

  delete instance.app.locals.fabriquerPdf;
  const ok = await api(url, `/api/rapports/${rapport.id}/valider`, { methode: 'POST', corps: { valide_par: 'Mamadou Camara' } });
  assert.equal(ok.status, 200);
  assert.match(ok.json.numero, /^RAP-\d{4}-0001$/);
});

test('rapport corrigé validé : l\'ancien PDF reste vérifiable avec remplace_par_numero', async (t) => {
  const { url, rapport } = await valide(t);
  const { octets } = await telecharger(url, rapport.id);
  const corrige = await api(url, `/api/rapports/${rapport.id}/corriger`, { methode: 'POST' });
  await api(url, `/api/rapports/${corrige.json.id}/valider`, { methode: 'POST', corps: { valide_par: 'Awa Diallo' } });
  const v = await verifier(url, octets);
  assert.equal(v.json.trouve, true);
  assert.match(v.json.rapport.remplace_par_numero, /^RAP-\d{4}-0002$/);
});
