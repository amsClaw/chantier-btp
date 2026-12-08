import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dateLisible, nouvelleCle } from '../public/journal.js';
import { startServer } from '../src/server.js';

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lire = (chemin) => fs.readFileSync(path.join(RACINE, chemin), 'utf8');
const htmlPage = lire('index.html');
const css = lire('public/styles.css');
const jsApp = lire('public/app.js');
const jsJournal = lire('public/journal.js');

/** Déclarations d'une règle CSS donnée (même aide que test/ui.test.js). */
function blocCss(contenu, selecteur) {
  const normalise = contenu.replace(/\s+/g, ' ');
  const debut = normalise.indexOf(`${selecteur} {`);
  if (debut === -1) return '';
  return normalise.slice(debut, normalise.indexOf('}', debut));
}

/** Contenu d'un élément `<balise … id="…">…</balise>` de la page (premier niveau). */
function bloc(id, balise) {
  const debut = htmlPage.indexOf(`id="${id}"`);
  assert.ok(debut > -1, `#${id} absent de index.html`);
  return htmlPage.slice(debut, htmlPage.indexOf(`</${balise}>`, debut));
}

async function demarrerServeur() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-ui-journal-'));
  const instance = startServer({ port: 0, dbPath: path.join(dir, 'data', 'chantier.sqlite') });
  if (!instance.server.listening) await once(instance.server, 'listening');
  return instance;
}

test('la vue Journal existe, sans 5e onglet, avec retour vers Chantiers', () => {
  const vue = bloc('vue-journal', 'section');
  assert.match(htmlPage, /<section class="vue" id="vue-journal"[^>]* hidden>/);
  for (const libelle of ['← Chantiers', '📷 Ajouter des photos', '✎ Ajouter une note', 'Voir plus ancien']) {
    assert.ok(vue.includes(libelle), `« ${libelle} » absent de la vue Journal`);
  }
  assert.ok(vue.includes('Aucune photo ni note pour ce chantier. Touchez « 📷 Ajouter des photos » pour commencer.'));
  assert.match(vue, /<datalist id="journal-zones">/);
  // D1 : toujours 4 onglets, aucun pour le journal.
  assert.equal((htmlPage.match(/class="onglet"/g) ?? []).length, 4);
  assert.doesNotMatch(htmlPage, /data-vue="journal"/);
});

test('app.js ne reçoit que le bouton « Journal et rapports » et l’import du module', () => {
  assert.match(jsApp, /^import '\.\/journal\.js';$/m);
  assert.match(jsApp, /data-journal-chantier="\$\{chantier\.id\}" data-nom="\$\{echapper\(chantier\.nom\)\}">Journal et rapports</);
  assert.match(jsJournal, /closest\('\[data-journal-chantier\]'\)/);
});

