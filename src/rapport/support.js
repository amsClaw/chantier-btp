import {
  dateEffectiveNote, dateEffectivePhoto, jourEffectifNote, jourEffectifPhoto, monterRapport,
} from './montage.js';
import { formaterInstant } from './mise-en-page.js';

/**
 * Aides de lecture/réglage d'un rapport partagées par les routes (H11).
 * Tout ce qui lit la base vit ici, jamais dans `montage.js` (fonction pure).
 */

/** Format des dates de période : AAAA-MM-JJ. */
const FORMAT_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Aujourd'hui (jour du serveur, UTC), au format AAAA-MM-JJ. */
export function aujourdHui() {
  return new Date().toISOString().slice(0, 10);
}

/** Lendemain d'une date AAAA-MM-JJ. */
export function lendemain(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Date AAAA-MM-JJ valide, sinon `false`. */
export function dateValide(valeur) {
  const texte = typeof valeur === 'string' ? valeur.trim() : '';
  if (!FORMAT_DATE.test(texte)) return false;
  const d = new Date(`${texte}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== texte) return false;
  return texte;
}

/** Avancement : entier 0–100, ou `null`. `{ ok, valeur }`. */
export function avancementValide(valeur) {
  if (valeur === null) return { ok: true, valeur: null };
  const n = typeof valeur === 'number' ? valeur : (/^\d+$/.test(String(valeur).trim()) ? Number(valeur) : NaN);
  if (!Number.isInteger(n) || n < 0 || n > 100) return { ok: false };
  return { ok: true, valeur: n };
}

/** Exclusions : tableau de chaînes `photo:<id>` / `note:<id>`. */
export function exclusionsValides(valeur) {
  if (!Array.isArray(valeur)) return { ok: false };
  for (const e of valeur) {
    if (typeof e !== 'string' || !/^(photo|note):\d+$/.test(e)) return { ok: false };
  }
  return { ok: true, valeur };
}

/** Ligne `rapports_chantier` brute, ou `null`. */
export function chargerRapport(db, id) {
  return id === null ? null : db.prepare('SELECT * FROM rapports_chantier WHERE id = ?').get(id);
}

/** Exclusions d'un rapport, lues en tableau (la colonne stocke du JSON). */
export function exclusionsDe(rapport) {
  try {
    return JSON.parse(rapport.exclusions || '[]');
  } catch {
    return [];
  }
}

/** Sorties de la période, filtres D26 (annulées et compensatoires exclues). */
function sortiesDeLaPeriode(db, chantierId, du, au) {
  return db.prepare(
    `SELECT a.nom AS article, a.unite AS unite, m.quantite AS quantite
       FROM mouvements_stock m
       JOIN articles a ON a.id = m.article_id
      WHERE m.chantier_id = ? AND m.type = 'sortie'
        AND m.date_mouvement BETWEEN ? AND ?
        AND m.annule_par_id IS NULL
        AND m.id NOT IN (SELECT annule_par_id FROM mouvements_stock WHERE annule_par_id IS NOT NULL)`,
  ).all(chantierId, du, au);
}

/** Contenu d'un brouillon, recalculé à chaque lecture (D13). */
export function contenuBrouillon(db, rapport) {
  const chantier = db.prepare('SELECT id, nom, lieu, date_debut, client_id FROM chantiers WHERE id = ?').get(rapport.chantier_id);
  const client = db.prepare('SELECT nom FROM clients WHERE id = ?').get(chantier.client_id);
  const photos = db
    .prepare(
      'SELECT id, zone, legende, prise_le, source_date, lat, lon, retiree_le, ajoutee_le FROM photos_chantier WHERE chantier_id = ? AND retiree_le IS NULL',
    )
    .all(rapport.chantier_id);
  const notes = db.prepare('SELECT * FROM notes_chantier WHERE chantier_id = ?').all(rapport.chantier_id);
  const sorties = sortiesDeLaPeriode(db, rapport.chantier_id, rapport.du, rapport.au);
  return monterRapport({
    chantier,
    client,
    photos,
    notes,
    sorties,
    du: rapport.du,
    au: rapport.au,
    exclusions: exclusionsDe(rapport),
    avancement: rapport.avancement,
    mot_du_chef: rapport.mot_du_chef,
  });
}

/** Tous les éléments de la période, avec `inclus` (pour la relecture du brouillon). */
export function elementsAvecInclusion(db, rapport, exclusions) {
  const elements = [];
  const photos = db
    .prepare(
      'SELECT id, zone, legende, prise_le, source_date, ajoutee_le FROM photos_chantier WHERE chantier_id = ? AND retiree_le IS NULL',
    )
    .all(rapport.chantier_id);
  for (const p of photos) {
    const jour = jourEffectifPhoto(p);
    if (jour < rapport.du || jour > rapport.au) continue;
    elements.push({
      genre: 'photo',
      id: p.id,
      zone: p.zone ?? null,
      legende: p.legende ?? null,
      date: dateEffectivePhoto(p),
      inclus: !exclusions.includes(`photo:${p.id}`),
    });
  }
  const notes = db.prepare('SELECT * FROM notes_chantier WHERE chantier_id = ?').all(rapport.chantier_id);
  for (const n of notes) {
    const jour = jourEffectifNote(n);
    const dansLaPeriode = jour >= rapport.du && jour <= rapport.au;
    const jourLevee = n.levee_le === null ? null : new Date(n.levee_le).toISOString().slice(0, 10);
    const bloquantRetenu = n.type === 'blocage' && (n.levee_le === null
      || (jourLevee >= rapport.du && jourLevee <= rapport.au));
    if (n.type === 'travaux' && !dansLaPeriode) continue;
    if (n.type === 'blocage' && !bloquantRetenu) continue;
    elements.push({
      genre: 'note',
      id: n.id,
      type: n.type,
      zone: n.zone ?? null,
      texte: n.texte,
      date: dateEffectiveNote(n),
      inclus: !exclusions.includes(`note:${n.id}`),
    });
  }
  return elements;
}

/** Réponse complète d'un rapport (contenu recalculé pour un brouillon, figé sinon). */
export function detail(db, rapport) {
  const exclusions = exclusionsDe(rapport);
  const corps = {
    id: rapport.id,
    chantier_id: rapport.chantier_id,
    numero: rapport.numero,
    statut: rapport.statut,
    du: rapport.du,
    au: rapport.au,
    avancement: rapport.avancement,
    mot_du_chef: rapport.mot_du_chef,
    exclusions,
    remplace_id: rapport.remplace_id,
    genere_le: rapport.genere_le,
    valide_le: rapport.valide_le,
    valide_par: rapport.valide_par,
    ...preuve(db, rapport),
  };
  if (rapport.statut === 'valide') {
    corps.contenu = rapport.contenu ? JSON.parse(rapport.contenu) : null;
    return corps;
  }
  corps.contenu = contenuBrouillon(db, rapport);
  corps.elements = elementsAvecInclusion(db, rapport, exclusions);
  return corps;
}

/** Libellés des canaux d'envoi (E10). */
export const CANAUX = { whatsapp: 'WhatsApp', partage: 'Partage', autre: 'Autre' };

/** Envois d'un rapport, du plus ancien au plus récent. */
export function envoisDu(db, rapportId) {
  return db
    .prepare('SELECT id, canal, destinataire, envoye_le FROM envois_rapport WHERE rapport_id = ? ORDER BY envoye_le, id')
    .all(rapportId);
}

/**
 * Champs de preuve d'un rapport (H12) : `empreinte`, `envois`, `etat`
 * (brouillon | valide | envoye) et la phrase de `trace` E11.
 */
export function preuve(db, rapport) {
  const envois = envoisDu(db, rapport.id);
  let etat = 'brouillon';
  if (rapport.statut === 'valide') etat = envois.length > 0 ? 'envoye' : 'valide';
  const morceaux = [`Généré le ${formaterInstant(rapport.genere_le)}`];
  if (rapport.statut === 'valide') morceaux.push(`Validé par ${rapport.valide_par} le ${formaterInstant(rapport.valide_le)}`);
  const dernier = envois.at(-1);
  if (dernier) morceaux.push(`Envoyé le ${formaterInstant(dernier.envoye_le)} (${CANAUX[dernier.canal]})`);
  return { empreinte: rapport.empreinte ?? null, envois, etat, trace: morceaux.join(' · ') };
}

/** Vrai quand le rapport n'a rien à montrer (aucun élément, matériau ni bloquant). */
export function rapportVide(contenu) {
  return contenu.compte.photos === 0 && contenu.compte.notes === 0 && contenu.materiaux.length === 0;
}

/** Jour du plus ancien élément (photo, note ou sortie) d'un chantier, sinon `null`. */
function jourPlusAncienElement(db, chantierId) {
  const jours = [];
  for (const p of db.prepare('SELECT prise_le, source_date, ajoutee_le FROM photos_chantier WHERE chantier_id = ?').all(chantierId)) {
    jours.push(jourEffectifPhoto(p));
  }
  for (const n of db.prepare('SELECT ajoutee_le FROM notes_chantier WHERE chantier_id = ?').all(chantierId)) {
    jours.push(jourEffectifNote(n));
  }
  const sortie = db.prepare('SELECT MIN(date_mouvement) AS m FROM mouvements_stock WHERE chantier_id = ?').get(chantierId);
  if (sortie && sortie.m) jours.push(sortie.m);
  return jours.length === 0 ? null : jours.reduce((a, b) => (a < b ? a : b));
}

/** Période par défaut (E6) et avancement prérempli depuis le dernier rapport validé. */
export function periodeParDefaut(db, chantierId, chantier) {
  const dernier = db
    .prepare(
      "SELECT au, avancement FROM rapports_chantier WHERE chantier_id = ? AND statut = 'valide' ORDER BY valide_le DESC, id DESC LIMIT 1",
    )
    .get(chantierId);
  const au = aujourdHui();
  let du;
  if (dernier) du = lendemain(dernier.au);
  else if (chantier.date_debut) du = chantier.date_debut;
  else du = jourPlusAncienElement(db, chantierId) ?? au;
  return { du, au, avancement: dernier ? dernier.avancement : null };
}
