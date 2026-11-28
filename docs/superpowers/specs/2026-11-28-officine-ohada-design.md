# Officine OHADA — application de comptabilité et d'états financiers pour pharmacie (Gabon)

Date : 2026-11-28 · Statut : approuvé le 2026-11-28

## 1. Intention

Le propriétaire d'une officine (pharmacie ou dépôt pharmaceutique) au Gabon veut
un outil unique, utilisable sur téléphone et sur ordinateur, pour :

1. **saisir au quotidien** les achats de produits, les ventes journalières, les
   dépenses et les charges ;
2. **importer des fichiers Excel** (et les relire) au lieu de tout ressaisir ;
3. **produire les états financiers SYSCOHADA révisé** et la **liasse fiscale
   (DSF) du Gabon** pour la déclaration à la DGI ;
4. **remettre au comptable** un dossier complet et propre ;
5. **suivre lui-même** la santé de l'officine.

Le propriétaire n'est pas comptable : il saisit des opérations en langage
courant (« achat chez le grossiste », « ventes du jour », « loyer »), et
l'application les traduit en écritures comptables.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs (v1)**
- Saisie rapide et guidée sur mobile et ordinateur : achats, ventes du jour,
  dépenses/charges, encaissements/décaissements, avec pièce jointe (photo de
  facture) facultative.
- Génération automatique des écritures en partie double (journaux achats,
  ventes, caisse, banque, opérations diverses) selon le plan comptable SYSCOHADA
  révisé, avec un paramétrage prêt pour une officine.
- Import Excel (.xlsx, .xls, .csv) avec modèle standard fourni et
  correspondance de colonnes mémorisée pour les autres fichiers.
- Export Excel de tout (saisies, journal, grand livre, balance, états) et
  sauvegarde complète téléchargeable.
- États SYSCOHADA : **système normal** (bilan, compte de résultat, tableau des
  flux de trésorerie, notes annexes principales) et **système minimal de
  trésorerie (SMT)** (état des recettes et dépenses, situation de trésorerie).
  L'application propose le système selon le chiffre d'affaires HT (seuil SMT
  négoce : 60 000 000 FCFA), le propriétaire confirme.
- DSF Gabon : tableaux de la liasse au format du modèle de la DGI, en PDF et
  Excel, prêts à recopier sur le portail ou à faire viser par un expert-comptable.
- Tableau de bord : ventes du jour/mois, achats, dépenses, marge brute,
  trésorerie, comparaison mois à mois.
- Fonctionne hors connexion : saisies gardées sur l'appareil, synchronisées au
  retour du réseau.
- Comptes utilisateurs : le propriétaire (tous droits) ; un **comptable**
  invité (écritures manuelles, amortissements, régularisations, clôture —
  *choix du concepteur*) ; employés ajoutables avec droit de saisie seulement.
  Le comptable peut aussi travailler hors de l'application à partir des
  exports Excel/CSV (journal au format tabulaire standard).
- Reprise d'une officine existante : saisie du **bilan d'ouverture** (immobilisations,
  emprunts, capital ou compte de l'exploitant, créances, dettes, stock) et des
  **chiffres N-1** pour les colonnes comparatives des états (*choix du
  concepteur*).

**Non-objectifs (v1)**
- Gestion de stock produit par produit (lots, péremptions, inventaire
  permanent). Le stock est traité par **inventaire de fin d'exercice** saisi en
  valeur (variation de stock 6031).
- Caisse enregistreuse / point de vente, lecture de codes-barres.
- Paie détaillée (bulletins, CNSS/CNAMGS calculées) : les salaires et charges
  sociales sont saisis en montants.
- Télédéclaration directe sur le portail de la DGI.
- Autres pays OHADA que le Gabon : l'architecture les prévoit (paramètres
  fiscaux par pays), mais seul le Gabon est livré.

**Anti-objectifs (échec même si « ça marche »)**
- Des états financiers déséquilibrés (bilan actif ≠ passif, balance débit ≠
  crédit) ou incohérents entre eux.
- Des taux fiscaux codés en dur et faux sans que l'utilisateur le voie.
- Une perte de données (saisie hors ligne perdue, pas de sauvegarde).
- Une saisie qui exige de connaître les numéros de comptes.
- Une interface inutilisable sur un téléphone d'entrée de gamme.

## 3. Contraintes

- **Référentiel** : Acte uniforme OHADA relatif au droit comptable et à
  l'information financière (AUDCIF, 26 janvier 2017) et SYSCOHADA révisé,
  applicables depuis le 1er janvier 2018.
