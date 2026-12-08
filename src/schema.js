/** Schéma SQLite du produit, idempotent au démarrage. */
export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS clients (
     id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT NOT NULL, telephone TEXT, adresse TEXT, created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS chantiers (
     id INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER NOT NULL REFERENCES clients(id), nom TEXT NOT NULL, lieu TEXT,
     statut TEXT DEFAULT 'en_cours', date_debut TEXT, created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS articles (
     id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT NOT NULL, unite TEXT NOT NULL, seuil_alerte INTEGER DEFAULT 0, created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS mouvements_stock (
     id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL REFERENCES articles(id), chantier_id INTEGER REFERENCES chantiers(id),
     type TEXT NOT NULL CHECK(type IN ('entree', 'sortie')), quantite INTEGER NOT NULL CHECK(quantite > 0), date_mouvement TEXT NOT NULL,
     motif TEXT, created_at INTEGER NOT NULL, annule_par_id INTEGER REFERENCES mouvements_stock(id)
   )`,
  `CREATE TABLE IF NOT EXISTS transactions_caisse (
     id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL CHECK(type IN ('entree', 'sortie')), montant INTEGER NOT NULL CHECK(montant > 0),
     mode_paiement TEXT NOT NULL CHECK(mode_paiement IN ('especes', 'mobile_money', 'virement', 'cheque')), categorie TEXT NOT NULL,
     motif TEXT NOT NULL, chantier_id INTEGER REFERENCES chantiers(id), date_transaction TEXT NOT NULL, created_at INTEGER NOT NULL,
     annule_par_id INTEGER REFERENCES transactions_caisse(id)
   )`,
  `CREATE TABLE IF NOT EXISTS factures (
     id INTEGER PRIMARY KEY AUTOINCREMENT, numero TEXT UNIQUE NOT NULL, chantier_id INTEGER NOT NULL REFERENCES chantiers(id),
     date_emission TEXT NOT NULL, date_echeance TEXT, statut TEXT DEFAULT 'en_attente' CHECK(statut IN ('en_attente', 'partielle', 'soldee')), created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS lignes_facture (
     id INTEGER PRIMARY KEY AUTOINCREMENT, facture_id INTEGER NOT NULL REFERENCES factures(id), designation TEXT NOT NULL,
     quantite INTEGER NOT NULL CHECK(quantite > 0), prix_unitaire INTEGER NOT NULL CHECK(prix_unitaire >= 0), total_ligne INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS reglements_facture (
     id INTEGER PRIMARY KEY AUTOINCREMENT, facture_id INTEGER NOT NULL REFERENCES factures(id), montant INTEGER NOT NULL CHECK(montant > 0),
     mode_paiement TEXT NOT NULL, date_reglement TEXT NOT NULL, reference TEXT, transaction_caisse_id INTEGER REFERENCES transactions_caisse(id), created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS historique_saisies (
     id INTEGER PRIMARY KEY AUTOINCREMENT, domaine TEXT NOT NULL CHECK(domaine IN ('stock', 'caisse', 'facture')), reference_id INTEGER NOT NULL,
     action TEXT NOT NULL CHECK(action IN ('annulation', 'correction')), motif TEXT NOT NULL, valeur_avant TEXT NOT NULL, valeur_apres TEXT, created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS photos_chantier (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     chantier_id INTEGER NOT NULL REFERENCES chantiers(id),
     cle TEXT NOT NULL, zone TEXT, legende TEXT, prise_le TEXT,
     source_date TEXT NOT NULL CHECK(source_date IN ('photo','ajout')),
     lat REAL, lon REAL, largeur INTEGER NOT NULL, hauteur INTEGER NOT NULL, taille INTEGER NOT NULL,
     image BLOB NOT NULL, vignette BLOB NOT NULL, retiree_le INTEGER, ajoutee_le INTEGER NOT NULL,
     UNIQUE(chantier_id, cle)
   )`,
  `CREATE TABLE IF NOT EXISTS notes_chantier (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     chantier_id INTEGER NOT NULL REFERENCES chantiers(id),
     cle TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('travaux','blocage')), texte TEXT NOT NULL,
     zone TEXT, levee_le INTEGER, ajoutee_le INTEGER NOT NULL,
     UNIQUE(chantier_id, cle)
   )`,
  `CREATE TABLE IF NOT EXISTS rapports_chantier (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     chantier_id INTEGER NOT NULL REFERENCES chantiers(id),
     numero TEXT UNIQUE,
     statut TEXT NOT NULL DEFAULT 'brouillon' CHECK(statut IN ('brouillon','valide')),
     du TEXT NOT NULL,
     au TEXT NOT NULL,
     avancement INTEGER CHECK(avancement BETWEEN 0 AND 100),
     mot_du_chef TEXT,
     exclusions TEXT NOT NULL DEFAULT '[]',
     remplace_id INTEGER REFERENCES rapports_chantier(id),
     genere_le INTEGER NOT NULL,
     valide_le INTEGER,
     valide_par TEXT,
     contenu TEXT,
     pdf BLOB,
     empreinte TEXT UNIQUE
   )`,
  `CREATE TABLE IF NOT EXISTS envois_rapport (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     rapport_id INTEGER NOT NULL REFERENCES rapports_chantier(id),
     canal TEXT NOT NULL CHECK(canal IN ('whatsapp','partage','autre')),
     destinataire TEXT,
     envoye_le INTEGER NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS envois_rapport_rapport ON envois_rapport(rapport_id)',
];

export function initSchema(db) {
  for (const statement of SCHEMA_STATEMENTS) db.exec(statement);
  // Bases créées avant H8 reçoivent les colonnes sans perdre leurs données.
  for (const statement of [
    'ALTER TABLE mouvements_stock ADD COLUMN annule_par_id INTEGER REFERENCES mouvements_stock(id)',
    'ALTER TABLE transactions_caisse ADD COLUMN annule_par_id INTEGER REFERENCES transactions_caisse(id)',
  ]) {
    try { db.exec(statement); } catch (error) {
      if (!String(error.message).includes('duplicate column name')) throw error;
    }
  }
  // Déclencheurs de figeage d'un rapport validé (D17), recréés à chaque démarrage
  // (SQLite ne connaît pas CREATE TRIGGER IF NOT EXISTS).
  db.exec('DROP TRIGGER IF EXISTS rapports_chantier_fige_update');
  db.exec('DROP TRIGGER IF EXISTS rapports_chantier_fige_delete');
  db.exec(
    `CREATE TRIGGER rapports_chantier_fige_update BEFORE UPDATE ON rapports_chantier
       WHEN OLD.statut = 'valide'
       BEGIN SELECT RAISE(ABORT, 'Rapport validé : il ne se modifie plus'); END`,
  );
  db.exec(
    `CREATE TRIGGER rapports_chantier_fige_delete BEFORE DELETE ON rapports_chantier
       WHEN OLD.statut = 'valide'
       BEGIN SELECT RAISE(ABORT, 'Rapport validé : il ne se modifie plus'); END`,
  );
  return db;
}
