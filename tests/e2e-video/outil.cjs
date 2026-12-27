// Parcours filmé de chantier-btp — outil commun (barreau `video` de l'usine, GATES.md 5 bis).
//
// L'usine rejoue `parcours.cjs` sur la version exacte de la carte, contre l'application démarrée
// par le barreau `start` (base de démonstration : `npm run seed -- --force`), dans l'image des
// ouvriers (Chromium + Playwright). Elle archive la vidéo, les captures et `rapport.json`, que le
// juge regarde et qu'Ams voit avant sa recette. Une étape ratée fait échouer la carte.
//
// Règles : une étape = une action ou une vérification qu'un utilisateur comprendrait ; au plus
// 20 captures (`capture: false` pour les étapes intermédiaires) ; aucune donnée réelle ;
// `pasDeDebordement` contrôlé après CHAQUE étape (la page ne doit jamais glisser de côté).
//
// En local : DB_PATH=/tmp/demo.sqlite npm run seed -- --force && DB_PATH=/tmp/demo.sqlite PORT=8080 npm start
//            puis URL_APP=http://localhost:8080 node tests/e2e-video/parcours.cjs
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const URL_APP = (process.env.URL_APP || 'http://localhost:8080').replace(/\/$/, '');
const SORTIE = process.env.SORTIE || path.join(__dirname, 'sortie');
// Pause après chaque étape : sans elle, la vidéo dure une seconde et personne ne peut la suivre.
const PAUSE_MS = Number(process.env.PAUSE_MS || 1200);
const MAX_CAPTURES = 20;
const LARGEURS = [{ nom: 'telephone', largeur: 375, hauteur: 667 }];

// Échoue si l'élément n'est pas visible ET entièrement dans la largeur de l'écran.
async function dansLEcran(page, locator, libelle) {
  await locator.first().waitFor({ state: 'visible', timeout: 8000 });
  await locator.first().scrollIntoViewIfNeeded();
  const boite = await locator.first().boundingBox();
  const largeur = page.viewportSize().width;
  if (!boite || boite.x < 0 || boite.x + boite.width > largeur + 1) {
    throw new Error(`${libelle} est hors de l'écran (${boite ? `${Math.round(boite.x)}→${Math.round(boite.x + boite.width)}` : '?'} px pour ${largeur} px)`);
  }
}

// Échoue si la page est plus large que l'écran (elle glisse de côté sous le doigt).
async function pasDeDebordement(page) {
  const { doc, ecran } = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ecran: window.innerWidth }));
  if (doc > ecran + 1) throw new Error(`la page fait ${doc} px de large pour un écran de ${ecran} px`);
  return true;
}

function nomDeFichier(nom) {
  return nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\W+/g, '-').replace(/^-|-$/g, '').toLowerCase();
}

async function filmer(scenario) {
  fs.mkdirSync(SORTIE, { recursive: true });
  const etapes = [];
  let captures = 0;
  const navigateur = await chromium.launch();
  try {
    for (const ecran of LARGEURS) {
      const contexte = await navigateur.newContext({
        viewport: { width: ecran.largeur, height: ecran.hauteur }, locale: 'fr-FR', acceptDownloads: true,
        recordVideo: { dir: SORTIE, size: { width: ecran.largeur, height: ecran.hauteur } },
      });
      const page = await contexte.newPage();
      // Un lien qui ouvre une autre fenêtre (WhatsApp) : fermée aussitôt, rien n'est envoyé.
      contexte.on('page', (fenetre) => { if (fenetre !== page) fenetre.close().catch(() => {}); });
      page.setDefaultTimeout(10000);
      page.setDefaultNavigationTimeout(15000);
      let echec = false;
      const etape = async (nom, action, { capture = true } = {}) => {
        const avecCapture = capture && captures < MAX_CAPTURES;
        const fichier = path.join(SORTIE, `${String(etapes.length + 1).padStart(2, '0')}-${ecran.nom}-${nomDeFichier(nom)}.png`);
        if (echec) {
          etapes.push({ nom, largeur: ecran.largeur, ok: false, message: 'non jouée : une étape précédente a échoué', capture: null, pasDeDebordement: false });
          return;
        }
        try {
          await action();
          await page.waitForTimeout(PAUSE_MS);
          const debordement = await pasDeDebordement(page);
          if (avecCapture) { await page.screenshot({ path: fichier }); captures += 1; }
          etapes.push({ nom, largeur: ecran.largeur, ok: true, message: '', capture: avecCapture ? path.basename(fichier) : null, pasDeDebordement: debordement });
        } catch (erreur) {
          echec = true;
          let capturee = null;
          if (captures < MAX_CAPTURES) { await page.screenshot({ path: fichier }).then(() => { captures += 1; capturee = path.basename(fichier); }).catch(() => {}); }
          etapes.push({ nom, largeur: ecran.largeur, ok: false, message: String(erreur.message).split('\n')[0].slice(0, 240), capture: capturee, pasDeDebordement: false });
        }
      };
      try {
        await scenario({ page, etape, ecran, URL_APP, dansLEcran, pasDeDebordement, contexte, SORTIE });
      } finally {
        await contexte.close();
      }
    }
  } finally {
    await navigateur.close();
  }
  fs.writeFileSync(path.join(SORTIE, 'rapport.json'), JSON.stringify({ etapes }, null, 2));
  const ratees = etapes.filter((e) => !e.ok);
  for (const e of etapes) console.log(`${e.ok ? 'ok   ' : 'ÉCHEC'} ${e.largeur} px — ${e.nom}${e.ok ? '' : ` : ${e.message}`}`);
  console.log(`${etapes.length} étape(s), ${ratees.length} en échec, ${captures} capture(s) — sortie : ${SORTIE}`);
  process.exitCode = ratees.length || etapes.length === 0 ? 1 : 0;
}

module.exports = { filmer, dansLEcran, pasDeDebordement, URL_APP, SORTIE };
