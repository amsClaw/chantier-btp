import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { once } from 'node:events';

import { openDatabase } from '../src/db.js';
import { startServer } from '../src/server.js';

const executer = promisify(execFile);
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Lance `npm run seed` dans un répertoire temporaire, sur le fichier SQLite demandé. */
async function lancerSeed(dbPath, { force = false } = {}) {
  const env = { ...process.env, DB_PATH: dbPath };
  delete env.SEED_FORCE;
  const { stdout } = await executer(process.execPath, ['scripts/seed.js', ...(force ? ['--force'] : [])], {
    cwd: RACINE,
    env,
    timeout: 60000,
  });
  return stdout;
}

/** Ouvre la base produite par le seed et renvoie les compteurs observés. */
function compter(dbPath) {
  const db = openDatabase(dbPath);
  try {
    const un = (sql) => db.prepare(sql).get().valeur;
    return {
      clients: un('SELECT COUNT(*) AS valeur FROM clients'),
      chantiers: un('SELECT COUNT(*) AS valeur FROM chantiers'),
      statuts_chantiers: db.prepare('SELECT statut FROM chantiers ORDER BY id').all().map((ligne) => ligne.statut),
      articles: un('SELECT COUNT(*) AS valeur FROM articles'),
      approvisionnements: un("SELECT COUNT(*) AS valeur FROM mouvements_stock WHERE type = 'entree'"),
      sorties: un("SELECT COUNT(*) AS valeur FROM mouvements_stock WHERE type = 'sortie'"),
      sorties_sans_chantier: un("SELECT COUNT(*) AS valeur FROM mouvements_stock WHERE type = 'sortie' AND chantier_id IS NULL"),
      transactions: un('SELECT COUNT(*) AS valeur FROM transactions_caisse'),
      modes_caisse: db.prepare('SELECT DISTINCT mode_paiement FROM transactions_caisse ORDER BY mode_paiement').all().map((ligne) => ligne.mode_paiement),
      types_caisse: db.prepare('SELECT DISTINCT type FROM transactions_caisse ORDER BY type').all().map((ligne) => ligne.type),
      factures: un('SELECT COUNT(*) AS valeur FROM factures'),
      statuts_factures: db.prepare('SELECT statut FROM factures ORDER BY id').all().map((ligne) => ligne.statut),
      reglements: un('SELECT COUNT(*) AS valeur FROM reglements_facture'),
      reglement_sans_caisse: un('SELECT COUNT(*) AS valeur FROM reglements_facture WHERE transaction_caisse_id IS NULL'),
    };
  } finally {
    db.close();
  }
}

test('npm run seed crée une base de démonstration complète au chemin DB_PATH', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-seed-'));
  const dbPath = path.join(dir, 'demo', 'chantier.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const sortie = await lancerSeed(dbPath);

  assert.ok(fs.existsSync(dbPath), `base attendue au chemin ${dbPath}`);
  assert.match(sortie, /Base de démonstration prête/);
  assert.ok(sortie.includes(dbPath), 'le script doit indiquer la base écrite');
  assert.match(sortie, /Devise affichée \(CURRENCY_SYMBOL\) : GNF/);

  const compteurs = compter(dbPath);
  // 2 clients, 2 chantiers (un en cours, un terminé).
  assert.equal(compteurs.clients, 2);
  assert.equal(compteurs.chantiers, 2);
  assert.deepEqual(compteurs.statuts_chantiers.slice().sort(), ['en_cours', 'termine']);
  // 6 matériaux usuels, approvisionnés puis consommés sur les chantiers.
  assert.equal(compteurs.articles, 6);
  assert.equal(compteurs.approvisionnements, 6);
  assert.ok(compteurs.sorties >= 6, `attendu plusieurs sorties de stock, trouvé ${compteurs.sorties}`);
  assert.equal(compteurs.sorties_sans_chantier, 0, 'chaque sortie doit être imputée à un chantier');
  // Caisse variée : espèces et mobile money, entrées et sorties.
  assert.ok(compteurs.transactions >= 6, `attendu plusieurs opérations de caisse, trouvé ${compteurs.transactions}`);
  assert.ok(compteurs.modes_caisse.includes('especes'), 'des opérations en espèces sont attendues');
  assert.ok(compteurs.modes_caisse.includes('mobile_money'), 'des opérations en mobile money sont attendues');
  assert.deepEqual(compteurs.types_caisse, ['entree', 'sortie']);
  // 2 factures dont une partiellement réglée, règlement imputé en caisse.
  assert.equal(compteurs.factures, 2);
  assert.deepEqual(compteurs.statuts_factures.slice().sort(), ['en_attente', 'partielle']);
  assert.equal(compteurs.reglements, 1);
  assert.equal(compteurs.reglement_sans_caisse, 0, 'le règlement doit créer sa ligne de caisse');
});

