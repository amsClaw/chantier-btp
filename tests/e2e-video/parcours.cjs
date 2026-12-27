// Parcours filmé du lot 2 (H14) : un chef de chantier, sur son téléphone (375 × 667), fait le
// rapport de « Résidence Palmeraie » de bout en bout, sur la base de démonstration du seed.
//   URL_APP=http://localhost:8080 node tests/e2e-video/parcours.cjs
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { filmer } = require('./outil.cjs');

const PHOTOS = path.join(__dirname, '..', '..', 'scripts', 'demo', 'photos');
const LEGENDE = 'Parcours filmé';
const VALIDATEUR = 'Ams (parcours filmé)';

filmer(async ({ page, etape, URL_APP, dansLEcran, SORTIE }) => {
  const journal = page.locator('#vue-journal');
  const rapport = page.locator('#rapport-corps');
  const etat = { pdf: null, photosAvant: 0, numero: '' };
  const attendrePatch = () => page.waitForResponse((r) => /\/api\/rapports\/\d+$/.test(r.url()) && r.request().method() === 'PATCH');

  await etape('Ouvrir l’application : la liste des chantiers', async () => {
    await page.goto(URL_APP);
    await dansLEcran(page, page.locator('.carte', { hasText: 'Résidence Palmeraie' }), 'La carte « Résidence Palmeraie »');
  });

  await etape('Toucher « Journal et rapports » de Résidence Palmeraie', async () => {
    await page.locator('[data-journal-chantier][data-nom="Résidence Palmeraie"]').click();
    await page.locator('#titre-journal', { hasText: 'Journal — Résidence Palmeraie' }).waitFor();
    await dansLEcran(page, page.locator('#journal-ajouter-photos'), '« Ajouter des photos »');
    if ((await page.locator('#journal-fil > li').count()) < 10) throw new Error('le journal de démonstration devrait contenir 10 éléments');
  });

  await etape('Le rapport déjà envoyé de la démo apparaît dans « Rapports »', async () => {
    const carte = page.locator('#liste-rapports .carte', { hasText: /RAP-\d{4}-0001/ });
    await dansLEcran(page, carte.locator('.badge', { hasText: 'Envoyé' }), 'Le badge « Envoyé »');
    if (!(await carte.innerText()).includes('Mamadou Camara')) throw new Error('validateur « Mamadou Camara » absent de la trace');
  });

  await etape('Choisir 2 photos de démonstration (une avec EXIF, une sans)', async () => {
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.locator('#journal-ajouter-photos').click();
    await page.locator('#photos-fichiers').setInputFiles([
      path.join(PHOTOS, '01-facade-date-position.jpg'), path.join(PHOTOS, '04-murs-sans-exif.jpg'),
    ]);
    await page.locator('#photos-legende').fill(LEGENDE);
    await dansLEcran(page, page.locator('#photos-envoyer'), '« Envoyer les photos »');
  });

  await etape('Envoyer : les photos partent une par une (1 / 2 puis 2 / 2 envoyées)', async () => {
    await page.evaluate(() => {
      window.__compteurs = [];
      new MutationObserver(() => window.__compteurs.push(document.querySelector('#photos-compteur').textContent))
        .observe(document.querySelector('#photos-compteur'), { childList: true, characterData: true, subtree: true });
    });
    await page.locator('#photos-envoyer').click();
    await page.locator('#etat-reseau', { hasText: 'Photos ajoutées au journal' }).waitFor({ timeout: 20000 });
    const vus = await page.evaluate(() => window.__compteurs);
    for (const attendu of ['1 / 2 envoyées', '2 / 2 envoyées']) {
      if (!vus.includes(attendu)) throw new Error(`compteur « ${attendu} » jamais affiché (vu : ${vus.join(' | ')})`);
    }
    if (await page.locator('#dialogue-photos').isVisible()) throw new Error('la fenêtre d’envoi devrait se fermer');
  });

  await etape('Badge « date de la photo » sur la photo avec EXIF', async () => {
    const photos = journal.locator('.fil__photo', { hasText: LEGENDE });
    if ((await photos.count()) !== 2) throw new Error(`2 photos « ${LEGENDE} » attendues, ${await photos.count()} trouvées`);
    await dansLEcran(page, photos.locator('.badge--exif', { hasText: 'date de la photo' }), 'Le badge « date de la photo »');
  });

  await etape('Badge « date d’ajout » sur la photo sans EXIF', async () => {
    const photo = journal.locator('.fil__photo', { hasText: LEGENDE }).filter({ has: page.locator('.badge--ajout') });
    await dansLEcran(page, photo.locator('.badge--ajout', { hasText: 'date d\'ajout' }), 'Le badge « date d’ajout »');
  });

  await etape('Ajouter une note Bloquant', async () => {
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.locator('#journal-ajouter-note').click();
    await page.locator('#form-note input[value="blocage"]').check();
    await page.locator('#note-texte').fill('Parcours filmé : coffrage de l’escalier à reprendre');
    await page.locator('#note-enregistrer').click();
    const note = journal.locator('.fil__note', { hasText: 'coffrage de l’escalier' });
    await dansLEcran(page, note.locator('.badge--blocage', { hasText: 'Bloquant' }), 'Le badge « Bloquant » de la note');
    await dansLEcran(page, note.locator('[data-lever-note]'), '« Marquer comme levé »');
  });

  await etape('Préparer le rapport : sections dans l’ordre, ciment du stock', async () => {
    await page.locator('#rapport-preparer').click();
    await page.locator('#vue-rapport').waitFor({ state: 'visible' });
    const titres = await rapport.locator('.apercu h3').allInnerTexts();
    const ordre = ['Avancement', 'Travaux réalisés', 'Points bloquants', 'Matériaux utilisés', 'Photos'];
    if (titres.slice(-5).join('|') !== ordre.join('|')) throw new Error(`sections : ${titres.join(' | ')}`);
    await dansLEcran(page, rapport.locator('p', { hasText: 'Ciment CIM II 42,5 — 35 sac' }), 'La ligne « Ciment … 35 sac »');
  });

  await etape('Les photos sont groupées par zone', async () => {
    const zones = await rapport.locator('.apercu h4').allInnerTexts();
    if (zones.join('|') !== 'Étage 1|Façade|Sans zone') throw new Error(`zones : ${zones.join(' | ')}`);
    await dansLEcran(page, rapport.locator('.apercu h4', { hasText: 'Sans zone' }), 'Le groupe « Sans zone »');
  });

  await etape('Décocher une photo : elle sort du rapport', async () => {
    const cases = rapport.locator('[data-inclusion^="photo:"]');
    etat.photosAvant = await cases.count();
    const cle = await cases.first().getAttribute('data-inclusion');
    await cases.first().scrollIntoViewIfNeeded();
    await Promise.all([attendrePatch(), cases.first().uncheck()]);
    const reaffichee = rapport.locator(`[data-inclusion="${cle}"]`);
    await dansLEcran(page, reaffichee, 'La case décochée');
    if (await reaffichee.isChecked()) throw new Error('la case devrait rester décochée après enregistrement');
  });

  await etape('Régler l’avancement à 60 % : l’aperçu suit', async () => {
    const champ = rapport.locator('[data-champ="avancement"]');
    await champ.scrollIntoViewIfNeeded();
    await champ.fill('60');
    await Promise.all([attendrePatch(), champ.press('Tab')]);
    await dansLEcran(page, rapport.locator('.apercu p', { hasText: /^60 %$/ }), 'L’avancement « 60 % » dans l’aperçu');
  });

  await etape('Valider avec son nom : numéro RAP-…, plus rien de modifiable', async () => {
    await rapport.locator('[data-valider]').click();
    await page.locator('#validation-nom').fill(VALIDATEUR);
    await page.locator('#form-validation button[type="submit"]').click();
    const numero = rapport.locator('.rapport__numero');
    await numero.waitFor();
    etat.numero = (await numero.innerText()).trim();
    if (!/^RAP-\d{4}-0002$/.test(etat.numero)) throw new Error(`numéro inattendu : ${etat.numero}`);
    if ((await rapport.locator('input, textarea').count()) > 0) throw new Error('des champs restent modifiables');
    if (!(await rapport.locator('.rapport__trace').first().innerText()).includes(`Validé par ${VALIDATEUR}`)) throw new Error('trace « Validé par … » absente');
    const photosApres = await rapport.locator('.apercu .apercu__photo').count();
    if (photosApres !== etat.photosAvant - 1) throw new Error(`${photosApres} photos dans le rapport validé, ${etat.photosAvant - 1} attendues`);
    await dansLEcran(page, numero, 'Le numéro du rapport');
  });

  await etape('Télécharger le PDF : « %PDF » et empreinte X-Empreinte', async () => {
    const lien = rapport.locator('a', { hasText: 'Télécharger le PDF' });
    await dansLEcran(page, lien, '« Télécharger le PDF »');
    const [telechargement] = await Promise.all([page.waitForEvent('download'), lien.click()]);
    etat.pdf = path.join(SORTIE, 'rapport-parcours.pdf');
    await telechargement.saveAs(etat.pdf);
    const octets = fs.readFileSync(etat.pdf);
    if (octets.subarray(0, 4).toString('latin1') !== '%PDF') throw new Error('le fichier téléchargé n’est pas un PDF');
    const reponse = await page.request.get(`${URL_APP}${await lien.getAttribute('href')}`);
    const empreinte = reponse.headers()['x-empreinte'];
    const calculee = crypto.createHash('sha256').update(octets).digest('hex');
    if (empreinte !== calculee) throw new Error(`X-Empreinte ${empreinte} ≠ SHA-256 du fichier ${calculee}`);
  });

  await etape('« Ouvrir WhatsApp » vise le client avec le message prérempli', async () => {
    const lien = rapport.locator('a', { hasText: 'Ouvrir WhatsApp' });
    await dansLEcran(page, lien, '« Ouvrir WhatsApp »');
    const href = await lien.getAttribute('href');
    if (!href.startsWith('https://wa.me/224622451807?text=')) throw new Error(`lien WhatsApp inattendu : ${href}`);
    if (!decodeURIComponent(href).includes(etat.numero)) throw new Error('le message ne cite pas le numéro du rapport');
  }, { capture: false });

  await etape('« J’ai envoyé le rapport » : trace « Envoyé le … (WhatsApp) »', async () => {
    await rapport.locator('[data-envoyer]').click();
    await page.locator('#form-envoi button[type="submit"]').click();
    await dansLEcran(page, rapport.locator('.rapport__trace', { hasText: /Envoyé le .* \(WhatsApp\)/ }), 'La trace d’envoi');
  });

  await etape('Vérifier un PDF avec le PDF téléchargé : ✅', async () => {
    await page.locator('#rapport-retour').click();
    await page.locator('#rapport-verifier').click();
    await page.locator('#verifier-fichier').setInputFiles(etat.pdf);
    const resultat = page.locator('#verifier-resultat', { hasText: '✅' });
    await dansLEcran(page, resultat, 'Le résultat ✅');
    if (!(await resultat.innerText()).includes(etat.numero)) throw new Error('le résultat ne cite pas le numéro du rapport');
  });

  await etape('Vérifier un autre PDF : ❌', async () => {
    const autre = path.join(SORTIE, 'autre.pdf');
    fs.writeFileSync(autre, '%PDF-1.4\n% un PDF qui ne vient pas de l’application\n%%EOF\n');
    await page.locator('#verifier-fichier').setInputFiles(autre);
    await dansLEcran(page, page.locator('#verifier-resultat', { hasText: '❌' }), 'Le résultat ❌');
  });
});