- **Monnaie** : franc CFA BEAC (XAF), montants entiers, pas de centimes.
- **Fiscalité Gabon — à vérifier avant mise en production**, jamais codée en dur :
  - Impôt sur les sociétés : 30 % (taux général cité pour 2026).
  - Minimum de perception : 1 % d'une base, avec plancher de 1 000 000 FCFA
    selon un texte ancien du CGI — montant 2026 non confirmé.
  - TVA : taux normal 18 % ; **statut des médicaments incertain** : une analyse
    de la loi de finances 2026 (loi n° 041/2025) indique la fin de
    l'exonération des produits pharmaceutiques, une autre source les cite
    encore comme exonérés. L'application doit gérer les deux cas (produits
    exonérés / taxables, et prorata de déduction si l'officine a des ventes
    mixtes).
  - Tous ces paramètres vivent dans une table « paramètres fiscaux » par pays et
    par exercice, affichée à l'utilisateur, modifiable par lui, avec la source
    et la date de vérification.
- **Réseau** : connexion intermittente possible ; l'application doit rester
  utilisable hors ligne.
- **Appareils** : Android d'entrée de gamme et navigateur d'ordinateur ; écrans
  dès 360 px de large.
- **Langue** : français.
- **Données** : stockées en ligne, isolées par officine, accès authentifié ;
  sauvegarde exportable par l'utilisateur.

## 4. Approches envisagées

| Approche | Avantages | Inconvénients |
|---|---|---|
| **A. Application web installable (PWA) + base en ligne** — retenue | Un seul code pour mobile et ordinateur, installable sur l'écran d'accueil, synchronisation des données, mode hors ligne, pas de magasin d'applications | Nécessite un hébergement (offres gratuites ou peu chères suffisent au départ) |
| B. Classeur Excel avec formules | Rien à installer | Saisie pénible sur mobile, pas de synchronisation, formules fragiles, versions en double |
| C. Applications natives (Android, iOS, ordinateur) | Intégration système | Trois fois plus de travail, publication sur les magasins, aucun gain réel ici |

Le propriétaire a choisi **A** : c'est la seule approche qui couvre à la fois la
saisie mobile et ordinateur synchronisée, l'import Excel, le hors ligne et les
états.

## 5. Ce que le propriétaire a décidé

- Usage : déclaration fiscale + remise au comptable + suivi personnel.
- Pays : Gabon d'abord.
- Données : « faites comme nécessaire » → stockage en ligne (choix du
  concepteur, ci-dessous).
- Import Excel : pas d'exemple fourni → modèle standard + correspondance de
  colonnes.
- Approche A.
- Forme juridique : **entreprise individuelle**, officine **déjà en activité**
  à Lastoursville (Gabon).
- Ventes : principalement **en espèces**, aussi par **Airtel Money**.
- Première déclaration à produire avec l'application : **exercice 2026**
  (dépôt en 2027), le plus tôt possible.

## 6. Conception

### 6.0 Conséquences des réponses du propriétaire

- **Entreprise individuelle** : pas de capital social ; capitaux propres en
  capital personnel et compte de l'exploitant (prélèvements / apports du
  propriétaire). L'impôt est l'**IRPP dans la catégorie des bénéfices
  industriels et commerciaux (BIC)**, pas l'impôt sur les sociétés ; la DSF
  produite est celle des entreprises individuelles. Le **régime fiscal**
  actuel est le **régime simplifié** (réel simplifié) : c'est la valeur par
  défaut, et la DSF du régime simplifié est celle livrée en premier. Le régime
  reste **modifiable** dans les paramètres (réel normal, autre) et détermine
  les tableaux de DSF ; taux, barèmes et minimum de perception sont des
  paramètres modifiables à vérifier.
- **Principe général demandé par le propriétaire** : tout ce qui relève d'un
  choix ou d'une règle susceptible de changer (régime fiscal, système
  comptable, taux, catégories, comptes, modes de paiement, seuils) est
  **paramétrable** par l'utilisateur, jamais figé dans le code.
- **Système comptable** : proposé selon le chiffre d'affaires 2026 HT (SMT
  si < 60 000 000 FCFA pour une activité de négoce, sinon système normal),
  confirmé par le propriétaire et son comptable.
- **Trésorerie** : trois comptes de départ — Caisse (571), Airtel Money
  (compte de monnaie électronique, sous-compte de la classe 5), Banque (521)
  si elle existe. Les ventes du jour se saisissent avec la **répartition
  espèces / Airtel Money**.