test('journal.js importe lireExif et echapper, et réutilise les routes de H9', () => {
  assert.match(jsJournal, /import \{ lireExif \} from '\.\/exif\.js';/);
  assert.match(jsJournal, /import \{ echapper \} from '\.\/app\.js';/);
  for (const route of [
    /\/api\/chantiers\/\$\{[^}]+\}\/photos`/,
    /\/api\/chantiers\/\$\{[^}]+\}\/notes`/,
    /\/api\/chantiers\/\$\{[^}]+\}\/journal\$\{avant\}`/,
    /\/api\/chantiers\/\$\{[^}]+\}\/zones`/,
    /\/api\/photos\/\$\{[^}]+\}\/vignette/,
    /\/api\/photos\/\$\{[^}]+\}\/image/,
    /\/api\/photos\/\$\{[^}]+\}\/retirer`/,
    /\/api\/notes\/\$\{[^}]+\}\/lever`/,
    /\/api\/photos\/\$\{etat\.photoModifiee\}`[\s\S]{0,160}'PATCH'/,
  ]) {
    assert.match(jsJournal, route);
  }
  assert.ok(jsJournal.split('\n').length <= 350, 'public/journal.js dépasse 350 lignes');
});

test('chaque sélecteur interrogé par journal.js existe dans la page', () => {
  const ids = [...jsJournal.matchAll(/\$\('#([\w-]+)'\)/g)].map((m) => m[1]);
  assert.ok(ids.length >= 25, `attendu au moins 25 sélecteurs, trouvé ${ids.length}`);
  const manquants = [...new Set(ids)].filter((id) => !htmlPage.includes(`id="${id}"`));
  assert.deepEqual(manquants, []);
  assert.ok(htmlPage.includes('data-vue="chantiers"'));
  assert.ok(htmlPage.includes('id="vue-journal"'));
});

test('les dialogues photos, note et modification sont dans la page', () => {
  const photos = bloc('dialogue-photos', 'dialog');
  assert.match(photos, /<input type="file" name="photos" id="photos-fichiers" accept="image\/\*" multiple>/);
  assert.match(photos, /list="journal-zones"/);
  assert.match(photos, /name="legende"/);
  assert.match(photos, /id="photos-compteur"/);
  // Le bouton Fermer n'est pas un data-fermer générique : journal.js le bloque pendant l'envoi.
  assert.doesNotMatch(photos, /data-fermer/);
  const note = bloc('dialogue-note', 'dialog');
  assert.match(note, /type="radio" name="type" value="travaux" checked> Travaux/);
  assert.match(note, /type="radio" name="type" value="blocage"> Bloquant/);
  assert.match(note, /<textarea name="texte" id="note-texte" maxlength="1000"/);
  assert.match(note, /list="journal-zones"/);
  const modif = bloc('dialogue-photo-modif', 'dialog');
  assert.match(modif, /id="modif-legende"/);
  assert.match(modif, /id="modif-zone"/);
});

test('préparation des photos : EXIF du fichier d’origine, canvas 1 280 / 240 px, JPEG', () => {
  assert.match(jsJournal, /LECTURE_EXIF = 128 \* 1024/);
  assert.match(jsJournal, /PHOTO = \{ cote: 1280, qualite: 0\.7 \}/);
  assert.match(jsJournal, /VIGNETTE = \{ cote: 240, qualite: 0\.6 \}/);
  assert.match(jsJournal, /createElement\('canvas'\)/);
  assert.match(jsJournal, /'image\/jpeg'/);
  // Ordre imposé : EXIF lu avant le dessin dans le canvas, clé générée ensuite.
  const corps = jsJournal.slice(jsJournal.indexOf('async function preparer('));
  const exif = corps.indexOf('lireExif(await element.fichier.slice(0, LECTURE_EXIF)');
  const canvas = corps.indexOf('reduire(source, PHOTO)');
  const cle = corps.indexOf('element.cle = nouvelleCle()');
  assert.ok(exif > -1 && exif < canvas && canvas < cle, 'ordre EXIF → canvas → clé non respecté');
});

test('envoi une par une, compteur, « Réessayer » qui renvoie la même clé', () => {
  assert.match(jsJournal, /for \(const element of elements\) await envoyer\(element\);/);
  assert.match(jsJournal, /`\$\{envoyees\} \/ \$\{etat\.lot\.length\} envoyées`/);
  assert.match(jsJournal, /data-reessayer=/);
  assert.match(jsJournal, />Réessayer</);
  // La clé et le corps sont fabriqués une seule fois : un renvoi réutilise element.corps.
  assert.match(jsJournal, /if \(!element\.corps\) await preparer\(element\);/);
  assert.equal((jsJournal.match(/element\.cle = nouvelleCle\(\)/g) ?? []).length, 1);
  // Réseau / 5xx → réessayable ; 4xx → message du serveur.
  assert.match(jsJournal, /const reessayable = \(erreur\) => !erreur\.statut \|\| erreur\.statut >= 500;/);
  assert.match(jsJournal, /donnees && donnees\.error/);
  // Fermeture empêchée pendant l'envoi.
  assert.match(jsJournal, /'Envoi en cours…'/);
  assert.match(jsJournal, /addEventListener\('cancel'[\s\S]{0,120}preventDefault\(\)/);
  // Note : clé générée à l'ouverture, gardée en cas d'échec.
  assert.match(jsJournal, /etat\.cleNote = nouvelleCle\(\);/);
  assert.match(jsJournal, /cle: etat\.cleNote/);
});

test('fil : badges de source de date, notes, levée et retrait', () => {
  for (const texte of ["'date de la photo'", '"date d\'ajout"', "'Bloquant'", "'Travaux'", 'Levé le ', 'Marquer comme levé',
    'loading="lazy"', '>Modifier<', '>Retirer<', 'Position relevée par la photo']) {
    assert.ok(jsJournal.includes(texte), `${texte} absent de journal.js`);
  }
  assert.match(jsJournal, /'Cette photo ne sera plus proposée dans les prochains rapports\.'/);
  assert.match(jsJournal, /toFixed\(5\)/);
  // Tout texte saisi passe par echapper.
  for (const champ of ['photo.legende', 'photo.zone', 'note.texte', 'note.zone']) {
    assert.ok(jsJournal.includes(`echapper(${champ})`), `${champ} non échappé`);
  }
});

test('dates lisibles et clés au format accepté par le serveur', () => {
  assert.equal(dateLisible('2026-12-05T14:32:00'), '05/12/2026 à 14h32');
  assert.equal(dateLisible('2026-12-07T09:10:44.123Z'), '07/12/2026 à 09h10');
  assert.equal(dateLisible(null), '');
  const cles = new Set(Array.from({ length: 20 }, () => nouvelleCle()));
  assert.equal(cles.size, 20);
  for (const cle of cles) assert.match(cle, /^[A-Za-z0-9_-]{8,64}$/);
});

test('nouvelles classes : cibles de 44 px, grille de 2 colonnes, badges distincts', () => {
  for (const classe of ['.choix__option', '.fil__lien']) {
    const regle = blocCss(css, classe);
    assert.match(regle, /min-height: var\(--cible\)/, `${classe} sous 44 px`);
    assert.match(regle, /min-width: var\(--cible\)/, `${classe} sous 44 px`);
  }
  assert.match(blocCss(css, '.fil, .envois'), /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(blocCss(css, '.fil__note'), /grid-column: 1 \/ -1/);
  assert.notEqual(blocCss(css, '.badge--travaux'), blocCss(css, '.badge--blocage'));
  for (const classe of ['badge--exif', 'badge--ajout', 'badge--leve', 'fil__vignette', 'compteur', 'envoi', 'attente']) {
    assert.ok(css.includes(`.${classe}`), `.${classe} absente`);
  }
  // Les boutons rendus par journal.js réutilisent .bouton (44 px, vérifié par ui.test.js).
  assert.match(jsJournal, /class="bouton bouton--mini" type="button" data-reessayer/);
});

test('GET /public/journal.js et /public/exif.js servis en JavaScript', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  for (const fichier of ['journal.js', 'exif.js']) {
    const res = await fetch(`${instance.url}/public/${fichier}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /javascript/);
  }
  const page = await (await fetch(`${instance.url}/`)).text();
  assert.match(page, /id="vue-journal"/);
});
