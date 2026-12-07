# SPEC — Lot 2 de Gestion de chantier : « le rapport de chantier avec preuve »

> Complète `docs/SPEC.md` (lot 1, H1 à H8, fusionné). Le lot 2 **s'ajoute** à l'application
> existante : aucune table, route ou écran du lot 1 n'est réécrit ; les seuls points de contact
> sont le schéma (`src/schema.js`, ajouts), le montage des routeurs (`src/app.js`, ajouts), un
> bouton sur la carte d'un chantier (`public/app.js`) et la page unique (`index.html`, ajouts).
> Cadrage : carte `t_f722cb19`, idée du dimanche retenue par Ams le 07/12/2026.

## Résultat attendu (une phrase)

Depuis son téléphone, même avec une connexion faible, le chef de chantier verse au fil de l'eau
photos et notes dans le **journal** d'un chantier ; quand il le décide, l'application **monte par
des règles fixes** (sans IA) un rapport (avancement, travaux, points bloquants, matériaux sortis
du stock, photos datées et légendées), il le relit, le **valide** — le rapport est alors figé,
numéroté et rendu en **PDF** — puis l'envoie au client (partage du fichier ou WhatsApp via
`wa.me`) ; le rapport affiche en permanence « généré le X, validé par Y le …, envoyé le Z », et
n'importe quel PDF reçu peut être **vérifié** : « c'est bien le rapport RAP-… validé le …, non
modifié » ou « ne correspond à aucun rapport validé ».

---

## Exigences observables

1. **Aucune dépendance nouvelle, aucun service extérieur.**
   `package.json` liste toujours uniquement `express` et `better-sqlite3`. Lecture EXIF,
   réduction des photos et fabrication du PDF sont écrites dans le dépôt (JavaScript pur).
   Aucun appel réseau sortant du serveur ; aucun compte, secret ni modèle d'IA.
   *Critère :* `npm ls --prod --depth=0` ne montre que ces deux paquets ; aucun `fetch(` ni
   `http.request` dans `src/` (le lien `wa.me` est construit côté client, comme du texte).

2. **Journal de chantier : photos.** Une photo s'ajoute à un chantier depuis le téléphone
   (appareil photo ou galerie, plusieurs à la fois), avec une **zone** facultative (« Façade »,
   « Étage 1 »…) et une **légende** facultative. Avant l'envoi, le téléphone lit la date et la
   position dans le fichier d'origine (EXIF), puis **réduit la photo** (1 280 px au plus sur le
   grand côté, JPEG qualité 0,7) et fabrique une **vignette** (240 px). Le serveur stocke photo et
   vignette **dans la base SQLite** (la sauvegarde reste « copier le fichier `DB_PATH` »).
   *Critère :* une photo de 4 Mo d'un téléphone arrive en base sous 400 Ko ; `GET /api/photos/:id/image`
   et `/vignette` renvoient un `image/jpeg` avec un cache long (`Cache-Control: max-age` ≥ 1 an,
   `immutable`) — une photo ne change jamais.