test('npm run seed repart d’une base propre : deux exécutions ne dupliquent rien', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-seed-2-'));
  const dbPath = path.join(dir, 'chantier.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  await lancerSeed(dbPath);
  const premier = compter(dbPath);
  const secondeSortie = await lancerSeed(dbPath, { force: true });
  const second = compter(dbPath);

  assert.match(secondeSortie, /Base existante supprimée/);
  assert.deepEqual(second, premier);
  assert.equal(second.clients, 2);
  assert.equal(second.factures, 2);
});

test('base existante sans --force : refus (code 1), fichier intact', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-seed-refus-'));
  const dbPath = path.join(dir, 'chantier.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Une « vraie » base avec une saisie qui n'appartient pas à la démonstration.
  const db = openDatabase(dbPath);
  db.prepare('INSERT INTO clients (nom, created_at) VALUES (?, ?)').run('Client réel à préserver', Date.now());
  db.close();
  const avant = fs.readFileSync(dbPath);

  const env = { ...process.env, DB_PATH: dbPath };
  delete env.SEED_FORCE;
  await assert.rejects(
    executer(process.execPath, ['scripts/seed.js'], { cwd: RACINE, env, timeout: 60000 }),
    (erreur) => {
      assert.equal(erreur.code, 1);
      assert.ok(erreur.stderr.includes(dbPath), 'le message doit nommer la base protégée');
      assert.match(erreur.stderr, /--force/);
      assert.match(erreur.stderr, /SEED_FORCE=1/);
      return true;
    },
  );

  assert.ok(fs.readFileSync(dbPath).equals(avant), 'le fichier SQLite doit rester identique');
  const verif = openDatabase(dbPath);
  try {
    assert.deepEqual(verif.prepare('SELECT nom FROM clients').all(), [{ nom: 'Client réel à préserver' }]);
  } finally {
    verif.close();
  }
});

test('base existante + SEED_FORCE=1 : base recréée', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-seed-env-'));
  const dbPath = path.join(dir, 'chantier.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const db = openDatabase(dbPath);
  db.prepare('INSERT INTO clients (nom, created_at) VALUES (?, ?)').run('Ancien client', Date.now());
  db.close();

  const { stdout } = await executer(process.execPath, ['scripts/seed.js'], {
    cwd: RACINE,
    env: { ...process.env, DB_PATH: dbPath, SEED_FORCE: '1' },
    timeout: 60000,
  });
  assert.match(stdout, /Base existante supprimée/);
  const compteurs = compter(dbPath);
  assert.equal(compteurs.clients, 2);
  assert.equal(compteurs.factures, 2);
});

test('le seed respecte CURRENCY_SYMBOL (le règlement de démo suit la devise de l’instance)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-seed-devise-'));
  const dbPath = path.join(dir, 'chantier.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { stdout } = await executer(process.execPath, ['scripts/seed.js'], {
    cwd: RACINE,
    env: { ...process.env, DB_PATH: dbPath, CURRENCY_SYMBOL: 'FCFA' },
    timeout: 60000,
  });

  assert.match(stdout, /Devise affichée \(CURRENCY_SYMBOL\) : FCFA/);
  // La devise est une affaire d'affichage : les montants stockés restent des entiers.
  const db = openDatabase(dbPath);
  try {
    const { montant } = db.prepare('SELECT montant FROM reglements_facture').get();
    assert.equal(Number.isInteger(montant), true);
    assert.ok(montant > 0);
  } finally {
    db.close();
  }
});

