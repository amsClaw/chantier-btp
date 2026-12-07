# HISTOIRES — Lot 2 de Gestion de chantier : « le rapport de chantier avec preuve »

Suite de `docs/HISTOIRES.md` (H1 à H8 fusionnées). Spécification : `SPEC-LOT2.md` (exigences
numérotées E1 à E13, décisions D1 à D28). Six histoires, **à réaliser dans l'ordre strict** :

```
H9 (API journal + EXIF) → H10 (écran Journal) → H11 (montage + validation)
   → H12 (PDF, empreinte, envois, vérification) → H13 (écrans Rapport) → H14 (recette du lot)
```

Règles communes à toutes les histoires du lot :

- **Aucune dépendance nouvelle** dans `package.json` (D2) ; JavaScript natif, modules ES.
- **On ajoute, on ne réécrit pas** : tables nouvelles dans `src/schema.js` (instructions
  `CREATE … IF NOT EXISTS` ajoutées à `SCHEMA_STATEMENTS`), routeurs nouveaux montés dans
  `src/app.js` à l'endroit prévu (« Histoires suivantes : ajouter ici… »). Aucune route, table ni
  test du lot 1 n'est modifié, sauf le branchement explicitement cité.
- Code d'écran nouveau dans **ses propres fichiers** `public/*.js` (D28) ; `public/app.js` ne
  reçoit que le branchement cité dans l'histoire.
- Dates techniques en millisecondes (`INTEGER`, comme `created_at`) ; affichage au format
  « 07/12/2026 à 14h32 » (heure locale du serveur / du navigateur).
- Erreurs en JSON `{ "error": "<phrase en français simple>" }` ; jamais de route ni de trace
  technique dans le texte montré à l'utilisateur.
