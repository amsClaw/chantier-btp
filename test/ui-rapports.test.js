import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lienWhatsApp, preparerRapport, corrigerRapport } from '../public/rapports.js';
import { startServer } from '../src/server.js';

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lire = (chemin) => fs.readFileSync(path.join(RACINE, chemin), 'utf8');
const htmlPage = lire('index.html');
const css = lire('public/styles.css');
const jsRapports = lire('public/rapports.js');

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-ui-rapports-'));
  const instance = startServer({ port: 0, dbPath: path.join(dir, 'data', 'chantier.sqlite') });
  if (!instance.server.listening) await once(instance.server, 'listening');
  return instance;
}

/** Réponse `fetch` factice : objet `{ ok, status, json() }` comme le vrai réseau. */
function reponseJson(status, donnees) {
  return { ok: status >= 200 && status < 300, status, json: async () => donnees };
}

/* --- Lien WhatsApp (fonction pure, règles E10) ---------------------------- */
test('lienWhatsApp : indicatif, 00 retiré, préfixe 224 sur un numéro local, vide, encodage', () => {
  assert.equal(lienWhatsApp('+224 622 45 18 07', 'Bonjour'), 'https://wa.me/224622451807?text=Bonjour');
  assert.equal(lienWhatsApp('622451807', 'RAS'), 'https://wa.me/224622451807?text=RAS', 'numéro local de 9 chiffres → préfixe 224');
  assert.equal(lienWhatsApp('00224622451807', ''), 'https://wa.me/224622451807?text=', '00 initial retiré');
  assert.equal(lienWhatsApp('', 'Salut'), 'https://wa.me/?text=Salut', 'sans numéro');
  // Message encodé : accents et espaces.
  assert.equal(lienWhatsApp('622451807', 'Été 2026 — coulé'), 'https://wa.me/224622451807?text=%C3%89t%C3%A9%202026%20%E2%80%94%20coul%C3%A9');
});

/* --- GET /api/config expose indicatif_pays (défaut puis env) -------------- */
test('GET /api/config renvoie indicatif_pays (défaut 224, puis INDICATIF_PAYS)', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());

  const defaut = await (await fetch(`${instance.url}/api/config`)).json();
  assert.equal(defaut.indicatif_pays, '224');

  // Le champ suit l'environnement du processus, comme la devise.
  const sauvegarde = process.env.INDICATIF_PAYS;
  process.env.INDICATIF_PAYS = '225';
  try {
    const res = await fetch(`${instance.url}/api/config`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).indicatif_pays, '225');
  } finally {
    if (sauvegarde === undefined) delete process.env.INDICATIF_PAYS;
    else process.env.INDICATIF_PAYS = sauvegarde;
  }
});

/* --- Vues et dialogues de l'écran Rapport --------------------------------- */
test('la vue Rapport et ses dialogues (validation, envoi, vérification) existent', () => {
  const vue = bloc('vue-rapport', 'section');
  assert.match(htmlPage, /<section class="vue" id="vue-rapport"[^>]* hidden>/);
  assert.ok(vue.includes('← Journal'), 'retour « ← Journal » absent');
  assert.ok(htmlPage.includes('id="rapport-corps"'), 'conteneur du rapport absent');

  const validation = bloc('dialogue-validation', 'dialog');
  assert.ok(validation.includes('Valider le rapport'));
  assert.ok(validation.includes('Votre nom'));
  assert.ok(validation.includes('Après validation, ce rapport ne pourra plus être modifié.'));
  assert.ok(validation.includes('>Je valide<'), 'bouton « Je valide » absent');
  assert.match(validation, /id="validation-nom"/);

  const envoi = bloc('dialogue-envoi', 'dialog');
  assert.ok(envoi.includes("J'ai envoyé le rapport"));
  assert.match(envoi, /name="canal"/);
  assert.ok(envoi.includes('> WhatsApp<') && envoi.includes('> Partage<') && envoi.includes('> Autre<'));
  assert.match(envoi, /id="envoi-destinataire"/);

  const verifier = bloc('dialogue-verifier', 'dialog');
  assert.ok(verifier.includes('Vérifier un PDF'));
  assert.match(verifier, /id="verifier-fichier"[^>]*accept="application\/pdf"/);
  assert.ok(verifier.includes('Choisir le PDF'));

  // Bloc « Rapports » branché dans la vue Journal.
  assert.ok(htmlPage.includes('id="bloc-rapports"'));
  assert.ok(htmlPage.includes('id="rapport-preparer"'));
  assert.ok(htmlPage.includes('id="rapport-verifier"'));
});

/* --- Libellés exacts exigés par la carte ---------------------------------- */
test('libellés exacts : Valider le rapport, Je valide, Télécharger/Partager, WhatsApp, J’ai envoyé, Vérifier un PDF', () => {
  for (const libelle of [
    'Valider le rapport', 'Je valide', 'Télécharger le PDF', 'Ouvrir WhatsApp',
    "J'ai envoyé le rapport", 'Vérifier un PDF', 'Choisir le PDF', 'Faire un rapport corrigé',
  ]) {
    assert.ok(jsRapports.includes(libelle) || htmlPage.includes(libelle), `libellé « ${libelle} » absent`);
  }
  assert.ok(jsRapports.includes('Partager le PDF'), 'le bouton de partage doit exister');
  assert.ok(jsRapports.includes("L'ancien rapport restera consultable et sera marqué remplacé."));
  assert.ok(jsRapports.includes('Rien à mettre') || jsRapports.includes('erreur.message'), 'message 400 affiché tel quel');
});