3. **Date et lieu jamais inventés, source toujours dite.**
   - Date : `DateTimeOriginal` de l'EXIF (à défaut `DateTimeDigitized`) si présente **et
     plausible** (après le 01/01/2000 et pas plus d'un jour après la réception) → source
     **« date de la photo »** ; sinon l'heure de réception par le serveur → source **« date
     d'ajout »**. La date EXIF est conservée telle qu'écrite par le téléphone (heure locale, sans
     conversion).
   - Lieu : latitude/longitude GPS de l'EXIF si présentes → « position relevée par la photo » ;
     sinon **aucun** lieu pour la photo (on n'utilise pas l'adresse du chantier à sa place).
   - L'heure d'ajout (serveur) est **toujours** enregistrée, même quand la date de la photo existe.
   *Critère :* une photo avec EXIF du 05/12/2026 14:32 reçue le 07/12 s'affiche « 05/12/2026 à
   14h32 · date de la photo » ; la même sans EXIF s'affiche « 07/12/2026 à 09h10 · date d'ajout » ;
   une photo EXIF datée de 1970 ou de 2031 s'affiche avec sa date d'ajout.

4. **Journal de chantier : notes.** Une note (1 000 caractères au plus) est de type **Travaux**
   (« coulage dalle étage 1 terminé ») ou **Bloquant** (« pas de ciment livré »), avec une zone
   facultative. Une note est datée par le serveur et ne se modifie pas. Un point bloquant peut
   être **« Marqué comme levé »** (date de levée enregistrée, une seule fois).
   *Critère :* une note Bloquant non levée apparaît dans tous les rapports suivants jusqu'à sa levée.

5. **Connexion faible : aucun double, aucune perte silencieuse.** Chaque photo et chaque note
   porte une clé générée par le téléphone ; un renvoi avec la même clé renvoie l'élément déjà
   enregistré (HTTP 200) au lieu d'en créer un second. Les photos partent **une par une** avec un
   compteur « 2 / 5 envoyées » ; une photo en échec reste à l'écran avec **« Réessayer »**.
   *Critère :* deux `POST` identiques (même clé) → une seule ligne en base ; couper le réseau
   pendant un envoi de 3 photos → les photos non parties restent affichées avec « Réessayer ».

6. **Rapport monté par des règles, en brouillon.** « Préparer le rapport » crée **un brouillon**
   (un seul par chantier à la fois) couvrant une **période** : du lendemain de la fin du dernier
   rapport validé (à défaut la date de début du chantier, à défaut la date du plus ancien élément)
   jusqu'à aujourd'hui ; les deux dates restent modifiables. Le gabarit est fixe :
   1. En-tête : « Rapport de chantier », chantier, lieu, client, période.
   2. **Avancement** : pourcentage 0–100 saisi par le chef (prérempli avec celui du dernier
      rapport validé) et un **« Mot du chef »** facultatif (500 caractères).
   3. **Travaux réalisés** : notes Travaux de la période, du plus ancien au plus récent.
   4. **Points bloquants** : notes Bloquant encore ouvertes à la fin de la période (quelle que
      soit leur date) + celles levées pendant la période (« levé le … »).
   5. **Matériaux utilisés** : sorties de stock du chantier dont la date tombe dans la période,
      **additionnées par article** (quantité + unité), en excluant les mouvements annulés et les
      mouvements compensatoires de H8 ; à défaut « Aucune sortie de stock enregistrée sur la période ».
   6. **Photos** : regroupées **par zone** (ordre alphabétique, « Sans zone » en dernier), du plus
      ancien au plus récent dans chaque zone ; chacune avec sa légende, sa date, la source de la
      date, et sa position si elle existe.
   Une photo ou une note de la période peut être **décochée** (« Dans le rapport ») ; une photo
   « retirée » du journal n'y est jamais. Un rapport vide (aucun élément, aucun matériau, aucun
   bloquant) est refusé : « Rien à mettre dans ce rapport sur cette période ».
   *Critère :* sur le jeu de démonstration, le brouillon de « Résidence Palmeraie » liste
   exactement les matériaux sortis sur la période (ex. « Ciment CIM II 42,5 — 35 sacs »), les
   zones dans l'ordre attendu et le bloquant ouvert.

