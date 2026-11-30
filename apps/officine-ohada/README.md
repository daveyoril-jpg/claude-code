# Officine OHADA

Application web installable (PWA) en français pour tenir la comptabilité d'une officine (pharmacie) selon le plan comptable OHADA. Elle est pensée pour le téléphone (dès 360 px de large) comme pour l'ordinateur.

## Ce que fait l'application

- **Ouverture** : saisie du bilan d'ouverture (caisse, stock, fournisseurs, etc.) ; l'écart éventuel est porté au compte de l'exploitant.
- **Saisir** : ventes du jour (réparties par mode de paiement), achats (payés ou à crédit), dépenses, apports et prélèvements de l'exploitant, ventes à crédit, règlements fournisseurs, encaissements clients. Chaque saisie génère une écriture comptable équilibrée.
- **Opérations** : liste filtrable, modification et suppression (sauf période clôturée).
- **Importer** : import d'un fichier Excel ou CSV avec correspondance des colonnes mémorisée, aperçu, détection des doublons ; un modèle est téléchargeable.
- **Comptabilité** : journal, grand livre et balance, avec export Excel (`comptabilite-officine.xlsx`).
- **Paramètres** : comptes, catégories, modes de paiement, régime fiscal, TVA : rien n'est figé, tout est modifiable.
- **Immobilisations**, **Clôture** et **États financiers** : registre des biens et amortissements, clôture de l'exercice, bilan, compte de résultat, TFT et notes annexes (voir ci-dessous). Ces écrans sont réservés au propriétaire et au comptable, et s'ouvrent depuis l'accueil.
- Fonctionne **hors ligne** une fois chargée (service worker).

Les montants sont en FCFA (XAF), en nombres entiers.

## Lancer

```sh
npm install
npm run dev
```

L'application est servie sur http://localhost:5173.

## Tester

```sh
npm test                      # tests unitaires et d'interface (Vitest)
npm run test:sql              # règles de sécurité de la base
npm run e2e -- --trace off    # parcours complet sur mobile (360×740) et ordinateur (1280×800)
```

Le test de bout en bout (Playwright, Chromium) construit l'application, la sert sur le port 4173 puis déroule : bilan d'ouverture, vente du jour, achat à crédit, import Excel, balance équilibrée, export Excel, rechargement, saisie hors ligne, et vérifie l'absence de défilement horizontal à 360 px. Un second parcours (`e2e/cloture-etats.spec.ts`) déroule l'exercice complet : bilan d'ouverture, ventes, achat, dépense, immobilisation acquise en juillet, clôture avec stock final, états aux contrôles verts, exports PDF et Excel, puis refus d'une opération datée dans l'exercice clôturé. Les navigateurs Playwright doivent être déjà installés.

## Construire

```sh
npm run build     # vérification des types puis build de production dans dist/
npx vite preview  # aperçu local du build
```

## Clôture de l'exercice

Écran **Clôture** (réservé au propriétaire et au comptable). L'assistant compte quatre étapes :

1. **Vérifications** : les écritures sont équilibrées, il n'y a pas de modification en attente ou refusée, etc. Tant qu'une vérification échoue, on ne peut pas continuer.
2. **Stock final** : saisissez la valeur du stock compté à la fin de l'exercice (0 s'il n'y en a pas).
3. **Aperçu** : écritures d'inventaire proposées (variation de stock, dotations aux amortissements), résultat avant et après inventaire.
4. **Affectation du résultat** : compte proposé (104 pour une entreprise individuelle ; 131 bénéfice ou 139 perte pour une société), modifiable. Un message demande de confirmer.

**La clôture est définitive** : l'exercice passe en lecture seule, il ne peut pas être rouvert, et toute opération datée dans la période clôturée est refusée (« période clôturée »). Le nouvel exercice reprend les soldes par une écriture à nouveau. Avant de clôturer, enregistrez vos biens dans **Immobilisations** (date d'acquisition, valeur, durée) : les dotations en sont calculées.

## États financiers

Écran **États financiers** (réservé au propriétaire et au comptable). Choisissez l'exercice (en cours ou clôturé) et le système : **système normal** (bilan, compte de résultat, TFT, notes annexes) ou **système minimal de trésorerie (SMT)** (recettes et dépenses). L'application propose le système selon le chiffre d'affaires et le seuil du SMT réglé dans les Paramètres.

