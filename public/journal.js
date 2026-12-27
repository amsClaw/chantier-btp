/* Écran « Journal » d'un chantier (H10) : photos et notes ajoutées depuis le téléphone,
 * même avec une connexion faible. Ouvert depuis la carte d'un chantier (D1 : pas d'onglet).
 * Photos réduites dans un canvas, envoyées une par une avec une clé anti-double (E5) :
 * un échec garde la photo à l'écran avec « Réessayer », qui renvoie la même clé. */
import { lireExif } from './exif.js';
import { echapper } from './app.js';
import { chargerBlocRapports } from './rapports.js';

const LECTURE_EXIF = 128 * 1024;
const PHOTO = { cote: 1280, qualite: 0.7 };
const VIGNETTE = { cote: 240, qualite: 0.6 };
const PAGE = 50;
const RETRAIT = 'Cette photo ne sera plus proposée dans les prochains rapports.';
const $ = (selecteur) => document.querySelector(selecteur);

const etat = { chantierId: null, nom: '', elements: [], lot: [], envoiEnCours: false, cleNote: null, photoModifiee: null };

/** Clé anti-double générée par le téléphone : [A-Za-z0-9_-], 8 à 64 caractères. */
export function nouvelleCle() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** « 2026-12-05T14:32:… » → « 05/12/2026 à 14h32 » (heure telle qu'enregistrée, sans fuseau). */
export function dateLisible(valeur) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(valeur ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]} à ${m[4]}h${m[5]}` : '';
}

/** Message dans le bandeau supérieur (même zone que le reste de l'application). */
function signaler(texte, type = 'info') {
  const bandeau = $('#etat-reseau');
  if (!bandeau) return;
  bandeau.textContent = texte;
  bandeau.dataset.etat = type;
}

/** Appel JSON. L'erreur porte `statut` : 0 = réseau coupé, sinon le code HTTP. */
async function appel(chemin, corps, methode = 'POST') {
  const options = corps === undefined ? undefined
    : { method: methode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) };
  let reponse;
  try {
    reponse = await fetch(chemin, options);
  } catch {
    throw Object.assign(new Error('Connexion impossible : vérifiez le réseau puis réessayez.'), { statut: 0 });
  }
  const donnees = await reponse.json().catch(() => null);
  if (!reponse.ok) {
    const texte = reponse.status >= 500 ? 'Le serveur ne répond pas correctement, réessayez.' : (donnees && donnees.error) || `Erreur ${reponse.status}`;
    throw Object.assign(new Error(texte), { statut: reponse.status });
  }
  return donnees;
}

/** Vrai si l'échec vaut la peine d'être renvoyé (réseau coupé ou erreur 5xx). */
const reessayable = (erreur) => !erreur.statut || erreur.statut >= 500;

/* --- Ouverture de l'écran -------------------------------------------------- */
export async function ouvrirJournal(id, nom) {
  etat.chantierId = Number(id);
  etat.nom = String(nom || 'Chantier');
  etat.elements = [];
  for (const section of document.querySelectorAll('.vue')) section.hidden = section.id !== 'vue-journal';
  $('#titre-vue').textContent = etat.nom;
  $('#titre-journal').textContent = `Journal — ${etat.nom}`;
  $('#journal-fil').innerHTML = '';
  window.scrollTo({ top: 0 });
  await Promise.all([chargerFil(), chargerZones(), chargerBlocRapports(id)]).catch((erreur) => signaler(erreur.message, 'erreur'));
}

async function chargerZones() {
  const zones = await appel(`/api/chantiers/${etat.chantierId}/zones`);
  $('#journal-zones').innerHTML = zones.map((zone) => `<option value="${echapper(zone)}"></option>`).join('');
}

/** Clé de pagination du serveur : date de la photo (EXIF) sinon date d'ajout, en ms. */
function instantTri(element) {
  const t = Date.parse(element.date_effective);
  return Number.isNaN(t) ? element.ajoutee_le : t;
}

async function chargerFil({ suite = false } = {}) {
  const dernier = etat.elements[etat.elements.length - 1];
  const avant = suite && dernier ? `?avant=${instantTri(dernier)}` : '';
  const page = await appel(`/api/chantiers/${etat.chantierId}/journal${avant}`);
  const connus = new Set(etat.elements.map((e) => `${e.genre}:${e.id}`));
  etat.elements = suite ? etat.elements.concat(page.filter((e) => !connus.has(`${e.genre}:${e.id}`))) : page;
  $('#journal-plus').hidden = page.length < PAGE;
  rendreFil();
}

/* --- Rendu du fil ---------------------------------------------------------- */
function rendrePhoto(photo) {
  const source = photo.source_date === 'photo' ? 'date de la photo' : "date d'ajout";
  const position = photo.lat !== null && photo.lon !== null && photo.lat !== undefined
    ? `<p class="carte__meta">Position relevée par la photo : ${Number(photo.lat).toFixed(5)}, ${Number(photo.lon).toFixed(5)}</p>` : '';
  return `<li class="carte fil__photo">
      <a class="fil__lien" href="/api/photos/${photo.id}/image" target="_blank" rel="noopener">
        <img class="fil__vignette" src="/api/photos/${photo.id}/vignette" loading="lazy" alt="${echapper(photo.legende || 'Photo du chantier')}"></a>
      ${photo.legende ? `<p class="fil__texte">${echapper(photo.legende)}</p>` : ''}
      ${photo.zone ? `<p class="carte__meta">Zone : ${echapper(photo.zone)}</p>` : ''}
      <p class="carte__meta">${echapper(dateLisible(photo.date_effective))}</p>
      <span class="badge badge--source badge--${photo.source_date === 'photo' ? 'exif' : 'ajout'}">${echapper(source)}</span>
      ${position}
      <div class="actions">
        <button class="bouton bouton--mini" type="button" data-modifier-photo="${photo.id}">Modifier</button>
        <button class="bouton bouton--mini" type="button" data-retirer-photo="${photo.id}">Retirer</button>
      </div></li>`;
}

function rendreNote(note) {
  const bloquant = note.type === 'blocage';
  const leve = bloquant && note.levee_le
    ? `<span class="badge badge--leve">Levé le ${echapper(dateLisible(new Date(note.levee_le).toISOString()))}</span>` : '';
  return `<li class="carte fil__note">
      <div class="carte__ligne"><span class="badge badge--${bloquant ? 'blocage' : 'travaux'}">${bloquant ? 'Bloquant' : 'Travaux'}</span>${leve}</div>
      <p class="fil__texte">${echapper(note.texte)}</p>
      ${note.zone ? `<p class="carte__meta">Zone : ${echapper(note.zone)}</p>` : ''}
      <p class="carte__meta">${echapper(dateLisible(note.date_effective))}</p>
      ${bloquant && !note.levee_le ? `<div class="actions"><button class="bouton bouton--mini" type="button" data-lever-note="${note.id}">Marquer comme levé</button></div>` : ''}
    </li>`;
}

function rendreFil() {
  $('#journal-vide').hidden = etat.elements.length > 0;
  $('#journal-fil').innerHTML = etat.elements.map((e) => (e.genre === 'photo' ? rendrePhoto(e) : rendreNote(e))).join('');
}

/* --- Photos : préparation (EXIF, canvas) puis envoi une par une ----------- */
async function decoder(fichier) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(fichier, { imageOrientation: 'from-image' }); } catch { /* repli <img> */ }
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(fichier);
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Ce fichier n’est pas une photo lisible.')); };
    image.src = url;
  });
}

/** Redessine l'image dans un canvas : `cote` px au plus sur le grand côté, en JPEG. */
function reduire(source, { cote, qualite }) {
  const largeur = source.width;
  const hauteur = source.height;
  const ratio = Math.min(1, cote / Math.max(largeur, hauteur));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(largeur * ratio));
  canvas.height = Math.max(1, Math.round(hauteur * ratio));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => (blob ? resolve(blob) : reject(new Error('Réduction de la photo impossible.'))), 'image/jpeg', qualite,
  ));
}

function enBase64(blob) {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(String(lecteur.result).split(',')[1] || '');
    lecteur.onerror = () => reject(new Error('Lecture de la photo impossible.'));
    lecteur.readAsDataURL(blob);
  });
}

/** Dans cet ordre : EXIF du fichier d'origine (128 Ko), photo et vignette au canvas, clé. */
async function preparer(element) {
  const exif = lireExif(await element.fichier.slice(0, LECTURE_EXIF).arrayBuffer());
  const source = await decoder(element.fichier);
  const [photo, vignette] = [await reduire(source, PHOTO), await reduire(source, VIGNETTE)];
  if (typeof source.close === 'function') source.close();
  element.cle = nouvelleCle();
  element.apercu = URL.createObjectURL(vignette);
  element.corps = {
    cle: element.cle, image: await enBase64(photo), vignette: await enBase64(vignette),
    zone: element.zone, legende: element.legende, prise_le: exif.prise_le, lat: exif.lat, lon: exif.lon,
  };
  element.fichier = null;
}

async function envoyer(element) {
  element.statut = 'envoi';
  element.message = '';
  rendreLot();
  try {
    if (!element.corps) await preparer(element);
    await appel(`/api/chantiers/${element.chantierId}/photos`, element.corps);
    element.statut = 'ok';
  } catch (erreur) {
    element.statut = reessayable(erreur) && element.corps ? 'echec' : 'refus';
    element.message = erreur.message;
  }
  rendreLot();
}

function rendreLot() {
  const envoyees = etat.lot.filter((e) => e.statut === 'ok').length;
  $('#photos-compteur').textContent = etat.lot.length ? `${envoyees} / ${etat.lot.length} envoyées` : '';
  const libelles = { attente: 'En attente', envoi: 'Envoi…', ok: 'Envoyée', echec: 'Non envoyée', refus: 'Refusée' };
  $('#photos-envois').innerHTML = etat.lot.map((e, i) => `<li class="envoi envoi--${e.statut}">
      ${e.apercu ? `<img class="fil__vignette" src="${e.apercu}" alt="">` : '<span class="envoi__vide" aria-hidden="true">📷</span>'}
      <p class="carte__meta">${echapper(libelles[e.statut])}${e.message ? ` — ${echapper(e.message)}` : ''}</p>
      ${e.statut === 'echec' ? `<button class="bouton bouton--mini" type="button" data-reessayer="${i}">Réessayer</button>` : ''}</li>`).join('');
  const restantes = etat.lot.filter((e) => e.statut === 'echec').length;
  $('#journal-attente').hidden = restantes === 0 || etat.envoiEnCours;
  $('#journal-attente-texte').textContent = `${restantes} photo(s) non envoyée(s).`;
  const fermer = $('#photos-fermer');
  fermer.disabled = etat.envoiEnCours;
  fermer.textContent = etat.envoiEnCours ? 'Envoi en cours…' : 'Fermer';
  $('#photos-envoyer').disabled = etat.envoiEnCours;
}

/** Envoie une liste d'éléments du lot l'un après l'autre, puis met le fil à jour. */
async function envoyerLot(elements) {
  etat.envoiEnCours = true;
  rendreLot();
  for (const element of elements) await envoyer(element);
  etat.envoiEnCours = false;
  rendreLot();
  const echecs = etat.lot.filter((e) => e.statut !== 'ok').length;
  signaler(echecs ? `${echecs} photo(s) non envoyée(s)` : 'Photos ajoutées au journal', echecs ? 'erreur' : 'ok');
  if (!echecs) fermerPhotos();
  await Promise.all([chargerFil(), chargerZones()]).catch(() => {});
}

function fermerPhotos() {
  if (etat.envoiEnCours) return;
  etat.lot = etat.lot.filter((e) => e.statut === 'echec');
  rendreLot();
  $('#dialogue-photos').close();
}

/* --- Notes ----------------------------------------------------------------- */
function ouvrirNote() {
  $('#form-note').reset();
  etat.cleNote = nouvelleCle();
  $('#note-erreur').textContent = '';
  $('#note-compteur').textContent = '0 / 1000';
  $('#dialogue-note').showModal();
}

async function enregistrerNote(formulaire) {
  const bouton = $('#note-enregistrer');
  bouton.disabled = true;
  try {
    const zone = formulaire.elements.zone.value.trim();
    await appel(`/api/chantiers/${etat.chantierId}/notes`, {
      cle: etat.cleNote, type: formulaire.elements.type.value, texte: formulaire.elements.texte.value.trim(), zone: zone || undefined,
    });
    etat.cleNote = null;
    $('#dialogue-note').close();
    signaler('Note ajoutée au journal', 'ok');
    await Promise.all([chargerFil(), chargerZones()]);
  } catch (erreur) {
    // La clé est gardée : renvoyer la même note ne crée jamais de double.
    $('#note-erreur').textContent = reessayable(erreur) ? `${erreur.message} Touchez « Enregistrer » pour renvoyer.` : erreur.message;
  } finally {
    bouton.disabled = false;
  }
}

/* --- Actions du fil -------------------------------------------------------- */
async function actionFil(cible) {
  const { modifierPhoto, retirerPhoto, leverNote, reessayer } = cible.dataset;
  if (reessayer !== undefined) {
    const element = etat.lot[Number(reessayer)];
    if (element && !etat.envoiEnCours) await envoyerLot([element]);
    return;
  }
  if (modifierPhoto) {
    const photo = etat.elements.find((e) => e.genre === 'photo' && e.id === Number(modifierPhoto));
    if (!photo) return;
    etat.photoModifiee = photo.id;
    $('#modif-legende').value = photo.legende || '';
    $('#modif-zone').value = photo.zone || '';
    $('#dialogue-photo-modif').showModal();
    return;
  }
  if (retirerPhoto && !window.confirm(RETRAIT)) return;
  cible.disabled = true;
  try {
    if (retirerPhoto) await appel(`/api/photos/${retirerPhoto}/retirer`, {});
    if (leverNote) await appel(`/api/notes/${leverNote}/lever`, {});
    signaler(retirerPhoto ? 'Photo retirée du journal' : 'Point bloquant levé', 'ok');
    await chargerFil();
  } catch (erreur) {
    signaler(erreur.message, 'erreur');
    cible.disabled = false;
  }
}

/* --- Branchement ----------------------------------------------------------- */
export function brancherJournal() {
  document.addEventListener('click', (evenement) => {
    const ouvrir = evenement.target.closest('[data-journal-chantier]');
    if (ouvrir) { ouvrirJournal(ouvrir.dataset.journalChantier, ouvrir.dataset.nom); return; }
    const cible = evenement.target.closest('[data-modifier-photo], [data-retirer-photo], [data-lever-note], [data-reessayer]');
    if (cible) actionFil(cible);
  });
  $('#journal-retour').addEventListener('click', () => $('.onglet[data-vue="chantiers"]').click());
  $('#journal-plus').addEventListener('click', () => chargerFil({ suite: true }).catch((e) => signaler(e.message, 'erreur')));
  $('#journal-ajouter-photos').addEventListener('click', () => { $('#form-photos').reset(); rendreLot(); $('#dialogue-photos').showModal(); });
  $('#journal-attente-voir').addEventListener('click', () => { rendreLot(); $('#dialogue-photos').showModal(); });
  $('#journal-ajouter-note').addEventListener('click', ouvrirNote);
  $('#photos-fermer').addEventListener('click', fermerPhotos);
  // Échap ou geste « retour » : refusé pendant l'envoi.
  $('#dialogue-photos').addEventListener('cancel', (evenement) => {
    if (etat.envoiEnCours) { evenement.preventDefault(); signaler('Envoi en cours…'); }
  });
  $('#form-photos').addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    const formulaire = evenement.currentTarget;
    const fichiers = Array.from($('#photos-fichiers').files || []);
    if (fichiers.length === 0 || etat.envoiEnCours) { signaler('Choisissez au moins une photo', 'erreur'); return; }
    const zone = formulaire.elements.zone.value.trim() || undefined;
    const legende = formulaire.elements.legende.value.trim() || undefined;
    const nouveaux = fichiers.map((fichier) => ({ fichier, zone, legende, chantierId: etat.chantierId, statut: 'attente', message: '' }));
    etat.lot = etat.lot.filter((e) => e.statut !== 'ok').concat(nouveaux);
    formulaire.reset();
    envoyerLot(nouveaux);
  });
  $('#note-texte').addEventListener('input', (evenement) => {
    $('#note-compteur').textContent = `${evenement.target.value.length} / 1000`;
  });
  $('#form-note').addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    enregistrerNote(evenement.currentTarget);
  });
  $('#form-photo-modif').addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const formulaire = evenement.currentTarget;
    try {
      await appel(`/api/photos/${etat.photoModifiee}`, {
        legende: $('#modif-legende').value.trim() || null, zone: $('#modif-zone').value.trim() || null,
      }, 'PATCH');
      formulaire.closest('dialog').close();
      signaler('Photo modifiée', 'ok');
      await Promise.all([chargerFil(), chargerZones()]);
    } catch (erreur) {
      signaler(erreur.message, 'erreur');
    }
  });
}

if (typeof document !== 'undefined' && document.getElementById('vue-journal')) brancherJournal();
