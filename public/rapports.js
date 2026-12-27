/* Écrans « Rapport » d'un chantier (H13) : préparer le brouillon, le relire tel que le
 * client le verra, le valider (figé, numéroté, PDF), l'envoyer en 3 étapes guidées. */
import { echapper } from './app.js';
import { ouvrirJournal } from './journal.js';
const CANAUX = { whatsapp: 'WhatsApp', partage: 'Partage', autre: 'Autre' };
const $ = (selecteur) => document.querySelector(selecteur);
const etat = { chantierId: null, nom: 'Chantier', rapportId: null, rapport: null, indicatif: '224', indicatifCharge: false, clientTelephone: '', pdfFichier: null };
const deux = (n) => String(n).padStart(2, '0');
/** « 07/12/2026 à 18h05 » depuis un timestamp serveur (ms). */
function instantLisible(ms) {
  const d = new Date(ms);
  return `${deux(d.getDate())}/${deux(d.getMonth() + 1)}/${d.getFullYear()} à ${deux(d.getHours())}h${deux(d.getMinutes())}`;
}
/** « 2026-12-05 » → « 05/12/2026 ». */
export function formaterJour(jour) {
  const [a, m, j] = String(jour).slice(0, 10).split('-');
  return `${j}/${m}/${a}`;
}
/** Date ISO d'un élément (EXIF sans fuseau ou serveur `…Z`) → « 05/12/2026 à 14h32 ». */
function dateElementLisible(iso) {
  const texte = String(iso ?? '');
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(texte)) return instantLisible(Date.parse(texte));
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(texte);
  if (!m) return texte;
  return m[4] ? `${m[3]}/${m[2]}/${m[1]} à ${m[4]}h${m[5]}` : `${m[3]}/${m[2]}/${m[1]}`;
}
/** Message dans le bandeau supérieur (même zone que le reste de l'application). */
function signaler(texte, type = 'info') {
  const bandeau = $('#etat-reseau');
  if (!bandeau) return;
  bandeau.textContent = texte;
  bandeau.dataset.etat = type;
}
/** Appel JSON. L'erreur porte `statut` et `donnees` (corps de la réponse d'erreur). */
async function appel(chemin, corps, methode = 'POST') {
  const options = { method: methode, ...(corps === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }) };
  let reponse;
  try { reponse = await fetch(chemin, options); } catch { throw Object.assign(new Error('Connexion impossible : vérifiez le réseau puis réessayez.'), { statut: 0 }); }
  const donnees = await reponse.json().catch(() => null);
  if (!reponse.ok) {
    const texte = reponse.status >= 500 ? 'Le serveur ne répond pas correctement, réessayez.' : (donnees && donnees.error) || `Erreur ${reponse.status}`;
    throw Object.assign(new Error(texte), { statut: reponse.status, donnees });
  }
  return donnees;
}
/** `https://wa.me/<numéro>?text=<message>` — règles E10 : chiffres seuls, `00` initial retiré, indicatif ajouté à un numéro local de 9 chiffres. */
export function lienWhatsApp(telephone, message, indicatif = '224') {
  let numero = String(telephone ?? '').replace(/[^0-9]/g, '');
  if (numero.startsWith('00')) numero = numero.slice(2);
  if (numero.length === 9) numero = `${indicatif}${numero}`;
  const texte = `?text=${encodeURIComponent(String(message ?? ''))}`;
  return numero ? `https://wa.me/${numero}${texte}` : `https://wa.me/${texte}`;
}
/* --- Bloc « Rapports » de l'écran Journal ---------------------------------- */
function badgeRapport(rapport) {
  if (rapport.remplace_par_numero) return { texte: `Remplacé par ${rapport.remplace_par_numero}`, classe: 'remplace' };
  if (rapport.etat === 'envoye') return { texte: 'Envoyé', classe: 'envoye' };
  if (rapport.etat === 'valide') return { texte: 'Validé', classe: 'valide' };
  return { texte: 'Brouillon', classe: 'brouillon' };
}
function renduCarteRapport(rapport) {
  const badge = badgeRapport(rapport);
  return `<li class="carte"><div class="carte__ligne"><h3 class="carte__titre">${echapper(rapport.numero ?? 'Brouillon')}</h3><span class="badge badge--${badge.classe}">${echapper(badge.texte)}</span></div>` +
    `<p class="carte__meta">Période du ${echapper(formaterJour(rapport.du))} au ${echapper(formaterJour(rapport.au))}</p>` +
    `<p class="carte__meta rapport__trace">${echapper(rapport.trace)}</p><div class="actions"><button class="bouton bouton--mini" type="button" data-rapport-ouvrir="${rapport.id}">Ouvrir</button></div></li>`;
}
/** Recharge et affiche la liste des rapports dans le bloc du Journal. */
export async function chargerBlocRapports(chantierId) {
  etat.chantierId = Number(chantierId);
  try {
    const rapports = await appel(`/api/chantiers/${chantierId}/rapports`, undefined, 'GET');
    const brouillon = rapports.find((r) => r.statut === 'brouillon');
    $('#rapport-preparer').textContent = brouillon ? 'Reprendre le brouillon' : 'Préparer le rapport';
    $('#rapports-vide').hidden = rapports.length > 0;
    $('#liste-rapports').innerHTML = rapports.map(renduCarteRapport).join('');
    $('#rapports-erreur').textContent = '';
  } catch (erreur) { $('#rapports-erreur').textContent = erreur.message; }
}
/** « Préparer le rapport » (ou « Reprendre le brouillon » via le 409 de H11). */
export async function preparerRapport(chantierId = etat.chantierId, ouvrir = ouvrirRapport) {
  try {
    const rapport = await appel(`/api/chantiers/${chantierId}/rapports`);
    await ouvrir(rapport.id);
  } catch (erreur) {
    if (erreur.statut === 409 && erreur.donnees && erreur.donnees.rapport_id) { await ouvrir(erreur.donnees.rapport_id); return; }
    $('#rapports-erreur').textContent = erreur.message; // 400 « Rien à mettre… » tel quel
  }
}
/* --- Ouverture de l'écran Rapport ------------------------------------------ */
function afficherVueRapport() {
  for (const section of document.querySelectorAll('.vue')) section.hidden = section.id !== 'vue-rapport';
  $('#titre-vue').textContent = etat.nom;
  window.scrollTo({ top: 0 });
}
async function chargerIndicatif() {
  if (etat.indicatifCharge) return;
  try {
    const config = await appel('/api/config', undefined, 'GET');
    if (config && config.indicatif_pays) etat.indicatif = String(config.indicatif_pays);
  } catch { /* réseau coupé : on garde le défaut 224 */ }
  etat.indicatifCharge = true;
}
export async function ouvrirRapport(id) {
  const rapport = await appel(`/api/rapports/${id}`, undefined, 'GET');
  etat.rapportId = Number(id);
  etat.rapport = rapport;
  etat.chantierId = rapport.chantier_id;
  etat.pdfFichier = null;
  etat.nom = rapport.contenu && rapport.contenu.entete ? rapport.contenu.entete.chantier : 'Chantier';
  try {
    const chantier = await appel(`/api/chantiers/${rapport.chantier_id}`, undefined, 'GET');
    etat.nom = chantier.nom;
    etat.clientTelephone = chantier.client && chantier.client.telephone ? chantier.client.telephone : '';
  } catch { /* chantier indisponible : le téléphone du client reste vide */ }
  await chargerIndicatif();
  afficherVueRapport();
  await rendre();
}
async function rechargerRapport() {
  etat.rapport = await appel(`/api/rapports/${etat.rapportId}`, undefined, 'GET');
  etat.pdfFichier = null;
  await rendre();
}
/* --- Rendu du brouillon ---------------------------------------------------- */
function caseInclusion(element) {
  const cle = `${element.genre}:${element.id}`;
  return `<label class="inclusion"><input type="checkbox" data-inclusion="${cle}" ${element.inclus ? 'checked' : ''}> Dans le rapport</label>`;
}
function cleZone(zone) { return zone.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function grouperZones(photos) {
  const parZone = new Map();
  for (const p of photos) {
    const zone = p.zone ?? 'Sans zone';
    if (!parZone.has(zone)) parZone.set(zone, []);
    parZone.get(zone).push(p);
  }
  return [...parZone.entries()].sort(([z1], [z2]) => (z1 === 'Sans zone' ? 1 : z2 === 'Sans zone' ? -1 : cleZone(z1).localeCompare(cleZone(z2))));
}
function renduPhotos(photos) {
  if (photos.length === 0) return '<p class="note">Aucune photo sur la période</p>';
  return grouperZones(photos).map(([zone, liste]) => `<h4>${echapper(zone)}</h4><ul class="apercu__photos">` +
    liste.map((p) => `<li class="carte apercu__photo"><img class="fil__vignette" src="/api/photos/${p.id}/vignette" loading="lazy" alt="">${p.legende ? `<p class="fil__texte">${echapper(p.legende)}</p>` : ''}<p class="carte__meta">${echapper(dateElementLisible(p.date))}</p>${caseInclusion(p)}</li>`).join('') + `</ul>`).join('');
}
function renduBrouillon(rapport) {
  const c = rapport.contenu;
  const elements = rapport.elements || [];
  const travaux = elements.filter((el) => el.genre === 'note' && el.type === 'travaux').sort((a, b) => a.date.localeCompare(b.date));
  const bloquants = elements.filter((el) => el.genre === 'note' && el.type === 'blocage').sort((a, b) => a.date.localeCompare(b.date));
  const photos = elements.filter((el) => el.genre === 'photo');
  const mot = rapport.mot_du_chef ?? '';
  const noteIncluse = (n) => `<div>${caseInclusion(n)}<p class="fil__texte">${echapper(n.texte)}${n.zone ? ` — ${echapper(n.zone)}` : ''}</p></div>`;
  return `<div class="rapport__reglages"><fieldset class="rapport__champs"><div class="rapport__duo">` +
    `<label class="champ">Période du <input type="date" name="du" data-champ="du" value="${echapper(rapport.du)}"></label>` +
    `<label class="champ">au <input type="date" name="au" data-champ="au" value="${echapper(rapport.au)}"></label></div>` +
    `<label class="champ">Avancement (%) <input type="number" name="avancement" data-champ="avancement" min="0" max="100" step="1" inputmode="numeric" value="${rapport.avancement ?? ''}"></label>` +
    `<div class="niveau" role="img" aria-label="Avancement : ${rapport.avancement ?? 0} %"><span class="niveau__barre" style="width:${rapport.avancement ?? 0}%"></span></div>` +
    `</fieldset><label class="champ">Mot du chef <textarea name="mot_du_chef" data-champ="mot_du_chef" maxlength="500" rows="3">${echapper(mot)}</textarea><span class="compteur">${mot.length} / 500</span></label></div>` +
    `<div class="apercu"><div class="rapport__entete"><h3>Rapport de chantier</h3><p>Chantier : ${echapper(c.entete.chantier)}${c.entete.lieu ? ` · ${echapper(c.entete.lieu)}` : ''}</p>${c.entete.client ? `<p>Client : ${echapper(c.entete.client)}</p>` : ''}<p>Période du ${echapper(formaterJour(c.entete.du))} au ${echapper(formaterJour(c.entete.au))}</p></div>` +
    `<h3>Avancement</h3>${c.avancement.pourcentage === null ? '<p class="note">Avancement non renseigné</p>' : `<p>${c.avancement.pourcentage} %</p>`}${c.avancement.mot_du_chef ? `<p>Mot du chef<br>« ${echapper(c.avancement.mot_du_chef)} »</p>` : ''}` +
    `<h3>Travaux réalisés</h3>${travaux.length === 0 ? '<p class="note">Aucun travail noté sur la période</p>' : travaux.map(noteIncluse).join('')}` +
    `<h3>Points bloquants</h3>${bloquants.length === 0 ? '<p class="note">Aucun point bloquant</p>' : bloquants.map(noteIncluse).join('')}` +
    `<h3>Matériaux utilisés</h3>${c.materiaux.length === 0 ? '<p class="note">Aucune sortie de stock enregistrée sur la période</p>' : c.materiaux.map((m) => `<p>• ${echapper(m.article)} — ${m.quantite} ${echapper(m.unite)}</p>`).join('')}` +
    `<h3>Photos</h3>${renduPhotos(photos)}</div><div class="actions"><button class="bouton bouton--principal" type="button" data-valider>Valider le rapport</button></div>`;
}
/* --- Enregistrement du brouillon (PATCH à la sortie du champ) -------------- */
async function enregistrerChamp(champ) {
  const nom = champ.dataset.champ;
  const corps = {};
  if (nom === 'avancement') { const brut = champ.value.trim(); corps.avancement = brut === '' ? null : Number(brut); }
  else if (nom === 'du' || nom === 'au') corps[nom] = champ.value;
  else if (nom === 'mot_du_chef') corps.mot_du_chef = champ.value.trim() === '' ? null : champ.value;
  try {
    etat.rapport = await appel(`/api/rapports/${etat.rapportId}`, corps, 'PATCH');
    signaler('Enregistré', 'ok');
    await rendre();
  } catch (erreur) { signaler(erreur.message, 'erreur'); await rechargerRapport(); }
}
async function basculerInclusion(coche) {
  const cle = coche.dataset.inclusion;
  const exclusions = new Set(etat.rapport.exclusions || []);
  if (coche.checked) exclusions.delete(cle); else exclusions.add(cle);
  try {
    etat.rapport = await appel(`/api/rapports/${etat.rapportId}`, { exclusions: [...exclusions] }, 'PATCH');
    signaler('Enregistré', 'ok');
    await rendre();
  } catch (erreur) { signaler(erreur.message, 'erreur'); await rechargerRapport(); }
}
/* --- Validation ------------------------------------------------------------ */
function nomMemorise() { try { return globalThis.localStorage ? (localStorage.getItem('chantier-btp.validateur') || '') : ''; } catch { return ''; } }
function memoriserNom(nom) { try { if (globalThis.localStorage) localStorage.setItem('chantier-btp.validateur', nom); } catch { /* stockage indisponible */ } }
function ouvrirValidation() {
  $('#validation-nom').value = nomMemorise();
  $('#validation-erreur').textContent = '';
  $('#dialogue-validation').showModal();
}
async function validerRapport(evenement) {
  evenement.preventDefault();
  const nom = $('#validation-nom').value.trim();
  const bouton = $('#form-validation button[type="submit"]');
  bouton.disabled = true;
  try {
    etat.rapport = await appel(`/api/rapports/${etat.rapportId}/valider`, { valide_par: nom });
    memoriserNom(nom);
    $('#dialogue-validation').close();
    signaler('Rapport validé', 'ok');
    await rendre();
  } catch (erreur) { $('#validation-erreur').textContent = erreur.message; } // 400 (40 photos, nom vide) dans le dialogue
  finally { bouton.disabled = false; }
}
/* --- Rendu du rapport validé ----------------------------------------------- */
function messageWhatsApp(rapport) {
  const e = rapport.contenu.entete;
  return `Bonjour, voici le rapport de chantier ${rapport.numero} (${e.chantier}, du ${formaterJour(e.du)} au ${formaterJour(e.au)}), validé par ${rapport.valide_par} le ${instantLisible(rapport.valide_le)}. Le PDF est joint.`;
}
async function obtenirPdfFichier() {
  if (etat.pdfFichier) return etat.pdfFichier;
  const reponse = await fetch(`/api/rapports/${etat.rapportId}/pdf`);
  if (!reponse.ok) throw new Error('PDF indisponible');
  const blob = await reponse.blob();
  etat.pdfFichier = new File([blob], `${etat.rapport.numero}.pdf`, { type: 'application/pdf' });
  return etat.pdfFichier;
}
async function peutPartagerFichier() {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
  try { return navigator.canShare({ files: [await obtenirPdfFichier()] }); } catch { return false; }
}
async function partagerPdf() {
  try {
    const fichier = await obtenirPdfFichier();
    if (navigator.canShare && navigator.canShare({ files: [fichier] })) await navigator.share({ files: [fichier] });
    else signaler('Le partage de fichier n’est pas possible ici : téléchargez le PDF puis joignez-le.', 'erreur');
  } catch (erreur) {
    if (erreur && erreur.name === 'AbortError') return; // l'utilisateur a annulé le partage
    signaler('Téléchargement du PDF impossible.', 'erreur');
  }
}
function listeEnvois(envois) {
  if (envois.length === 0) return '<p class="note">Aucun envoi noté.</p>';
  return `<ul class="liste">${envois.map((env) => `<li class="carte__meta">Envoyé le ${instantLisible(env.envoye_le)} (${CANAUX[env.canal] || env.canal})${env.destinataire ? ` à ${echapper(env.destinataire)}` : ''}</li>`).join('')}</ul>`;
}
function envoyerAuClient(rapport, partage) {
  const etapeUn = partage ? `<button class="bouton bouton--principal" type="button" data-partager>Partager le PDF</button>` : `<a class="bouton bouton--principal" href="/api/rapports/${rapport.id}/pdf">Télécharger le PDF</a>`;
  const whatsapp = lienWhatsApp(etat.clientTelephone, messageWhatsApp(rapport), etat.indicatif);
  return `<div class="encadre"><h3>Envoyer au client</h3><ol class="etapes"><li>${etapeUn}</li>` +
    `<li><a class="bouton" href="${echapper(whatsapp)}" target="_blank" rel="noopener">Ouvrir WhatsApp</a></li>` +
    `<li><button class="bouton" type="button" data-envoyer>J'ai envoyé le rapport</button></li></ol></div>`;
}
function apercuFige(c) {
  const travaux = c.travaux.map((t) => `<p>• ${dateElementLisible(t.date)}${t.zone ? ` — ${echapper(t.zone)}` : ''} : ${echapper(t.texte)}</p>`).join('');
  const bloquants = c.bloquants.map((b) => `<p>• ${echapper(b.texte)}${b.zone ? ` (${echapper(b.zone)})` : ''} — signalé le ${dateElementLisible(b.signale_le)}, ${b.levee_le ? `levé le ${dateElementLisible(b.levee_le)}` : 'toujours ouvert'}</p>`).join('');
  const materiaux = c.materiaux.length === 0 ? '<p class="note">Aucune sortie de stock enregistrée sur la période</p>' : c.materiaux.map((m) => `<p>• ${echapper(m.article)} — ${m.quantite} ${echapper(m.unite)}</p>`).join('');
  const photos = c.photos_par_zone.length === 0 ? '<p class="note">Aucune photo sur la période</p>'
    : c.photos_par_zone.map((z) => `<h4>${echapper(z.zone)}</h4><ul class="apercu__photos">` + z.photos.map((p) => `<li class="carte apercu__photo"><img class="fil__vignette" src="/api/photos/${p.photo_id}/vignette" loading="lazy" alt="">${p.legende ? `<p class="fil__texte">${echapper(p.legende)}</p>` : ''}<p class="carte__meta">${echapper(dateElementLisible(p.date))}</p></li>`).join('') + `</ul>`).join('');
  return `<div class="apercu"><h3>Avancement</h3>${c.avancement.pourcentage === null ? '<p class="note">Avancement non renseigné</p>' : `<p>${c.avancement.pourcentage} %</p>`}${c.avancement.mot_du_chef ? `<p>Mot du chef<br>« ${echapper(c.avancement.mot_du_chef)} »</p>` : ''}` +
    `<h3>Travaux réalisés</h3>${travaux || '<p class="note">Aucun travail noté sur la période</p>'}<h3>Points bloquants</h3>${bloquants || '<p class="note">Aucun point bloquant</p>'}` +
    `<h3>Matériaux utilisés</h3>${materiaux}<h3>Photos</h3>${photos}</div>`;
}
function renduValide(rapport, partage) {
  const c = rapport.contenu;
  const e = c.entete;
  return `<div class="rapport__entete"><p class="rapport__numero">${echapper(rapport.numero)}</p><h3>Rapport de chantier</h3><p>Chantier : ${echapper(e.chantier)}</p>${e.lieu ? `<p>Lieu : ${echapper(e.lieu)}</p>` : ''}${e.client ? `<p>Client : ${echapper(e.client)}</p>` : ''}<p>Période : du ${echapper(formaterJour(e.du))} au ${echapper(formaterJour(e.au))}</p></div>` +
    `<p class="rapport__trace">${echapper(rapport.trace)}</p>${apercuFige(c)}${envoyerAuClient(rapport, partage)}<h3>Envois</h3>${listeEnvois(rapport.envois || [])}` +
    `<div class="actions"><button class="bouton" type="button" data-corriger>Faire un rapport corrigé</button></div>`;
}
async function rendre() {
  const rapport = etat.rapport;
  if (!rapport) return;
  if (rapport.statut === 'brouillon') { $('#rapport-corps').innerHTML = renduBrouillon(rapport); return; }
  await chargerIndicatif();
  $('#rapport-corps').innerHTML = renduValide(rapport, await peutPartagerFichier());
}
/* --- Envoi au client ------------------------------------------------------- */
function ouvrirEnvoi() { $('#form-envoi').reset(); $('#envoi-erreur').textContent = ''; $('#dialogue-envoi').showModal(); }
async function noterEnvoi(evenement) {
  evenement.preventDefault();
  const formulaire = evenement.currentTarget;
  const bouton = formulaire.querySelector('button[type="submit"]');
  bouton.disabled = true;
  try {
    await appel(`/api/rapports/${etat.rapportId}/envois`, { canal: formulaire.elements.canal.value, destinataire: $('#envoi-destinataire').value.trim() || null });
    $('#dialogue-envoi').close();
    signaler('Envoi noté', 'ok');
    await rechargerRapport();
  } catch (erreur) { $('#envoi-erreur').textContent = erreur.message; }
  finally { bouton.disabled = false; }
}
export async function corrigerRapport(rapportId = etat.rapportId, ouvrir = ouvrirRapport) {
  if (!window.confirm("L'ancien rapport restera consultable et sera marqué remplacé.")) return;
  try {
    const rapport = await appel(`/api/rapports/${rapportId}/corriger`);
    signaler('Rapport corrigé créé', 'ok');
    await ouvrir(rapport.id);
  } catch (erreur) { signaler(erreur.message, 'erreur'); }
}
/* --- Vérifier un PDF ------------------------------------------------------- */
function ouvrirVerifier() { $('#form-verifier').reset(); $('#verifier-resultat').textContent = ''; $('#verifier-resultat').className = 'verification'; $('#dialogue-verifier').showModal(); }
function texteVerificationOk(r) {
  let texte = `✅ Ce PDF est le rapport ${r.numero} du chantier ${r.chantier}, validé par ${r.valide_par} le ${instantLisible(r.valide_le)}, non modifié.`;
  const envois = r.envois || [];
  if (envois.length > 0) texte += ` Envoyé le ${envois.map((env) => `${instantLisible(env.envoye_le)} (${CANAUX[env.canal] || env.canal})${env.destinataire ? ` à ${env.destinataire}` : ''}`).join(' ; ')}.`;
  if (r.remplace_par_numero) texte += ` Remplacé par ${r.remplace_par_numero}.`;
  return texte;
}
async function verifierPdf(evenement) {
  const fichier = evenement.target.files && evenement.target.files[0];
  if (!fichier) return;
  const resultat = $('#verifier-resultat');
  resultat.textContent = 'Vérification en cours…';
  resultat.className = 'verification';
  try {
    const reponse = await fetch('/api/rapports/verifier', { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: fichier });
    const donnees = await reponse.json().catch(() => null);
    if (!reponse.ok) { resultat.textContent = (donnees && donnees.error) || `Erreur ${reponse.status}`; resultat.className = 'verification verification--non'; return; }
    if (donnees.trouve) { resultat.textContent = texteVerificationOk(donnees.rapport); resultat.className = 'verification verification--oui'; }
    else { resultat.textContent = '❌ Ce PDF ne correspond à aucun rapport validé : il a pu être modifié, ou il ne vient pas de cette application.'; resultat.className = 'verification verification--non'; }
  } catch { resultat.textContent = 'Vérification impossible : connexion coupée.'; resultat.className = 'verification verification--non'; }
}
/* --- Branchement ----------------------------------------------------------- */
export function brancherRapports() {
  document.addEventListener('click', (evenement) => {
    const cible = evenement.target.closest('[data-rapport-ouvrir], [data-valider], [data-partager], [data-envoyer], [data-corriger]');
    if (!cible) return;
    if (cible.dataset.rapportOuvrir) { ouvrirRapport(Number(cible.dataset.rapportOuvrir)).catch((e) => signaler(e.message, 'erreur')); return; }
    if (cible.dataset.valider !== undefined) { ouvrirValidation(); return; }
    if (cible.dataset.partager !== undefined) { partagerPdf(); return; }
    if (cible.dataset.envoyer !== undefined) { ouvrirEnvoi(); return; }
    if (cible.dataset.corriger !== undefined) { corrigerRapport(); }
  });
  document.addEventListener('change', (evenement) => {
    const champ = evenement.target.closest('[data-champ]');
    if (champ) { enregistrerChamp(champ); return; }
    const inclusion = evenement.target.closest('[data-inclusion]');
    if (inclusion) { basculerInclusion(inclusion); }
  });
  document.addEventListener('input', (evenement) => {
    const champ = evenement.target.closest('[data-champ="mot_du_chef"]');
    if (!champ) return;
    const compteur = champ.closest('.champ').querySelector('.compteur');
    if (compteur) compteur.textContent = `${champ.value.length} / 500`;
  });
  $('#rapport-retour').addEventListener('click', () => ouvrirJournal(etat.chantierId, etat.nom));
  $('#rapport-preparer').addEventListener('click', () => preparerRapport());
  $('#rapport-verifier').addEventListener('click', ouvrirVerifier);
  $('#verifier-choisir').addEventListener('click', () => $('#verifier-fichier').click());
  $('#verifier-fichier').addEventListener('change', verifierPdf);
  $('#form-validation').addEventListener('submit', validerRapport);
  $('#form-envoi').addEventListener('submit', noterEnvoi);
}
if (typeof document !== 'undefined' && document.getElementById('vue-rapport')) brancherRapports();