- Les états se calculent **uniquement à partir de la balance** de l'exercice ; aucun montant n'est saisi à la main.
- **Contrôles** affichés avec les états : total actif = total passif ; résultat net du bilan = résultat net du compte de résultat ; trésorerie de fin du TFT = trésorerie actif moins trésorerie passif.
- **Exports** : boutons « Exporter en PDF » et « Exporter en Excel » (`comptes-annuels-<année>.pdf` et `.xlsx`). **L'export est refusé tant qu'un contrôle échoue** ; le message indique l'écart à corriger. Chaque export porte la mention : « Document préparé avec Officine OHADA — à faire vérifier par un professionnel avant tout dépôt. »
- **Premier exercice (chiffres N-1)** : sans exercice précédent dans l'application, le compte de résultat et le TFT du système normal demandent les chiffres N-1, à saisir une fois dans l'écran (« Enregistrer les chiffres N-1 »). Le bilan d'ouverture fournit le bilan N-1.

## Limites actuelles

- **Sans configuration en ligne, les données restent sur l'appareil** (IndexedDB du navigateur). Lorsque la synchronisation est configurée (voir « Mise en ligne » ci-dessous) et qu'un compte est créé, les données se synchronisent entre appareils et sont conservées sur le serveur ; sinon l'application se comporte comme avant. L'application demande au navigateur un stockage persistant ; s'il le refuse, l'accueil le signale. Vider les données du navigateur efface la copie locale : téléchargez régulièrement une sauvegarde (voir « Sauvegardes »).
- La **DSF Gabon** (entreprise individuelle, régime simplifié) viendra au plan 4, après vérification des modèles DGI 2026. Les **notes annexes** sont partielles (les 37 notes ne sont pas toutes produites). Réévaluations, cessions détaillées d'immobilisations et provisions restent à ajouter selon les besoins du comptable. Les états sont des documents préparés par l'application : **à faire vérifier par un professionnel (expert-comptable) avant tout dépôt.**
- Excel : la bibliothèque `xlsx` est figée en version **0.18.5** (dernière version publiée sur npm ; les versions plus récentes ne sont distribuées que par cdn.sheetjs.com). Elle sert à lire les fichiers que l'utilisateur choisit lui-même d'importer (opérations, sauvegarde à restaurer) et à écrire les fichiers qu'il télécharge (modèle de saisie, export comptable, sauvegarde).
- Taux et statut de TVA des médicaments : valeurs par défaut à vérifier (statut « à vérifier », exonéré par défaut), modifiables dans les Paramètres.

## Mise en ligne

Ce guide s'adresse au propriétaire de l'officine, sans connaissance technique. Comptez environ 30 minutes. Les écrans de Supabase et de Netlify évoluent : les libellés exacts peuvent légèrement varier, mais les noms ci-dessous restent reconnaissables. Tout est gratuit pour un usage comme le vôtre.

Vous aurez besoin d'une adresse e-mail et du dépôt de l'application (un développeur peut vous le lier à votre compte GitHub).

### Partie 1 : créer la base en ligne (Supabase)

1. Allez sur supabase.com et créez un compte gratuit (« Start your project » / « Sign up »).
2. Cliquez sur **« Nouveau projet »** (« New project »). Si on vous demande une organisation, gardez celle proposée.
3. Donnez un nom au projet, par exemple « officine ».
4. **Mot de passe de la base de données** : choisissez-en un long, ou utilisez le bouton de génération. **Notez-le dans un endroit sûr** (carnet fermé, gestionnaire de mots de passe). Vous n'en aurez presque jamais besoin, mais il est difficile à retrouver.
5. **Région** : choisissez la plus proche du Gabon si on vous la propose, c'est-à-dire en Europe (par exemple Paris ou Francfort). L'application sera plus rapide.
6. Cliquez sur « Create new project » et attendez que le projet soit prêt (1 à 2 minutes).
7. Dans le menu de gauche, ouvrez **« SQL Editor »**, puis créez une nouvelle requête (« New query »).
8. Ouvrez le fichier `supabase/migrations/0001_officine.sql` de ce dépôt, copiez **tout** son contenu, collez-le dans l'éditeur, puis cliquez sur **« Run »**. Le message de réussite (« Success ») doit apparaître. Cette étape crée les tables et les règles de sécurité : à ne faire qu'une fois.
   Faites ensuite de même, dans une nouvelle requête, avec `supabase/migrations/0002_immobilisations.sql` (registre des immobilisations). **Base déjà créée avec une version précédente :** exécutez seulement `0002_immobilisations.sql`, une fois ; sans elle, les immobilisations envoyées sont refusées par le serveur.
9. Ouvrez **« Authentication → Providers → Email »** et vérifiez que la connexion par e-mail est **activée** (« Enable Email provider »). Gardez la confirmation de l'adresse e-mail activée : c'est plus sûr.
10. Ouvrez **« Project Settings → API »** et copiez deux valeurs dans un bloc-notes :
    - **Project URL** (de la forme `https://xxxx.supabase.co`) ;
    - la clé **anon / public**.