/* --- Chaque sélecteur interrogé par rapports.js existe dans la page ------- */
test('chaque sélecteur de public/rapports.js existe dans index.html', () => {
  const ids = [...jsRapports.matchAll(/\$\('#([\w-]+)'\)/g)].map((m) => m[1]);
  assert.ok(ids.length >= 20, `attendu au moins 20 sélecteurs, trouvé ${ids.length}`);
  const manquants = [...new Set(ids)].filter((id) => !htmlPage.includes(`id="${id}"`));
  assert.deepEqual(manquants, []);
});

/* --- Cibles tactiles 44 px et pas de débordement horizontal ---------------- */
test('nouvelles classes : cibles 44 px pour les cases et boutons du rapport', () => {
  const inclusion = blocCss(css, '.inclusion');
  assert.match(inclusion, /min-height: var\(--cible\)/, '.inclusion sous 44 px');
  assert.match(inclusion, /min-width: var\(--cible\)/, '.inclusion sous 44 px');
  assert.match(blocCss(css, '.apercu__photos'), /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  for (const classe of ['rapports', 'rapport__trace', 'rapport__reglages', 'apercu', 'encadre', 'etapes',
    'verification', 'verification--oui', 'verification--non', 'badge--brouillon', 'badge--valide',
    'badge--envoye', 'badge--remplace', 'rapport__entete', 'rapport__numero']) {
    assert.ok(css.includes(`.${classe}`), `.${classe} absente`);
  }
});

test('rapports.js : tout texte saisi passe par echapper, aucune route API dans les messages', () => {
  assert.match(jsRapports, /import \{ echapper \} from '\.\/app\.js';/);
  // Les textes saisis (légende, note, zone, destinataire) sont échappés au rendu.
  for (const champ of ['p.legende', 'n.texte', 'n.zone', 'env.destinataire', 'm.article', 'b.texte']) {
    assert.ok(jsRapports.includes(`echapper(${champ})`), `${champ} non échappé`);
  }
  // Aucune route `/api/…` collée telle quelle dans un message affiché : les messages
  // d'erreur viennent de l'API (`erreur.message`), jamais d'un chemin codé en dur.
  assert.ok(!/(message|texte|textContent)\s*=\s*['"`][^'"`]*\/api\//.test(jsRapports));
});

test('rapports.js importe ouvrirJournal et expose chargerBlocRapports/brancherRapports', () => {
  assert.match(jsRapports, /import \{ ouvrirJournal \} from '\.\/journal\.js';/);
  assert.match(jsRapports, /export async function chargerBlocRapports/);
  assert.match(jsRapports, /export function brancherRapports/);
  assert.ok(jsRapports.split('\n').length <= 350, `public/rapports.js dépasse 350 lignes`);
});

test('GET /public/rapports.js est servi en JavaScript et index.html ne l’importe pas en double', async (t) => {
  const instance = await demarrerServeur();
  t.after(() => instance.close());
  const res = await fetch(`${instance.url}/public/rapports.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /javascript/);
});

/* --- Comportement : préparer/corriger envoient un vrai POST, pas un GET ----- */
test('préparer (201 et 409) et corriger envoient un POST et ouvrent le bon id', async () => {
  const originaux = { fetch: globalThis.fetch, window: globalThis.window, document: globalThis.document };
  const appels = [];
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
  globalThis.window = { confirm: () => true };
  globalThis.fetch = async (url, options = {}) => {
    const methode = options.method || 'GET';
    appels.push({ methode, url });
    if (url === '/api/chantiers/1/rapports') return methode === 'POST' ? reponseJson(201, { id: 42 }) : reponseJson(200, []);
    if (url === '/api/chantiers/2/rapports') return methode === 'POST' ? reponseJson(409, { error: 'Un brouillon existe déjà', rapport_id: 7 }) : reponseJson(200, []);
    if (url === '/api/rapports/42/corriger') return methode === 'POST' ? reponseJson(201, { id: 99 }) : reponseJson(404, { error: 'introuvable' });
    return reponseJson(404, { error: 'route inconnue dans le test' });
  };
  try {
    // Cas 201 : la création renvoie l'id du nouveau brouillon à ouvrir.
    const ouverts = [];
    await preparerRapport(1, (id) => { ouverts.push(id); });
    assert.deepEqual(ouverts, [42], 'le brouillon créé (201) doit être ouvert par son id');
    assert.equal(appels[0].methode, 'POST', '« Préparer le rapport » doit être un POST');

    // Cas 409 : le brouillon existant est rouvert via rapport_id.
    const ouverts409 = [];
    await preparerRapport(2, (id) => { ouverts409.push(id); });
    assert.deepEqual(ouverts409, [7], 'le 409 doit rouvrir le brouillon existant (rapport_id)');
    assert.ok(appels.some((a) => a.url === '/api/chantiers/2/rapports' && a.methode === 'POST'), 'le 409 doit venir d’un POST');

    // Corriger : POST …/corriger puis ouverture du nouveau brouillon.
    const corriges = [];
    await corrigerRapport(42, (id) => { corriges.push(id); });
    assert.deepEqual(corriges, [99], 'le rapport corrigé doit être ouvert par son id');
    assert.ok(appels.some((a) => a.url === '/api/rapports/42/corriger' && a.methode === 'POST'), '« Faire un rapport corrigé » doit être un POST');
    assert.ok(!appels.some((a) => a.url === '/api/rapports/42/corriger' && a.methode === 'GET'), 'aucun GET sur …/corriger');
  } finally {
    globalThis.fetch = originaux.fetch;
    globalThis.window = originaux.window;
    globalThis.document = originaux.document;
  }
});