/** Date `AAAA-MM-JJ` décalée de `n` jours (même calcul que `jour()` du seed). */
function jourRelatif(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('lot 2 : journal, sorties récentes et rapport validé et envoyé pour « Résidence Palmeraie »', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-btp-seed-lot2-'));
  const dbPath = path.join(dir, 'chantier.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const sortie = await lancerSeed(dbPath);
  assert.match(sortie, /RAP-\d{4}-0001 .*validé par Mamadou Camara, 1 envoi WhatsApp/);

  const db = openDatabase(dbPath);
  try {
    const { id } = db.prepare("SELECT id FROM chantiers WHERE nom = 'Résidence Palmeraie'").get();
    // 35 sacs de ciment sortis sur les 7 derniers jours, 3 sorties récentes au total.
    const recentes = db.prepare(
      `SELECT a.nom, m.quantite FROM mouvements_stock m JOIN articles a ON a.id = m.article_id
        WHERE m.chantier_id = ? AND m.type = 'sortie' AND m.date_mouvement >= ?`,
    ).all(id, jourRelatif(-7));
    assert.equal(recentes.length, 3);
    assert.equal(recentes.filter((s) => s.nom.startsWith('Ciment')).reduce((n, s) => n + s.quantite, 0), 35);

    // 5 photos : zones Façade ×2, Étage 1 ×2, sans zone ×1 ; 3 datées « photo » (2 avec position).
    const photos = db.prepare('SELECT zone, source_date, prise_le, lat, lon FROM photos_chantier WHERE chantier_id = ? ORDER BY id').all(id);
    assert.equal(photos.length, 5);
    assert.deepEqual(photos.map((p) => p.zone), ['Façade', 'Étage 1', 'Étage 1', 'Façade', null]);
    assert.deepEqual(photos.map((p) => p.source_date), ['photo', 'photo', 'photo', 'ajout', 'ajout']);
    assert.equal(photos.filter((p) => p.lat !== null && p.lon !== null).length, 2);
    // prise_le relatif au jour du lancement, pas la date figée dans l'EXIF du fichier.
    assert.equal(photos[0].prise_le.slice(0, 10), jourRelatif(-5));

    const notes = db.prepare('SELECT type, levee_le FROM notes_chantier WHERE chantier_id = ?').all(id);
    assert.equal(notes.filter((n) => n.type === 'travaux').length, 3);
    assert.equal(notes.filter((n) => n.type === 'blocage').length, 2);
    assert.equal(notes.filter((n) => n.type === 'blocage' && n.levee_le !== null).length, 1);

    // Un rapport validé et envoyé, sur une période ancienne.
    const rapports = db.prepare('SELECT id, statut, au, valide_par, empreinte FROM rapports_chantier WHERE chantier_id = ?').all(id);
    assert.equal(rapports.length, 1);
    assert.equal(rapports[0].statut, 'valide');
    assert.equal(rapports[0].valide_par, 'Mamadou Camara');
    assert.equal(rapports[0].au, jourRelatif(-14));
    assert.match(rapports[0].empreinte, /^[0-9a-f]{64}$/);
    const envois = db.prepare('SELECT canal FROM envois_rapport WHERE rapport_id = ?').all(rapports[0].id);
    assert.deepEqual(envois.map((e) => e.canal), ['whatsapp']);
  } finally {
    db.close();
  }

  // Le journal récent est prêt pour un NOUVEAU rapport : tout y entre, ciment compris.
  const instance = startServer({ port: 0, dbPath });
  t.after(() => instance.close());
  if (!instance.server.listening) await once(instance.server, 'listening');
  const reponse = await fetch(`${instance.url}/api/chantiers/1/rapports`, { method: 'POST' });
  assert.equal(reponse.status, 201);
  const nouveau = await reponse.json();
  assert.equal(nouveau.du, jourRelatif(-13));
  assert.deepEqual(nouveau.contenu.compte, { photos: 5, notes: 5 });
  assert.deepEqual(nouveau.contenu.materiaux.find((m) => m.article.startsWith('Ciment')), { article: 'Ciment CIM II 42,5', unite: 'sac', quantite: 35 });
  assert.deepEqual(nouveau.contenu.photos_par_zone.map((z) => z.zone), ['Étage 1', 'Façade', 'Sans zone']);
});