- **Détail des ventes** (*choix du concepteur*) : répartition facultative
  médicaments / parapharmacie, pour pouvoir appliquer la TVA si l'exonération
  des médicaments a pris fin. Le **tiers payant (CNAMGS, assurances)** n'est
  pas suivi en v1 — le propriétaire ne l'a pas mentionné ; une catégorie
  « vente à crédit » permet d'enregistrer les rares créances clients.
- **Officine existante** : reprise du bilan d'ouverture au 1er janvier 2026
  (ou chiffres de l'exercice 2025) et rattrapage des opérations 2026 déjà
  passées, d'où l'importance de l'**import Excel** dès le premier lot.
- **Échéance** : la DSF 2026 se dépose en 2027 (date limite gabonaise à
  vérifier). Le découpage en lots est réordonné pour livrer au plus vite un
  chemin complet saisie → états → DSF (voir § 7).

### 6.1 Choix techniques (choix du concepteur)

- **Interface** : React + TypeScript + Vite, en PWA (manifeste, service worker).
  Composants accessibles, mise en page mobile d'abord.
- **Données en ligne** : Supabase (PostgreSQL, authentification, stockage des
  pièces jointes, règles de sécurité par ligne pour isoler chaque officine).
- **Hors ligne** : base locale IndexedDB (Dexie) + file de synchronisation ;
  chaque saisie a un identifiant généré sur l'appareil pour éviter les doublons.
- **Excel** : lecture et écriture côté navigateur avec SheetJS (xlsx).
- **PDF** : génération des états et de la DSF côté navigateur.
- **Hébergement** : site statique (Netlify ou équivalent) + Supabase.
- **Code** : dossier `apps/officine-ohada/` de ce dépôt (déplaçable vers un
  dépôt dédié plus tard).

### 6.2 Modèle de données (principal)

- `officine` : raison sociale, NIF, RCCM, adresse, forme juridique, régime
  fiscal, système comptable (normal/SMT), devise, date de début d'exercice.
- `exercice` : année, dates, statut (ouvert/clôturé).
- `compte` : plan comptable SYSCOHADA révisé (classes 1 à 9), avec comptes
  pré-créés pour l'officine.
- `tiers` : fournisseurs (grossistes : ex. répartiteurs), clients
  (assurances / tiers payant), autres.
- `operation` : saisie métier (type : achat, vente du jour, dépense, règlement,
  apport, emprunt, immobilisation, inventaire…), date, montant HT/TVA/TTC,
  mode de paiement (caisse, banque, mobile money), tiers, catégorie, pièce
  jointe, source (saisie / import), auteur.
- `ecriture` + `ligne_ecriture` : écritures en partie double générées depuis
  les opérations (journal, date, libellé, compte, débit, crédit), verrouillées
  après clôture.
- `categorie` : correspondance « libellé courant » → compte(s) et traitement TVA
  (ex. Achats médicaments → 60111 / Achats parapharmacie → 60112 / Ventes
  médicaments → 70111 / Ventes parapharmacie → 70112 / Loyer → 6222 /
  Électricité → 6052 / Salaires → 661…) ; sous-comptes de 6011 et 7011
  (marchandises « dans la Région »), modifiables.
- `parametre_fiscal` : pays, exercice, clé (taux IS, minimum, TVA…), valeur,
  source, date de vérification.
- `modele_import` : correspondance de colonnes mémorisée par fichier type.
- `utilisateur` / `role` : propriétaire, saisie.

### 6.3 Écrans

1. **Accueil / tableau de bord** : chiffres du jour et du mois, trésorerie
   (caisse, banque, mobile money), alertes (saisies non synchronisées, mois
   non clôturé, paramètres fiscaux non vérifiés).
2. **Saisir** : trois gros boutons — *Achat*, *Ventes du jour*, *Dépense /
   charge* — plus « Autre opération ». Formulaire court : date, catégorie,
   montant, mode de paiement, fournisseur, photo de la facture.
3. **Importer** : déposer un fichier Excel/CSV → aperçu → correspondance des
   colonnes → contrôle (lignes en erreur signalées) → validation. Bouton
   « Télécharger le modèle ».
4. **Opérations** : liste filtrable, modification/suppression tant que la
   période n'est pas clôturée.
5. **Comptabilité** (pour le comptable) : journaux, grand livre, balance,
   écritures manuelles d'opérations diverses.
6. **États financiers** : choix exercice + système → bilan, compte de résultat,
   TFT, notes annexes (ou SMT) → PDF / Excel ; contrôles d'équilibre affichés.
7. **DSF Gabon** : tableaux de la liasse pré-remplis, à compléter des
   informations non comptables, export PDF/Excel.
8. **Clôture** : saisie de l'inventaire de stock, amortissements,
   régularisations, verrouillage de l'exercice, report à nouveau.
9. **Paramètres** : officine, utilisateurs, catégories, paramètres fiscaux
   (avec sources), sauvegarde/restauration.

### 6.4 Règles de calcul clés

- Chaque opération génère une écriture équilibrée ; une écriture déséquilibrée
  est refusée.
- Ventes du jour : 571 Caisse (ou 521 Banque / compte mobile money) au débit,
  701x au crédit (+ 443 TVA collectée si taxable).
- Achats : 601x au débit (+ 445 TVA déductible si applicable), 401
  Fournisseurs ou trésorerie au crédit.
- Stock : variation 6031 à partir des inventaires d'ouverture et de clôture.
- États : construits uniquement à partir de la balance ; contrôles automatiques
  (actif = passif, résultat du bilan = résultat du compte de résultat,
  variation de trésorerie du TFT = variation des comptes de trésorerie).
- Impôt : résultat fiscal = résultat comptable ± réintégrations/déductions
  saisies ; impôt dû selon le régime de l'officine (entreprise individuelle :
  IRPP-BIC et minimum de perception éventuel ; société : max(IS, minimum)),
  avec taux et barèmes tirés des paramètres fiscaux.