- `npm test` vert à la fin de chaque histoire, sans réseau ni navigateur (sauf H14 pour le
  parcours filmé, qui tourne dans l'image des ouvriers).
- Aucune vraie donnée personnelle : noms, numéros, photos et positions de démonstration fictifs.

---

## Histoire 9 — Journal de chantier côté serveur : photos, notes et lecture EXIF

**Complexité :** standard
**Budget :** ≤ 8 fichiers, ≈ 650 lignes de code (hors tests) — aucun fichier de code > 300 lignes
**Dépend de :** H8 (fusionnée). **Exigences :** E1, E2, E3, E4, E5, E13.

**Résultat attendu :** l'API sait recevoir et restituer les photos (réduites, avec date et
position d'origine) et les notes d'un chantier, sans doublon en cas de renvoi, et un module pur
lit la date et la position GPS dans l'EXIF d'un JPEG.

**Critères d'acceptation :**

1. **Module `public/exif.js`** (module ES pur, aucune API du DOM, importable par le navigateur
   et par `node --test`), exportant :
   - `lireExif(octets: Uint8Array|ArrayBuffer) → { prise_le: 'AAAA-MM-JJTHH:MM:SS' | null, lat: number|null, lon: number|null }` :
     segment APP1 `Exif`, en-tête TIFF petit- ou gros-boutiste, IFD0 → sous-IFD Exif (`0x8769`)
     → `DateTimeOriginal` (`0x9003`), à défaut `DateTimeDigitized` (`0x9004`) ; IFD GPS
     (`0x8825`) → `GPSLatitudeRef/GPSLatitude/GPSLongitudeRef/GPSLongitude` (3 rationnels →
     degrés décimaux, 5 décimales, négatif pour S/W). **Ne lève jamais** : fichier non JPEG,
     tronqué ou corrompu → `{ prise_le: null, lat: null, lon: null }`. Ne lit que les 128 premiers Ko.
   - `dimensionsJpeg(octets) → { largeur, hauteur, composantes } | null` (marqueur SOF0/SOF2).
   - `datePlausible(priseLe: string, recuLe: number) → boolean` : vrai si après le
     2000-01-01T00:00:00 et pas plus de 24 h après `recuLe` (D5).
2. **Tables** ajoutées au schéma :
   - `photos_chantier (id INTEGER PRIMARY KEY AUTOINCREMENT, chantier_id INTEGER NOT NULL REFERENCES chantiers(id), cle TEXT NOT NULL, zone TEXT, legende TEXT, prise_le TEXT, source_date TEXT NOT NULL CHECK(source_date IN ('photo','ajout')), lat REAL, lon REAL, largeur INTEGER NOT NULL, hauteur INTEGER NOT NULL, taille INTEGER NOT NULL, image BLOB NOT NULL, vignette BLOB NOT NULL, retiree_le INTEGER, ajoutee_le INTEGER NOT NULL, UNIQUE(chantier_id, cle))`
   - `notes_chantier (id INTEGER PRIMARY KEY AUTOINCREMENT, chantier_id INTEGER NOT NULL REFERENCES chantiers(id), cle TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('travaux','blocage')), texte TEXT NOT NULL, zone TEXT, levee_le INTEGER, ajoutee_le INTEGER NOT NULL, UNIQUE(chantier_id, cle))`
3. **Routeur `src/routes/journal.js`** monté sous `/api` :
   - `POST /api/chantiers/:id/photos` — corps JSON `{ cle, image, vignette, zone?, legende?, prise_le?, lat?, lon? }`,
     `image`/`vignette` en base64 JPEG. **Piège connu :** `express.json()` global de `src/app.js`
     plafonne à 100 Ko ; monter **avant lui** `express.json({ limit: '3mb' })` sur ce seul chemin
     (un corps déjà lu n'est pas relu). Au-delà de 3 Mo → 413 « Photo trop lourde ».
     Contrôles : chantier existant (404), `cle` 8–64 caractères `[A-Za-z0-9_-]` (400), image et
     vignette commençant par `FF D8` et dont `dimensionsJpeg` répond (400 « Ce fichier n'est pas
     une photo JPEG »), zone ≤ 60 car., légende ≤ 200 car., `lat` ∈ [-90, 90] et `lon` ∈ [-180, 180]
     ou absents (400). `ajoutee_le` = heure du serveur ; `source_date = 'photo'` **seulement si**
     `prise_le` est fourni, au format attendu et `datePlausible` ; sinon `prise_le = null`,
     `source_date = 'ajout'` (D5) — jamais d'erreur pour une date implausible.
     Même `cle` déjà reçue pour ce chantier → **200** avec la photo existante, rien d'inséré ;
     création → **201**. Réponse : la photo **sans** les BLOB.
   - `GET /api/photos/:id/image` et `GET /api/photos/:id/vignette` — `image/jpeg`,
     `Cache-Control: public, max-age=31536000, immutable` ; 404 si inconnue.
   - `PATCH /api/photos/:id` — `{ legende?, zone? }` seulement (400 sur tout autre champ).
   - `POST /api/photos/:id/retirer` — pose `retiree_le` (une fois ; 409 si déjà retirée). Aucune route `DELETE`.
   - `POST /api/chantiers/:id/notes` — `{ cle, type, texte, zone? }` ; texte 1–1 000 car. ; même
     règle de clé (200/201).
   - `POST /api/notes/:id/lever` — seulement pour `type = 'blocage'` non levé (sinon 409) ; pose `levee_le`.
   - `GET /api/chantiers/:id/journal?avant=<ms>` — au plus 50 éléments non retirés, photos et
     notes mêlées, triés par **date effective** décroissante (photo : `prise_le` si
     `source_date='photo'`, sinon `ajoutee_le` ; note : `ajoutee_le`), chacun avec
     `genre: 'photo'|'note'`, `date_effective` (ISO) et `source_date` ; jamais de BLOB ;
     `avant` pagine vers les plus anciens.
   - `GET /api/chantiers/:id/zones` — zones déjà utilisées sur ce chantier, triées, sans doublon.
4. **Tests `test/journal.test.js`** (≥ 12 tests), avec une aide de test qui **fabrique** un petit
   JPEG valide et, au besoin, y insère un segment EXIF (date, GPS, gros- ou petit-boutiste) —
   aucun fichier binaire versionné :
   - `lireExif` : date + GPS (Nord/Ouest → lon négative), boutisme inverse, sans EXIF, fichier
     tronqué, octets aléatoires (ne lève pas).
   - photo avec date plausible → `source_date 'photo'` ; date 1970 ou 2031 → `'ajout'` et `prise_le null` ;
   - double envoi même clé → 200, une seule ligne ; corps de 3,5 Mo → 413 ; PNG → 400 ;
   - image servie identique octet pour octet, en-tête `immutable` ;
   - note bloquante levée une fois, deuxième levée → 409 ; lever une note Travaux → 409 ;
   - journal trié par date effective, photo retirée absente ;
   - chantier inconnu → 404, puis `GET /health` → 200.
5. `npm test` vert, aucune régression des 77 tests existants.

**Ne touche pas :** interface (`index.html`, `public/app.js`, styles), stock, caisse, factures,
`package.json`.

**Résultat visible :** `npm test` vert ; un `curl` d'une photo de démonstration renvoie le
JPEG, et le journal JSON indique pour chaque photo « photo » ou « ajout » comme source de la date.

---

## Histoire 10 — Écran « Journal » sur téléphone : ajouter photos et notes, même avec une connexion faible

**Complexité :** standard
**Budget :** ≤ 6 fichiers, ≈ 600 lignes de code (hors tests) — `public/journal.js` ≤ 350 lignes
**Dépend de :** H9. **Exigences :** E2, E3, E4, E5, E13 ; vocabulaire de `SPEC-LOT2.md`.

**Résultat attendu :** depuis la carte d'un chantier, le chef ouvre le Journal, prend ou choisit
plusieurs photos, les voit partir une par une (réduites, datées), ajoute des notes Travaux ou
Bloquant, et lit le fil du chantier avec la source de chaque date.

**Critères d'acceptation :**

1. **Branchement** : sur chaque carte de l'onglet Chantiers, un bouton **« Journal et rapports »**
   (seul ajout dans `public/app.js`, avec l'import du module) ouvre une vue `#vue-journal`
   (nouvelle `<section class="vue">` d'`index.html`) titrée du nom du chantier, avec un bouton
   **« ← Chantiers »** pour revenir. La barre d'onglets reste visible ; aucun 5e onglet (D1).
2. **Nouveau fichier `public/journal.js`** (module ES) contenant toute la logique de l'écran ;
   il importe `lireExif` de `public/exif.js` et `echapper` de `public/app.js`.
3. **« 📷 Ajouter des photos »** : `<input type="file" accept="image/*" multiple>` (le téléphone
   propose appareil photo ou galerie). Pour chaque fichier, dans cet ordre : lire l'EXIF sur
   les 128 premiers Ko **du fichier d'origine** ; dessiner l'image dans un `canvas` et produire
   la photo (1 280 px max sur le grand côté, `image/jpeg` qualité 0,7) et la vignette (240 px,
   qualité 0,6) ; générer une `cle` aléatoire (gardée tant que la photo n'est pas acceptée).
   Les champs **Zone** (avec `<datalist>` alimentée par `GET …/zones`) et **Légende** du
   formulaire s'appliquent au lot de photos choisi.
4. **Envoi une par une** avec le compteur **« 2 / 5 envoyées »** dans l'écran ; une photo en
   échec (réseau, 5xx) reste listée avec sa vignette et un bouton **« Réessayer »** qui renvoie
   **la même clé** ; une erreur 4xx affiche le message du serveur. Fermer le formulaire pendant
   l'envoi est empêché (« Envoi en cours… »).
5. **« ✎ Ajouter une note »** : dialogue avec **Type : Travaux / Bloquant** (deux gros boutons
   radio, Travaux par défaut), texte (`<textarea>`, 1 000 car. max, compteur), Zone. Clé
   générée à l'ouverture du dialogue, réutilisée si l'envoi échoue et qu'on renvoie.
6. **Fil du chantier** (`GET …/journal`, bouton « Voir plus ancien » s'il y a 50 éléments) :
   - photo : vignette (`loading="lazy"`, ouvre l'image entière au toucher), légende, zone,
     date « 05/12/2026 à 14h32 » + badge **« date de la photo »** ou **« date d'ajout »**,
     position « 9.53712, -13.67891 » si présente ; actions **Modifier** (légende, zone) et **Retirer**
     (confirmation « Cette photo ne sera plus proposée dans les prochains rapports. »).
   - note : badge **Travaux** ou **Bloquant** (couleur distincte), texte, zone, date ; pour un
     bloquant ouvert, action **« Marquer comme levé »** ; levé → badge **« Levé le … »**.
   - fil vide : « Aucune photo ni note pour ce chantier. Touchez « 📷 Ajouter des photos » pour commencer. »
7. Ergonomie (exigence 10 du lot 1 conservée) : cibles ≥ 44 px, aucun défilement horizontal à
   375 px, vignettes en grille de 2 colonnes, tout texte saisi passé par `echapper`.
8. **Tests `test/ui-journal.test.js`** (sans navigateur, comme `test/ui.test.js`) : la vue et les
   dialogues existent dans `index.html` ; chaque sélecteur interrogé par `public/journal.js`
   existe dans la page ; `public/journal.js` appelle les routes de H9 et réutilise la clé au
   « Réessayer » ; le canvas utilise 1 280 et 240 px ; badges « date de la photo » / « date
   d'ajout » présents ; nouvelles classes CSS cliquables à 44 px ; `GET /public/journal.js` et
   `GET /public/exif.js` servis en JavaScript.
9. `npm test` vert, aucune régression.

**Ne touche pas :** routes serveur (H9 figée), rapports, onglets Stock/Caisse/Factures.

**Résultat visible :** sur un téléphone, on ajoute 3 photos et 2 notes à « Résidence Palmeraie »
et on les voit dans le fil, chacune avec sa source de date.

---

## Histoire 11 — Monter le rapport par des règles, le relire, le valider (rapport figé)

**Complexité :** standard
**Budget :** ≤ 6 fichiers, ≈ 600 lignes de code (hors tests) — aucun fichier de code > 300 lignes
**Dépend de :** H10. **Exigences :** E6, E7 (sauf PDF et empreinte, posés en H12), E8, E11.

**Résultat attendu :** l'API prépare un brouillon de rapport pour une période, le monte selon le
gabarit fixe (avancement, travaux, bloquants, matériaux du stock, photos par zone), accepte les
réglages du chef, puis le valide : numéro attribué, contenu figé, plus aucune modification possible.

**Critères d'acceptation :**

1. **Table** `rapports_chantier (id INTEGER PRIMARY KEY AUTOINCREMENT, chantier_id INTEGER NOT NULL REFERENCES chantiers(id), numero TEXT UNIQUE, statut TEXT NOT NULL DEFAULT 'brouillon' CHECK(statut IN ('brouillon','valide')), du TEXT NOT NULL, au TEXT NOT NULL, avancement INTEGER CHECK(avancement BETWEEN 0 AND 100), mot_du_chef TEXT, exclusions TEXT NOT NULL DEFAULT '[]', remplace_id INTEGER REFERENCES rapports_chantier(id), genere_le INTEGER NOT NULL, valide_le INTEGER, valide_par TEXT, contenu TEXT, pdf BLOB, empreinte TEXT UNIQUE)`
   et **déclencheurs** SQLite : `BEFORE UPDATE … WHEN OLD.statut = 'valide'` et `BEFORE DELETE`
   sur un rapport validé → `RAISE(ABORT, 'Rapport validé : il ne se modifie plus')` (D17).
   (`pdf` et `empreinte` restent `NULL` dans cette histoire ; H12 les remplit dans le même `UPDATE`
   que la validation.)
2. **Fonction pure `src/rapport/montage.js`** : `monterRapport({ chantier, client, photos, notes, sorties, du, au, exclusions, avancement, mot_du_chef })`
   → objet `contenu` (sans BLOB, avec `photo_id`) suivant **exactement** le gabarit de l'exigence
   E6 : `entete`, `avancement`, `travaux[]` (ordre chronologique), `bloquants[]` (ouverts à la date
   `au` + levés dans la période, avec `signale_le`, `levee_le`), `materiaux[]` (`{ article, unite, quantite }`,
   triés par nom), `photos_par_zone[]` (`{ zone, photos[] }`, zones alphabétiques sans tenir compte
   des accents/majuscules, « Sans zone » en dernier, chronologique dans la zone), `compte`
   (`{ photos, notes }`). Date d'un élément pour la période = jour de sa date effective (H9).
   Exclusions au format `["photo:12","note:3"]`. Aucune lecture de base dans ce module.
3. **Matériaux (D26)** : sorties (`type='sortie'`) du chantier avec `date_mouvement` entre `du`
   et `au` inclus, **sauf** celles qui ont `annule_par_id` non nul et celles qui sont elles-mêmes
   la compensation d'un autre mouvement (`id IN (SELECT annule_par_id FROM mouvements_stock WHERE annule_par_id IS NOT NULL)`),
   additionnées par article.
4. **Routeur `src/routes/rapports.js`** monté sous `/api` :
   - `POST /api/chantiers/:id/rapports` — crée le brouillon avec la période par défaut (E6 :
     lendemain du `au` du dernier rapport validé, sinon `date_debut` du chantier, sinon jour du
     plus ancien élément ; `au` = aujourd'hui) et `avancement` prérempli depuis le dernier validé.
     Brouillon déjà existant pour ce chantier → **409** `{ error, rapport_id }`. Rien à mettre
     (aucun élément, matériau ni bloquant) → **400** « Rien à mettre dans ce rapport sur cette période ».
   - `GET /api/chantiers/:id/rapports` — liste (plus récent d'abord) : `id, numero, statut, du, au, genere_le, valide_le, valide_par, remplace_id, remplace_par_numero`.
   - `GET /api/rapports/:id` — brouillon : `contenu` **recalculé** à chaque appel (D13) + liste de
     tous les éléments de la période avec `inclus: true|false` ; validé : `contenu` **figé** lu en base.
   - `PATCH /api/rapports/:id` — `{ du?, au?, avancement?, mot_du_chef?, exclusions? }` ;
     `du ≤ au`, `au` pas dans le futur, avancement entier 0–100, mot ≤ 500 car. (400) ; rapport
     validé → **409** « Rapport validé : il ne se modifie plus. Faites un rapport corrigé. ».
   - `POST /api/rapports/:id/valider` — `{ valide_par }` (2–60 caractères après nettoyage, 400
     sinon) ; refuse si plus de 40 photos incluses (400 « 40 photos au plus par rapport : décochez-en »)
     ou si le contenu est vide (400). Dans **une transaction** : numéro `RAP-AAAA-NNNN` (année de
     validation, séquence sans trou), `contenu` figé en JSON (légendes et dates copiées),
     `statut='valide'`, `valide_le` = heure serveur, `valide_par`. Déjà validé → 409.
   - `POST /api/rapports/:id/corriger` — sur un rapport validé : crée un brouillon de même
     période, `remplace_id` = id d'origine (409 si un brouillon existe déjà pour le chantier).
5. **Tests `test/rapports.test.js`** (≥ 12 tests) : période par défaut (premier rapport, puis
   rapport suivant qui commence au lendemain) ; gabarit (ordre des zones, « Sans zone » en
   dernier, chronologie) ; bloquant ouvert ancien inclus, bloquant levé avant la période exclu ;
   matériaux additionnés et sortie annulée (H8) exclue ; exclusion d'une photo ; photo retirée
   jamais incluse ; brouillon recalculé après ajout d'une photo ; numérotation `RAP-2026-0001`
   puis `0002` sans trou malgré un brouillon jamais validé ; `PATCH` après validation → 409 ;
   `UPDATE` SQL direct sur un rapport validé → exception ; légende modifiée après validation →
   contenu figé inchangé ; rapport corrigé lié à l'original ; 41 photos → 400.
6. `npm test` vert, aucune régression.

**Ne touche pas :** interface, PDF, envois, journal (H9 figé sauf lecture), stock (lecture seule).

**Résultat visible :** en API, un brouillon de rapport pour « Résidence Palmeraie » renvoie les
sections du gabarit ; après validation il porte `RAP-2026-0001` et refuse toute modification.

---

## Histoire 12 — Le PDF du rapport, son empreinte, les envois et la vérification

**Complexité :** standard
**Budget :** ≤ 7 fichiers, ≈ 700 lignes de code (hors tests) — `src/rapport/pdf.js` ≤ 300 lignes,
`src/rapport/mise-en-page.js` ≤ 300 lignes
**Dépend de :** H11. **Exigences :** E7 (PDF + empreinte), E9, E10 (partie serveur), E11, E12.

**Résultat attendu :** à la validation, le serveur fabrique un PDF A4 propre en JavaScript pur,
le stocke avec son empreinte SHA-256 ; on peut le télécharger, noter ses envois, et vérifier
qu'un PDF reçu est bien un rapport validé non modifié.

**Critères d'acceptation :**

1. **`src/rapport/pdf.js`** — petit écrivain PDF 1.4 sans dépendance : pages A4 (595 × 842 pt),
   texte en `Helvetica` et `Helvetica-Bold` (polices standard, `/Encoding /WinAnsiEncoding`,
   non embarquées), conversion des chaînes en octets WinAnsi (accents français, `œ`, `’`, `«`,
   `»`, `€` ; tout autre caractère → `?`), échappement de `(`, `)`, `\` ; largeurs Helvetica
   pour couper les lignes au mot ; rectangles pleins (barre d'avancement) ; images JPEG intégrées
   **telles quelles** (`/Filter /DCTDecode`, `/DeviceRGB` ou `/DeviceGray` selon `dimensionsJpeg`) ;
   table `xref` et `trailer` corrects. Sortie déterministe : **aucune date de création** ni
   identifiant aléatoire dans le fichier (même contenu → mêmes octets).
2. **`src/rapport/mise-en-page.js`** — `pdfDuRapport(contenu, rapport, lireImage)` → `Buffer` :
   le gabarit E6 dans l'ordre, titres de section, « Aucune sortie de stock enregistrée sur la
   période » si besoin, photos **deux par ligne** (largeur ~250 pt, proportions gardées) avec
   légende, date + « date de la photo » / « date d'ajout », position si présente ; saut de page
   automatique (jamais une photo coupée) ; pied de page sur chaque page
   « RAP-… — validé par … le … — page n/N » ; mention finale « Document validé le … . Pour vérifier
   qu'il n'a pas été modifié, demandez à l'émetteur de le passer dans « Vérifier un PDF ». »
3. **Validation (H11) complétée** : dans la même transaction et le même `UPDATE`, `pdf` (BLOB)
   et `empreinte` (SHA-256 hexadécimal du PDF, `node:crypto`) sont enregistrés. Une erreur de
   fabrication annule toute la validation (le rapport reste brouillon, 500 JSON propre).
4. **Table** `envois_rapport (id INTEGER PRIMARY KEY AUTOINCREMENT, rapport_id INTEGER NOT NULL REFERENCES rapports_chantier(id), canal TEXT NOT NULL CHECK(canal IN ('whatsapp','partage','autre')), destinataire TEXT, envoye_le INTEGER NOT NULL)`.
5. **Routes** (dans un nouveau fichier `src/routes/preuve.js` pour garder `rapports.js` sous 350 lignes) :
   - `GET /api/rapports/:id/pdf` — `application/pdf`, `Content-Disposition: attachment; filename="RAP-2026-0001-residence-palmeraie.pdf"`
     (nom sans accents ni espaces), en-tête `X-Empreinte` ; brouillon → 409 « Validez le rapport
     avant de le télécharger ».
   - `POST /api/rapports/:id/envois` — `{ canal, destinataire? }` (≤ 80 car.) ; brouillon → 409 ;
     `envoye_le` = heure serveur ; renvoie la liste des envois.
   - `GET /api/rapports/:id` et la liste (H11) exposent désormais `empreinte`, `envois[]` et un
     champ `etat` : `brouillon` | `valide` | `envoye` (au moins un envoi), plus `trace` : la phrase
     E11 prête à afficher (« Généré le … · Validé par … le … · Envoyé le … (WhatsApp) »).
   - `POST /api/rapports/verifier` — corps brut `application/pdf` (`express.raw`, limite 20 Mo,
     monté avant le `express.json` global) ; réponse `{ trouve: true, rapport: { id, numero, chantier, valide_par, valide_le, envois, remplace_par_numero } }`
     ou `{ trouve: false }` ; corps vide ou ne commençant pas par `%PDF` → 400.
6. **Tests `test/preuve.test.js`** (≥ 10 tests) : le PDF commence par `%PDF-1.4` et finit par
   `%%EOF`, `xref` cohérente (chaque décalage pointe sur `n 0 obj`) ; il contient en clair les
   chaînes « Matériaux utilisés », le nom du validateur et l'octet WinAnsi de « é » (`0xE9`) ; un
   émoji devient `?` ; un rapport à 5 photos produit 5 objets `/DCTDecode` ; deux téléchargements
   → mêmes octets, empreinte = `X-Empreinte` = valeur en base ; vérification du PDF téléchargé →
   `trouve: true` ; un octet modifié → `trouve: false` ; PDF d'un brouillon → 409 ; envoi sur
   brouillon → 409 ; deux envois listés et `etat: 'envoye'` ; échec simulé de fabrication → le
   rapport reste brouillon.
7. `npm test` vert, aucune régression.

**Ne touche pas :** interface, journal, règles de montage (H11) hors branchement de la validation.

**Résultat visible :** le PDF du rapport validé s'ouvre dans un navigateur et sur un téléphone,
lisible, photos comprises ; la vérification le reconnaît, et ne reconnaît plus sa copie modifiée.

---

## Histoire 13 — Écrans « Rapport » : relire, valider, envoyer au client, vérifier un PDF

**Complexité :** standard
**Budget :** ≤ 6 fichiers, ≈ 650 lignes de code (hors tests) — `public/rapports.js` ≤ 350 lignes
**Dépend de :** H12. **Exigences :** E6 à E13 (côté écran) ; vocabulaire de `SPEC-LOT2.md`.

**Résultat attendu :** depuis le Journal, le chef prépare le rapport, le relit sur son téléphone
tel que le client le verra, le valide avec son nom, puis l'envoie en 3 étapes guidées ; la trace
« généré / validé / envoyé » est visible partout, et un PDF reçu peut être vérifié.

**Critères d'acceptation :**

1. **Bloc « Rapports »** en bas de l'écran Journal (branché depuis `public/journal.js`) : liste
   des rapports (numéro ou « Brouillon », période, badge d'état **Brouillon / Validé / Envoyé /
   Remplacé par RAP-…**, phrase de trace) ; boutons **« Préparer le rapport »** (ou « Reprendre le
   brouillon » s'il existe — le 409 de H11 ouvre le brouillon existant) et **« Vérifier un PDF »**.
   Le message 400 « Rien à mettre… » est affiché tel quel.
2. **Nouveau fichier `public/rapports.js`** (module ES) pour toute la logique des écrans Rapport ;
   nouvelle vue `#vue-rapport` dans `index.html`, avec « ← Journal ».
3. **Écran Rapport — brouillon** : en haut, **Période du / au** (`<input type="date">`),
   **Avancement (%)** (`<input type="number" min="0" max="100">` + barre), **Mot du chef**
   (`<textarea>`, compteur 500) ; enregistrés par `PATCH` à la sortie du champ (message
   « Enregistré » dans le bandeau d'état existant). Dessous, l'**aperçu** dans l'ordre du gabarit
   (mêmes titres que le PDF) ; chaque photo et note porte la case **« Dans le rapport »** (coché par
   défaut) qui met à jour `exclusions`. Bouton principal **« Valider le rapport »**.
4. **Dialogue de validation** : champ **« Votre nom »** prérempli depuis `localStorage`
   (`chantier-btp.validateur`), texte « Après validation, ce rapport ne pourra plus être modifié. »,
   boutons **« Je valide »** / « Annuler » ; erreurs 400 (40 photos, nom vide) affichées dans le
   dialogue.
5. **Écran Rapport — validé** : numéro, phrase de trace, aperçu figé (sans cases ni champs), puis
   l'encadré **« Envoyer au client »** en 3 étapes numérotées :
   ① **« Télécharger le PDF »** (lien vers `/api/rapports/:id/pdf`) — remplacé par
   **« Partager le PDF »** si `navigator.canShare?.({ files: [pdf] })` est vrai (`navigator.share`
   avec le fichier) ;
   ② **« Ouvrir WhatsApp »** — lien `wa.me` construit par une **fonction pure exportée**
   `lienWhatsApp(telephone, message, indicatif)` (règles E10 ; indicatif lu dans `GET /api/config`,
   qui expose désormais `indicatif_pays` depuis `INDICATIF_PAYS`, défaut `224` — seul ajout à
   `src/config.js` ; **seule modification permise d'un test du lot 1** : l'égalité stricte de
   `test/config.test.js` ligne ~80 reçoit le nouveau champ) avec le message prérempli de E10 ;
   ③ **« J'ai envoyé le rapport »** — dialogue canal (WhatsApp / Partage / Autre) + destinataire
   facultatif → `POST …/envois`, puis trace mise à jour.
   Liste des envois (« Envoyé le … (WhatsApp) à … »). Bouton secondaire **« Faire un rapport
   corrigé »** (confirmation : « L'ancien rapport restera consultable et sera marqué remplacé. »).
6. **Écran « Vérifier un PDF »** : bouton **« Choisir le PDF »** (`accept="application/pdf"`),
   envoi brut à `/api/rapports/verifier`, réponse en gros : ✅ « Ce PDF est le rapport RAP-… du
   chantier …, validé par … le …, non modifié. » (+ envois, + « Remplacé par … » le cas échéant) ou
   ❌ « Ce PDF ne correspond à aucun rapport validé : il a pu être modifié, ou il ne vient pas de
   cette application. »
7. Ergonomie : cibles ≥ 44 px, aucun défilement horizontal à 375 px, tout texte saisi passé par
   `echapper`, aucune route API dans les messages affichés.
8. **Tests `test/ui-rapports.test.js`** (sans navigateur) : `lienWhatsApp` — `+224 622 45 18 07`
   → `https://wa.me/224622451807?text=…`, `622451807` → préfixe 224, `00224…` → `224…`, vide →
   `https://wa.me/?text=…`, message encodé (accents, espaces) ; `GET /api/config` renvoie
   `indicatif_pays` (défaut et variable d'environnement) ; vues et dialogues présents ; chaque
   sélecteur de `public/rapports.js` existe ; libellés exacts « Valider le rapport », « Je valide »,
   « Télécharger le PDF », « Ouvrir WhatsApp », « J'ai envoyé le rapport », « Vérifier un PDF » ;
   cibles 44 px.
9. `npm test` vert, aucune régression.

**Ne touche pas :** règles de montage, PDF, routes serveur (sauf `indicatif_pays` dans `/api/config`),
tests du lot 1 (sauf l'assertion de `/api/config` citée au critère 5).

**Résultat visible :** sur un téléphone, de « Préparer le rapport » à « J'ai envoyé le rapport »
sans aide, la trace « Généré · Validé · Envoyé » s'affiche, et « Vérifier un PDF » reconnaît le fichier.

---

## Histoire 14 — Recette du lot 2 : données de démonstration, guide, cahier de recette, parcours filmé

**Complexité :** standard
**Budget :** ≤ 14 fichiers (dont 5 photos JPEG), ≈ 900 lignes (hors photos) — aucun fichier de code > 300 lignes
**Dépend de :** H13, **et** du prérequis usine de `SPEC-LOT2.md` (`.factory.json` : `start` réel
sur `/health` + `video`), à poser par l'usine avant de lancer cette histoire (chemin protégé).
**Exigences :** toutes (E1 à E13), vérifiées de bout en bout.

**Résultat attendu :** Ams peut faire la recette du lot 2 seul, sur son téléphone ou un
navigateur, en suivant un cahier qui lui dit quoi ouvrir, quoi toucher et quoi constater ; une
vidéo montre le parcours complet avant qu'il commence.

**Critères d'acceptation :**

1. **Photos de démonstration fictives** : 5 JPEG ≤ 60 Ko chacun dans `scripts/demo/photos/`,
   **images synthétiques** (dessins de murs, dalle, ferraillage, façade… avec le texte « Photo de
   démonstration »), jamais une vraie photo ; fabriquées sans réseau (canvas du Chromium de
   l'image des ouvriers, ou équivalent) ; EXIF inséré avec l'aide de H9 : 2 avec date **et**
   position fictive (environs de Coyah), 1 avec date seule, 2 **sans** EXIF.
2. **Seed** : `npm run seed` ajoute au jeu existant, via l'API (comme `scripts/seed.js` le fait
   déjà, dans un module séparé `scripts/demo-lot2.js` appelé par `remplirBase`) : pour
   « Résidence Palmeraie », 3 sorties de stock récentes (dont 35 sacs de ciment sur les 7 derniers
   jours), les 5 photos avec zones (« Façade », « Étage 1 », sans zone), 3 notes Travaux,
   2 Bloquant dont 1 levé, **un rapport validé et envoyé** (période ancienne, validé par
   « Mamadou Camara », 1 envoi WhatsApp) ; le journal récent reste prêt pour un **nouveau**
   rapport. `test/seed.test.js` (ou un nouveau test) vérifie ces contenus. Les dates du seed sont
   **relatives au jour du lancement** (comme `jour(-N)` dans `scripts/seed.js`) : le seed envoie
   `prise_le` calculé, pas la date figée dans l'EXIF des fichiers, pour que la démo reste dans la
   période du prochain rapport quel que soit le jour de la recette.
3. **Guide d'utilisation** dans `README.md`, nouvelle section « Rapport de chantier (lot 2) »,
   en français simple, **écran par écran** (pas de routes API) : Carte du chantier → Journal
   (ajouter photos, notes, lever un bloquant) → Préparer le rapport → Relire et régler → Valider
   → Envoyer (3 étapes) → Vérifier un PDF ; ce que l'écran affiche à chaque étape ; et « Ce que
   le lot 2 ne fait pas » (hors périmètre de `SPEC-LOT2.md`, en mots simples : pas d'envoi
   automatique, « envoyé » = déclaré, validateur = nom saisi, pas de mode hors ligne complet…).
   Tableau des tests mis à jour.
4. **`CAHIER_DE_RECETTE.html`** à la racine (format de `SOUL-ouvrier.md` ; page autonome, lisible
   sur téléphone, sans ressource externe) : lancement pas à pas (`npm install`,
   `npm run seed -- --force`, `npm start`, adresse à ouvrir sur le téléphone du même réseau) ;
   **10 cas** avec action + résultat attendu + case à cocher, au minimum :
   1. Ajouter 2 photos depuis le téléphone → elles partent une par une, compteur « 2 / 2 envoyées ».
   2. Photo prise avec le téléphone → badge « date de la photo » ; capture d'écran → « date d'ajout ».
   3. Couper le Wi-Fi pendant un envoi → « Réessayer » ; le remettre → la photo arrive une seule fois.
   4. Ajouter une note Bloquant, puis la marquer levée → « Levé le … ».
   5. Préparer le rapport de « Résidence Palmeraie » → sections dans l'ordre, matériaux du stock
      (« Ciment … 35 sacs »), photos groupées par zone.
   6. Décocher une photo, régler l'avancement à 60 % → l'aperçu suit.
   7. Valider avec son nom → numéro RAP-…, plus aucun champ modifiable.
   8. Télécharger le PDF et l'ouvrir → lisible, photos et pied de page « validé par … ».
   9. « Ouvrir WhatsApp » → WhatsApp s'ouvre sur le client avec le message prérempli ; « J'ai
      envoyé le rapport » → trace « Envoyé le … (WhatsApp) ».
   10. « Vérifier un PDF » avec le PDF téléchargé → ✅ ; avec un autre PDF (par exemple une
       facture enregistrée en PDF depuis l'onglet Factures) → ❌. (Le cas « un seul octet
       modifié » est prouvé par le test automatisé, critère 6.)
   (+ facultatifs : « Faire un rapport corrigé » → l'ancien marqué « Remplacé par … ».)
   Section « Ce qui est volontairement absent » ; phrase de validation exacte :
   **« je valide H14 du projet chantier-btp »**.
5. **Parcours filmé** : `tests/e2e-video/outil.cjs` (`filmer`, `dansLEcran`, `pasDeDebordement`,
   socle de `GATES.md` barreau 5 bis) et `tests/e2e-video/parcours.cjs` (Playwright, viewport
   375×667, contre `$URL_APP` sur la base seedée) couvrant : ouvrir Résidence Palmeraie → Journal
   → ajouter 2 photos de démonstration (une avec EXIF, une sans : les deux badges visibles) →
   ajouter une note Bloquant → Préparer le rapport → décocher une photo → Valider (nom) →
   télécharger le PDF (vérifier `%PDF` et `X-Empreinte`) → « J'ai envoyé le rapport » →
   Vérifier un PDF (✅). Sortie conforme au contrat : `rapport.json` (`etapes[]` avec `nom`,
   `largeur`, `ok`, `message`, `capture`), au moins une `.webm`, au plus 20 captures `.png`, et
   `pasDeDebordement` vrai à chaque étape.
6. **Test de recette automatisé `test/recette-lot2.test.js`** : le même scénario par l'API contre
   un vrai serveur (port 0, base temporaire), sans navigateur — de l'ajout de photos à la
   vérification du PDF, plus les holdouts du lot 2 : double envoi même clé, date EXIF 2031
   ignorée, `PATCH` après validation → 409, PDF modifié non reconnu, `/health` 200 à la fin.
7. `npm test` vert (lot 1 + lot 2), parcours filmé vert au barreau `video`.

**Ne touche pas :** règles métier et routes des H9 à H13 (sauf correctif minime découvert par la
recette, signalé dans la description de la PR), `.factory.json`, workflows CI.

**Résultat visible :** `CAHIER_DE_RECETTE.html` ouvert sur le téléphone d'Ams, la vidéo du
parcours jointe à la revue, et une base de démonstration qui permet de dérouler les 10 cas en
moins de 20 minutes.