> **Attention : ne copiez et ne partagez jamais la clé `service_role`.** Elle contourne toutes les protections et donne accès à toutes les données. Seule la clé « anon » (publique) est faite pour être utilisée par l'application. Si la clé `service_role` a été vue par quelqu'un d'autre, changez-la dans Supabase.

### Partie 2 : publier l'application (Netlify)

1. Allez sur netlify.com et créez un compte gratuit (vous pouvez vous connecter avec GitHub).
2. Cliquez sur **« Add new site → Import an existing project »**, choisissez GitHub, puis le dépôt de l'application.
3. Dans les réglages de construction, renseignez **« Base directory » = `apps/officine-ohada`**. Les autres valeurs (commande `npm run build`, dossier `dist`) sont lues automatiquement dans le fichier `netlify.toml`.
4. Ouvrez **« Environment variables »** (variables d'environnement) et ajoutez les deux variables suivantes avec les valeurs notées à l'étape précédente :
    - `VITE_SUPABASE_URL` = le « Project URL » ;
    - `VITE_SUPABASE_ANON_KEY` = la clé « anon / public ».
5. Cliquez sur **« Deploy »**. Au bout de quelques minutes, Netlify affiche l'adresse de votre site (de la forme `https://nom-choisi.netlify.app`). Vous pouvez la personnaliser dans les réglages du site.
6. Si vous modifiez ensuite une variable, relancez un déploiement (« Trigger deploy ») : les valeurs sont prises au moment de la construction.

### Partie 3 : installer l'application sur le téléphone

1. Sur le téléphone Android, ouvrez l'adresse du site dans **Chrome**.
2. Ouvrez le menu de Chrome (trois points en haut à droite) puis **« Ajouter à l'écran d'accueil »** (ou « Installer l'application »).
3. Confirmez. L'icône « Officine OHADA » apparaît sur l'écran d'accueil ; l'application s'ouvre ensuite comme n'importe quelle autre et fonctionne aussi sans connexion.

### Premier lancement

Dans l'application, ouvrez **« Compte »** (depuis l'accueil ou les Paramètres) et créez votre compte avec votre e-mail. Supabase vous envoie alors un e-mail de confirmation : **cliquez sur le lien de cet e-mail avant de vous connecter pour la première fois** (sans cela, la connexion est refusée). Connectez-vous ensuite, puis créez votre officine : vous en êtes le propriétaire. Il en va de même pour chaque personne invitée.

## Synchronisation et rôles

- **Sans les deux variables** `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY`, l'application fonctionne uniquement sur l'appareil, comme avant. Pour tester en local, copiez `.env.example` en `.env.local` (jamais commité) et remplissez-le avec la clé **anon** uniquement.
- **Hors ligne** : vous saisissez normalement ; les modifications partent vers le serveur dès que la connexion revient. Si deux appareils modifient la même chose, la version la plus récente l'emporte. Une période clôturée reste en lecture seule, y compris sur le serveur.
- **Rôles** :
    - **propriétaire** : tout, y compris gérer les membres ;
    - **comptable** : tout sauf gérer les membres ;
    - **saisie** : enregistre des opérations (et leurs écritures) ; consulte le reste sans le modifier.
- **Inviter quelqu'un** : le propriétaire crée une invitation depuis « Compte » ; un code de 8 caractères est généré, valable 7 jours, à transmettre à la personne. Elle crée son compte, saisit le code et obtient le rôle prévu.
- **Rejoindre une officine** exige un appareil vide (sans données locales) : sinon ces données se mélangeraient à celles de l'officine. Utilisez un autre navigateur ou un autre téléphone, ou videz d'abord l'appareil après une sauvegarde.
- **Modification refusée** : si le serveur refuse une modification (par exemple une vente saisie hors ligne dans une période clôturée entre-temps), l'appareil reprend la version de l'officine et l'en-tête affiche « 1 modification refusée » ; le détail est dans « Compte ». Les autres modifications partent normalement.
- **Restaurer une sauvegarde** n'est possible que sur un appareil détaché de l'officine.
- **« Détacher cet appareil »** (dans « Compte ») coupe le lien entre l'appareil et l'officine ; faites-le avant de prêter ou de rendre un téléphone.
- Isolation : un utilisateur ne voit jamais les données d'une officine dont il n'est pas membre (règles de sécurité testées avec `npm run test:sql`).

## Sauvegardes

Même avec la synchronisation en ligne, **téléchargez régulièrement une sauvegarde** (Paramètres → Sauvegarde), par exemple à chaque fin de mois, et gardez le fichier ailleurs que sur le téléphone (e-mail, clé USB, ordinateur). Une copie à vous reste la meilleure protection contre une erreur de manipulation.