### 6.5 Tests et vérification

- Tests unitaires du moteur comptable (génération d'écritures, balance, états)
  sur un jeu de données d'officine fictive couvrant un exercice complet.
- Test d'acceptation : un exercice 2026 complet de l'officine, ressaisi ou
  importé, produit des états équilibrés et une DSF relus par un comptable.
- Tests de l'import sur fichiers Excel variés (colonnes dans le désordre,
  dates en texte, montants avec séparateurs).
- Tests de bout en bout sur mobile (360 px) et ordinateur : saisie hors ligne
  puis synchronisation.
- Revue des états produits par un comptable avant tout dépôt réel.

## 7. Laissé au constructeur

- Liste exacte des comptes pré-créés et des catégories, à partir du plan
  SYSCOHADA révisé.
- Mise en page exacte des états et des tableaux de la DSF, à partir des modèles
  officiels (AUDCIF et DGI Gabon) — à récupérer et vérifier.
- Découpage en lots, ordonné pour l'échéance de la DSF 2026 :
  1. saisie (achats, ventes du jour espèces/Airtel Money, dépenses) + bilan
     d'ouverture + import Excel du rattrapage 2026 ;
  2. moteur comptable : écritures, journaux, grand livre, balance, exports ;
  3. clôture (inventaire de stock, amortissements) + états SYSCOHADA (système
     retenu pour l'officine en premier : SMT ou normal) ;
  4. DSF Gabon pour entreprise individuelle ;
  5. ensuite : hors ligne complet, tableau de bord avancé, rôles employés,
     second système d'états, autres pays.
  Le mode hors ligne simple (saisie gardée sur l'appareil) reste dans le lot 1.

## 8. Avertissement

L'application aide à préparer les états et la déclaration ; elle ne remplace
pas la vérification par un professionnel. Les paramètres fiscaux doivent être
confirmés avec les textes en vigueur (loi de finances de l'année, CGI, DGI)
avant tout dépôt.

## Sources consultées

- Deloitte — Gabon : principales mesures de la loi de finances pour 2026 :
  https://blog.avocats.deloitte.fr/gabon-les-principales-mesures-de-la-loi-de-finances-pour-2026/
- Kreston / Exco Afrique — Livret fiscal 2026 Gabon :
  https://www.kreston.com/wp-content/uploads/2026/02/Exco-Afrique-FEAG-Livret-Fiscal-2026-Gabon-v-diaporama-FR-V3.pdf
- PwC — Gabon, Taxes on corporate income :
  https://taxsummaries.pwc.com/gabon/corporate/taxes-on-corporate-income
- Code général des impôts du Gabon (FAOLEX) : https://faolex.fao.org/docs/pdf/gab207546.pdf
- Sika Finance — exonérations de TVA au Gabon :
  https://www.sikafinance.com/marches/gabon-les-vehicules-electriques-totalement-exoneres-de-tva-a-l-importation_62844
- Acte uniforme OHADA relatif au droit comptable (AUDCIF) :
  https://naturaljustice.org/wp-content/uploads/2022/04/Acte-uniforme-relatif-au-droit-comptable-et-a-linformation-financiere.pdf
- OHADA — support de formation SYSCOHADA :
  https://www.ohada.com/uploads/actualite/3504/Support-de-formation-des-formateurs-sur-le-SYSCOHADA.pdf
