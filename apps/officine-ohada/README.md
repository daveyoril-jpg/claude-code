# Officine OHADA

Application web installable (PWA) en français pour tenir la comptabilité d'une officine (pharmacie) selon le plan comptable OHADA. Elle est pensée pour le téléphone (dès 360 px de large) comme pour l'ordinateur.

## Ce que fait l'application

- **Ouverture** : saisie du bilan d'ouverture (caisse, stock, fournisseurs, etc.) ; l'écart éventuel est porté au compte de l'exploitant.
- **Saisir** : ventes du jour (réparties par mode de paiement), achats (payés ou à crédit), dépenses, apports et prélèvements de l'exploitant, ventes à crédit, règlements fournisseurs, encaissements clients. Chaque saisie génère une écriture comptable équilibrée.
- **Opérations** : liste filtrable, modification et suppression (sauf période clôturée).
- **Importer** : import d'un fichier Excel ou CSV avec correspondance des colonnes mémorisée, aperçu, détection des doublons ; un modèle est téléchargeable.
- **Comptabilité** : journal, grand livre et balance, avec export Excel (`comptabilite-officine.xlsx`).
- **Paramètres** : comptes, catégories, modes de paiement, régime fiscal, TVA : rien n'est figé, tout est modifiable.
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
npm run e2e -- --trace off    # parcours complet sur mobile (360×740) et ordinateur (1280×800)
```

Le test de bout en bout (Playwright, Chromium) construit l'application, la sert sur le port 4173 puis déroule : bilan d'ouverture, vente du jour, achat à crédit, import Excel, balance équilibrée, export Excel, rechargement, saisie hors ligne, et vérifie l'absence de défilement horizontal à 360 px. Les navigateurs Playwright doivent être déjà installés.

## Construire

```sh
npm run build     # vérification des types puis build de production dans dist/
npx vite preview  # aperçu local du build
```

## Limites de cette première version

- **Les données restent sur l'appareil** (IndexedDB du navigateur) : pas de compte, pas de synchronisation entre appareils, pas de sauvegarde en ligne. L'application demande au navigateur un stockage persistant ; s'il le refuse, l'accueil le signale. Vider les données du navigateur efface la comptabilité ; téléchargez régulièrement une sauvegarde (Paramètres → Sauvegarde) pour en garder une copie.
- La synchronisation et les rôles viennent dans le plan 2, la clôture et les états SYSCOHADA dans le plan 3, la DSF dans le plan 4.
- Excel : la bibliothèque `xlsx` est figée en version **0.18.5** (dernière version publiée sur npm ; les versions plus récentes ne sont distribuées que par cdn.sheetjs.com). Elle sert à lire les fichiers que l'utilisateur choisit lui-même d'importer (opérations, sauvegarde à restaurer) et à écrire les fichiers qu'il télécharge (modèle de saisie, export comptable, sauvegarde).
- Taux et statut de TVA des médicaments : valeurs par défaut à vérifier (statut « à vérifier », exonéré par défaut), modifiables dans les Paramètres.