7. **Validation : le rapport est figé.** « Valider le rapport » demande le **nom de la personne
   qui valide** (prérempli avec le dernier nom utilisé sur ce téléphone) et une confirmation
   (« Après validation, ce rapport ne pourra plus être modifié »). À la validation, dans une seule
   transaction : numéro **RAP-AAAA-NNNN** attribué (séquence par année, sans trou : les brouillons
   n'ont pas de numéro), contenu figé (copie complète, légendes comprises), **PDF fabriqué et
   stocké en base**, **empreinte SHA-256** du PDF enregistrée, `valide_le` et `valide_par`.
   Ensuite, toute modification est refusée (HTTP 409 « Rapport validé : il ne se modifie plus.
   Faites un rapport corrigé. »), y compris au niveau de la base (déclencheur SQLite). Modifier une
   légende ou retirer une photo après coup ne change **jamais** un rapport validé.
   *Critère :* `PATCH` sur un rapport validé → 409 ; un `UPDATE` SQL direct → erreur ; le PDF
   téléchargé deux fois a la même empreinte, égale à celle affichée.

8. **Rapport corrigé.** Sur un rapport validé, « Faire un rapport corrigé » crée un nouveau
   brouillon de même période qui le **remplace** ; l'ancien reste consultable, téléchargeable et
   vérifiable, marqué « Remplacé par RAP-… » une fois le nouveau validé.

9. **PDF propre et lisible sur téléphone.** Format A4, le gabarit de l'exigence 6, photos deux
   par ligne avec légende et date dessous, pied de page sur chaque page : « RAP-2026-0004 — validé
   par Mamadou Camara le 07/12/2026 à 18h05 — page 2/3 ». Polices standard du PDF (Helvetica) :
   les caractères français s'affichent correctement ; un caractère hors alphabet latin (émoji…)
   est remplacé par « ? » **dans le PDF seulement**. Au plus **40 photos** par rapport (au-delà,
   validation refusée avec le message « 40 photos au plus par rapport : décochez-en »).
   *Critère :* le PDF du jeu de démo s'ouvre dans le lecteur du téléphone et dans un navigateur ;
   le texte extrait y contient « Matériaux utilisés », « Ciment » et le nom du validateur.

10. **Envoi au client, sans API WhatsApp.** Sur un rapport validé, l'écran guide en 3 étapes :
    ① **« Télécharger le PDF »** (ou **« Partager le PDF »** quand le téléphone sait partager un
    fichier, ce qui suppose une adresse en `https`) ; ② **« Ouvrir WhatsApp »** : lien
    `https://wa.me/<numéro>?text=<message>` vers le téléphone du client (chiffres seuls, `00`
    retiré, indicatif `INDICATIF_PAYS` — défaut `224` — ajouté à un numéro local de 9 chiffres ;
    sans numéro : `https://wa.me/?text=…`), message prérempli « Bonjour, voici le rapport de
    chantier RAP-… (chantier, période), validé par … le …. Le PDF est joint. » ;
    ③ **« J'ai envoyé le rapport »** : choix du canal (WhatsApp, Partage, Autre) et destinataire
    facultatif → l'envoi est **noté à l'heure du serveur**. Plusieurs envois sont possibles ;
    tous sont listés.
    *Critère :* aucun envoi n'est noté tant que l'utilisateur n'a pas touché « J'ai envoyé » ;
    un brouillon ne peut ni être téléchargé en PDF ni marqué envoyé (409).

11. **Trace lisible.** La liste des rapports et l'écran d'un rapport montrent l'état
    (**Brouillon**, **Validé**, **Envoyé**) et la phrase de trace : « Généré le 07/12/2026 à 17h40
    · Validé par Mamadou Camara le 07/12/2026 à 18h05 · Envoyé le 07/12/2026 à 18h12 (WhatsApp) ».
    « Généré le » = création du brouillon ; « Validé » et « Envoyé » n'apparaissent qu'une fois
    faits. Les heures sont celles du serveur.

12. **Vérifier un PDF.** L'écran « Vérifier un PDF » reçoit un fichier ; le serveur calcule son
    SHA-256 et répond soit « ✅ Ce PDF est le rapport RAP-… du chantier …, validé par … le …, non
    modifié » (avec ses envois), soit « ❌ Ce PDF ne correspond à aucun rapport validé : il a pu
    être modifié, ou il ne vient pas de cette application ».
    *Critère :* le PDF téléchargé est reconnu ; le même PDF dont un seul octet a changé ne l'est pas.

13. **Mobile-first, comme le lot 1.** Écrans nouveaux à 375×667 px sans défilement horizontal,
    cibles tactiles ≥ 44 px, textes en français simple, aucune route API dans les messages à
    l'écran. Les erreurs serveur restent en JSON propre (400/404/409/413), le processus ne s'arrête
    jamais, `GET /health` reste à 200.

---

## Vocabulaire d'écran ajouté

| Où | Libellé exact | Ce que ça fait |
|---|---|---|
| Carte d'un chantier (onglet Chantiers) | **Journal et rapports** | ouvre l'écran Journal du chantier |
| Écran Journal | **📷 Ajouter des photos** | appareil photo ou galerie, plusieurs photos |
| Écran Journal | **✎ Ajouter une note** | note Travaux ou Bloquant |
| Formulaires | **Zone** (suggestions des zones déjà utilisées), **Légende**, **Type : Travaux / Bloquant** | — |
| Envoi des photos | **« 2 / 5 envoyées »**, **Réessayer** | suivi photo par photo |
| Fil du journal | badges **date de la photo** / **date d'ajout**, **Bloquant**, **Levé le …** | source de la date, état d'un bloquant |
| Élément du fil | **Modifier** (légende, zone), **Retirer** (photo), **Marquer comme levé** (bloquant) | — |
| Écran Journal, bloc Rapports | **Préparer le rapport**, liste des rapports, **Vérifier un PDF** | — |
| Écran Rapport (brouillon) | **Période du / au**, **Avancement (%)**, **Mot du chef**, case **Dans le rapport**, **Valider le rapport** | relecture puis validation |
| Dialogue de validation | **Votre nom**, « Après validation, ce rapport ne pourra plus être modifié. », **Je valide** | — |
| Écran Rapport (validé) | **① Télécharger le PDF** / **Partager le PDF**, **② Ouvrir WhatsApp**, **③ J'ai envoyé le rapport**, **Faire un rapport corrigé** | envoi guidé |
| États | **Brouillon**, **Validé**, **Envoyé**, **Remplacé par RAP-…** | — |
| Trace | « Généré le … · Validé par … le … · Envoyé le … (canal) » | — |
| Écran Vérifier un PDF | **Choisir le PDF**, réponses ✅ / ❌ | contrôle d'authenticité |

---

## Hors périmètre (volontairement absent de la V1)

- **Mode hors ligne complet** (file d'attente sur le téléphone, service worker) : la V1 compense
  la connexion faible par des photos réduites, un envoi une par une, « Réessayer » et la clé
  anti-double ; sans aucune connexion au serveur, on ne peut rien ajouter.
- **Envoi automatique** (API WhatsApp Business, SMS, e-mail) : l'envoi est fait par
  l'utilisateur ; « envoyé le » est **déclaratif** (noté quand il le confirme).
- **Identité prouvée du validateur** : pas de comptes (décision du lot 1) ; « validé par » est le
  nom saisi. La preuve porte sur le **contenu et la date** (empreinte + heure serveur), pas sur la
  personne.
- **Horodatage certifié ou signature électronique** (tiers de confiance, eIDAS) : l'empreinte
  prouve qu'un PDF n'a pas été modifié **par rapport à ce que l'application a validé** ; elle ne
  prouve rien face à quelqu'un qui contrôle le serveur.
- **IA** (rédaction, légendes, tri automatique) ; **carte** ou fond de plan pour les positions GPS
  (coordonnées affichées en clair) ; **vidéos** et documents autres que des photos.
- **Suppression** d'une photo ou d'une note (on retire une photo du journal, on lève un bloquant ;
  rien n'est effacé, cohérent avec H8) ; **modification** d'une note.
- **Mise en page personnalisable** (logo, couleurs, en-tête d'entreprise) et rapports multi-chantiers.
- **Fuseau horaire** : les heures affichées sont celles du serveur (Conakry = UTC).

---

## Prérequis usine (chemin protégé, hors ouvriers)

`.factory.json` est un chemin protégé : les ouvriers ne peuvent pas le modifier. Aujourd'hui
`start` sert les fichiers en statique (`npx serve`) : ni l'API, ni le parcours filmé ne peuvent
tourner au barreau `start`/`video`. **Avant l'histoire 14** (idéalement avant la 10), l'usine le
passe à (le seed refuse d'écraser une base existante, d'où `--force`) :

```json
"start_requis": true,
"start": {
  "commande": "DB_PATH=/tmp/chantier-gate/chantier.sqlite npm run seed -- --force && DB_PATH=/tmp/chantier-gate/chantier.sqlite PORT=8080 npm start",
  "sante": "http://localhost:8080/health",
  "delai_s": 90
},
"video": { "commande": "node tests/e2e-video/parcours.cjs", "delai_s": 900 }
```

---

## Décisions prises — lot 2

| # | Décision | Pourquoi (une ligne) |
|---|---|---|
| D1 | Tout dans l'écran du chantier (« Journal et rapports »), **pas de 5e onglet** | Le chef pense « mon chantier », pas « mes rapports » ; un onglet de plus encombre la barre sur 375 px. |
| D2 | **Aucune dépendance nouvelle** : lecteur EXIF, réduction (canvas du navigateur) et PDF écrits dans le dépôt | Les ouvriers n'ont pas de réseau pour `npm install`, et ces trois besoins tiennent chacun en moins de 350 lignes. |
| D3 | **EXIF lu sur le téléphone, avant réduction** ; le serveur reçoit les métadonnées avec la photo réduite | Réduire avant l'envoi divise le poids par ~10 sur une connexion faible, et la réduction efface l'EXIF. |
| D4 | Lecteur EXIF = module pur `public/exif.js`, importable par le navigateur **et** par `node --test` | Une seule implémentation, testée sans navigateur. |
| D5 | Date EXIF implausible (avant 2000, ou > 1 jour après réception) → date d'ajout | Une horloge de téléphone déréglée ne doit pas produire une date fausse dans une pièce de preuve. |
| D6 | Pas de lieu « par défaut » pour une photo sans GPS | « Jamais de date inventée » vaut aussi pour le lieu ; l'adresse du chantier figure déjà dans l'en-tête. |
| D7 | Photos et vignettes **en BLOB dans SQLite** (pas de dossier de fichiers) | La sauvegarde reste « copier un fichier » (lot 1) et aucun chemin disque ne dépend d'une requête. |
| D8 | Envoi des photos en JSON base64 (photo + vignette, 3 Mo max par requête), clé anti-double | Express sait le lire sans dépendance ; le surcoût de 33 % pèse peu après réduction ; la clé rend les renvois sûrs. |
| D9 | Deux types de notes seulement : **Travaux** et **Bloquant** | Ce sont les deux sections du rapport ; plus de catégories = plus d'hésitation au doigt. |
| D10 | Un bloquant reste dans chaque rapport **jusqu'à sa levée** | Le client voit ce qui traîne ; c'est l'argument de preuve (« signalé le 02/12, toujours ouvert »). |
| D11 | Rapport par **période**, proposée automatiquement (depuis le dernier rapport validé jusqu'à aujourd'hui) | Le chef n'a rien à décider dans le cas courant ; il peut tout de même changer les dates. |
| D12 | Tri des photos **par zone puis par date** | Le client lit « Façade », « Étage 1 »… comme il visite le chantier ; la chronologie reste visible dans chaque zone. |
| D13 | Brouillon = vue **recalculée** à chaque ouverture ; figé seulement à la validation | Une photo ajoutée pendant la relecture apparaît sans manipulation. |
| D14 | Un seul brouillon par chantier, **numéro attribué à la validation** | Pas de numérotation trouée par des brouillons abandonnés ; pas de choix « quel brouillon ? ». |
| D15 | Avancement = **pourcentage saisi par le chef** (prérempli), pas calculé | Aucun planning n'existe dans l'application pour le calculer ; inventer un calcul serait faux. |
| D16 | « Validé par » = **nom saisi**, mémorisé sur le téléphone | L'application n'a pas de comptes (lot 1) ; on n'en ajoute pas pour une signature. |
| D17 | À la validation : contenu figé + **PDF stocké** + **empreinte SHA-256** + déclencheur SQLite anti-modification | La preuve, c'est « ce PDF-là, inchangé, validé à cette heure-là » ; le déclencheur protège aussi contre une erreur de code. |
| D18 | PDF fabriqué **côté serveur** en JavaScript pur (Helvetica, JPEG intégré tel quel), pas par l'impression du navigateur | Le serveur doit détenir le fichier exact pour calculer l'empreinte et le revérifier ; l'impression navigateur ne lui donne rien. |
| D19 | **40 photos au plus** par rapport | Garde le PDF sous ~8 Mo, téléchargeable et partageable sur une connexion faible. |
| D20 | Écran « **Vérifier un PDF** » par empreinte | Répond directement à « le client conteste » : on prouve en 10 secondes que le document reçu est celui validé. |
| D21 | Envoi guidé en **3 étapes numérotées** ; « Partager le PDF » seulement si le téléphone le permet | Le partage de fichier du navigateur exige `https` ; en réseau local, télécharger puis joindre dans WhatsApp marche partout. |
| D22 | `wa.me` avec le téléphone du client et `INDICATIF_PAYS` (défaut 224) | Les numéros saisis au lot 1 sont souvent locaux (« 622 … ») ; `wa.me` exige l'indicatif. |
| D23 | Envois **multiples**, chacun daté par le serveur, tous listés | Un rapport renvoyé (client qui « ne l'a pas reçu ») laisse aussi une trace. |
| D24 | Rapport corrigé = **nouveau rapport** qui remplace l'ancien, l'ancien reste vérifiable | Exigence du cadrage (« un rapport validé ne se modifie plus ») et cohérent avec la piste d'audit de H8. |
| D25 | Photo « retirée » plutôt que supprimée | Même règle que H8 : on n'efface rien ; une photo déjà dans un rapport validé y reste. |
| D26 | Matériaux = sorties de stock **additionnées par article**, annulations H8 exclues | Le client veut « 35 sacs de ciment », pas le détail des mouvements ; une saisie annulée n'a pas été consommée. |
| D27 | 6 histoires (H9 → H14), chaîne linéaire, API avant écran | Chaque histoire reste testable seule par `node --test` et sous 70 % des plafonds de diff. |
| D28 | Nouveau code d'écran dans de **nouveaux fichiers** (`public/journal.js`, `public/rapports.js`), `public/app.js` ne reçoit qu'un branchement | `public/app.js` fait déjà 588 lignes ; l'alourdir mettrait chaque histoire en conflit avec le lot 1. |
