# Officine OHADA — Plan 3 : clôture d'exercice et états financiers SYSCOHADA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Le propriétaire ou le comptable clôture l'exercice 2026 (stock final, amortissements, écritures de régularisation) et obtient les états financiers SYSCOHADA révisé — système normal (bilan, compte de résultat, tableau des flux de trésorerie, notes principales) et système minimal de trésorerie — contrôlés et exportables en PDF et Excel.

**Architecture:** Les états sont des fonctions pures calculées à partir des écritures (plan 1) : un référentiel de rubriques (codes officiels SYSCOHADA → préfixes de comptes et sens) transforme la balance en lignes d'états ; des contrôles croisés (actif = passif, résultat du bilan = résultat du compte de résultat, trésorerie du TFT = trésorerie du bilan) accompagnent chaque édition. La clôture est un assistant qui génère des écritures ordinaires (synchronisées comme les autres, plan 2), verrouille l'exercice et crée les à-nouveaux de l'exercice suivant. Un registre des immobilisations (nouvelle table synchronisée) calcule les dotations.

**Tech Stack:** plan 1 + plan 2 ; `jspdf` 2.x + `jspdf-autotable` 3.x pour le PDF (génération dans le navigateur) ; `xlsx` (déjà présent) pour Excel.

**Spec:** `docs/superpowers/specs/2026-11-28-officine-ohada-design.md` (§ 2 objectifs : états SYSCOHADA système normal et SMT, contrôles d'équilibre ; § 6.3 écrans 6 « États financiers » et 8 « Clôture » ; § 6.4 règles de calcul)

## Global Constraints

- Code dans `apps/officine-ohada/` ; interface en français ; montants XAF entiers ; dates ISO stockées, JJ/MM/AAAA affichées.
- Référentiel : SYSCOHADA révisé (AUDCIF 2017). Codes de rubriques officiels (AD, AI…, BZ ; CA…, DZ ; TA, RA, RB, XA…XI ; FA…FQ, ZA…ZH).
- **Les états se calculent uniquement à partir de la balance** ; aucun montant d'état n'est saisi à la main, sauf les chiffres N-1 du compte de résultat et du TFT pour le premier exercice (voir Task 6).
- Contrôles obligatoires affichés avec chaque état : total actif = total passif ; résultat net du bilan (CJ) = résultat net du compte de résultat (XI) ; trésorerie fin de période du TFT (ZH) = trésorerie actif − trésorerie passif du bilan. Un contrôle en échec bloque l'export avec le message de l'écart.
- Clôture, états, écritures manuelles et registre des immobilisations : réservés aux rôles `proprietaire` et `comptable` (et au mode local) ; le serveur refuse la table `immobilisations` au rôle `saisie`.
- Plans 1 et 2 : tous les tests existants restent verts (`npm test`, `npm run test:sql`, e2e).
- Avertissement visible sur chaque état exporté : « Document préparé avec Officine OHADA — à faire vérifier par un professionnel avant tout dépôt. »

## Review Focus

1. Compte au solde inhabituel (caisse créditrice, fournisseur débiteur, banque créditrice) → classé du bon côté (BS/DR, BH/DJ), bilan toujours équilibré. (Test : Task 1.)
2. Clôture lancée deux fois, ou saisie datée dans un exercice clôturé → refusée avec un message clair. (Test : Task 4.)
3. Immobilisation achetée en cours d'année → dotation au prorata ; immobilisation totalement amortie → plus aucune dotation, jamais au-delà de la valeur d'origine. (Test : Task 2.)
4. Stock final non renseigné → la clôture refuse de continuer ; 0 accepté seulement s'il est saisi explicitement. (Test : Task 4.)
5. Chiffres N-1 absents (premier exercice) → colonne N-1 affichée « — », pas 0, et l'export reste possible. (Test : Task 6.)

---

### Task 1: Référentiel des rubriques et classement des soldes

**Files:**
- Create: `src/etats/referentiel.ts`, `src/etats/classement.ts`
- Modify: `src/domain/plan-comptable.ts` (ajouter au minimum 211, 2181, 231, 234, 2441, 2444, 2451, 2813, 2831, 2834, 2844, 2845, 39, 409, 419, 42, 4211, 431, 441, 4441, 447, 481, 4811, 485, 52, 561, 6031, 681, 7011 parents absents — libellés SYSCOHADA)
- Test: `src/etats/classement.test.ts`

**Interfaces:**
- Produces :
  - `type Etat = 'actif' | 'passif' | 'resultat'`
  - `interface Rubrique { code: string; libelle: string; etat: Etat; regles: RegleCompte[]; sousTotal?: string[] /* codes additionnés */; signe?: 1 | -1 }`
  - `interface RegleCompte { prefixe: string; exclure?: string[]; sens: 'debiteur' | 'crediteur' | 'solde'; amortissement?: boolean }` — `sens` : quel côté du solde va dans la rubrique (`debiteur` : seulement si le compte est débiteur ; `crediteur` : seulement si créditeur ; `solde` : le solde net, quel que soit son signe). `amortissement: true` : la règle alimente la colonne « Amort./Dépréc. » de la rubrique actif.
  - `RUBRIQUES: Rubrique[]` dans l'ordre officiel d'affichage.
  - `classer(balance: LigneBalance[], periode?): Map<string /*code*/, { brut: Montant; amort: Montant; net: Montant }>` — chaque compte de la balance alimente **exactement une** rubrique selon son sens ; un compte sans rubrique est renvoyé dans `nonClasses`. Signature complète : `classer(lignes: LigneBalance[]): { rubriques: Map<string, MontantsRubrique>; nonClasses: string[] }` avec `MontantsRubrique = { brut: Montant; amort: Montant; net: Montant }`.

Contenu du référentiel (préfixes principaux ; l'implémenteur complète selon le plan SYSCOHADA révisé et liste ses choix dans le rapport) :
- **Actif** : AD (incorporelles 21, amort. 281/291) dont AE, AF, AG, AH ; AI (corporelles) dont AJ 22, AK 231/232/233/237, AL 234/235/238, AM 24 sauf 245, AN 245 (amort. 28x/29x correspondants) ; AP 251/252 ; AQ (financières) dont AR 26, AS 27 ; **AZ** total actif immobilisé ; BA 485/488 ; BB 31-38 (dépréc. 39) ; BG dont BH 409 (débiteur), BI 41 sauf 419 (débiteur, dépréc. 491), BJ 42-47 débiteurs (hors 478) ; **BK** ; BQ 50 ; BR 51 ; BS 52-58 **débiteurs** ; **BT** ; BU 478 ; **BZ** total général.
- **Passif** : CA 101-104 (solde ; 1047 prélèvements en diminution) ; CB 109 ; CD 105 ; CE 106 ; CF 111-113 ; CG 118 ; CH 12 (solde) ; CJ 13 + résultat de l'exercice non encore viré (somme des classes 6-8, voir Task 5) ; CL 14 ; CM 15 ; **CP** ; DA 16 sauf 166 + 181-183 ; DB 17 ; DC 19 ; **DD** ; **DF** ; DH 481/482/484 (créditeur) ; DI 419 (créditeur) ; DJ 40 sauf 409 (créditeur) ; DK 42-44 créditeurs ; DM 46-47 créditeurs (hors 479) ; DN 499 ; **DP** ; DQ 565 ; DR 52-56 **créditeurs** (hors 565) ; **DT** ; DV 479 ; **DZ**.
- **Résultat** : TA 701 ; RA 601 ; RB 6031 ; XA = TA − RA − RB ; TB 702-704 ; TC 705-706 ; TD 707 ; XB = TA+TB+TC+TD ; TE 73 ; TF 72 ; TG 71 ; TH 75 ; TI 781 ; RC 602 ; RD 6032 ; RE 604/605/608 ; RF 6033 ; RG 61 ; RH 62-63 ; RI 64 ; RJ 65 ; XC (valeur ajoutée) = XA + TB+TC+TD+TE+TF+TG+TH+TI − RC−RD−RE−RF−RG−RH−RI−RJ ; RK 66 ; XD = XC − RK ; TJ 791/798/799 ; RL 681/691 ; XE = XD + TJ − RL ; TK 77 ; TL 797 ; TM 787 ; RM 67 ; RN 697 ; XF = TK+TL+TM−RM−RN ; XG = XE + XF ; TN 82 ; TO 84/86/88 ; RO 81 ; RP 83/85 ; XH = TN+TO−RO−RP ; RQ 87 ; RS 89 ; **XI** = XG + XH − RQ − RS.

- [ ] **Step 1: Write the failing tests**

```ts
// chaque compte du plan par défaut est classable (débiteur et créditeur)
for (const c of planComptableParDefaut()) {
  for (const sens of ['debit', 'credit'] as const) {
    const r = classer([ligne(c.numero, sens, 1000)]);
    expect(r.nonClasses).toEqual([]);
  }
}
// Review Focus 1
expect(classer([ligne('571', 'credit', 5000)]).rubriques.get('DR')?.net).toBe(5000);
expect(classer([ligne('571', 'debit', 5000)]).rubriques.get('BS')?.net).toBe(5000);
expect(classer([ligne('401', 'debit', 7000)]).rubriques.get('BH')?.net).toBe(7000);
expect(classer([ligne('2441', 'debit', 900000), ligne('2844', 'credit', 300000)]).rubriques.get('AM'))
  .toEqual({ brut: 900000, amort: 300000, net: 600000 });
// prélèvements de l'exploitant diminuent CA
expect(classer([ligne('103', 'credit', 1000000), ligne('1047', 'debit', 200000)]).rubriques.get('CA')?.net).toBe(800000);
// marge commerciale
const cr = classer([ligne('701', 'credit', 500000), ligne('601', 'debit', 300000), ligne('6031', 'debit', 20000)]).rubriques;
expect(cr.get('XA')?.net).toBe(180000);
```

- [ ] **Step 2: Run** `npm test -- classement` → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): SYSCOHADA statement headings and balance classification`

### Task 2: Registre des immobilisations et dotations

**Files:**
- Create: `src/domain/immobilisations.ts`
- Modify: `src/domain/types.ts`, `src/data/db.ts` (Dexie `version(3)` : table `immobilisations: 'id'`), `src/data/depot.ts`, `src/sync/horloge.ts` (`NomTable` + `'immobilisations'`), `src/export/sauvegarde.ts` (feuille `immobilisations`)
- Create: `supabase/migrations/0002_immobilisations.sql` (autorise `table_nom = 'immobilisations'` ; refus `role_insuffisant` pour `saisie`) ; tests ajoutés à `supabase/tests/rls.test.sql`
- Test: `src/domain/immobilisations.test.ts`, `src/data/depot-immobilisations.test.ts`

**Interfaces:**
- Produces :
  - `interface Immobilisation { id: string; libelle: string; compte: string /* 2x */; compteAmortissement: string /* 28x */; dateAcquisition: string; valeurOrigine: Montant; dureeAnnees: number; dateSortie?: string; maj?: string }`
  - `dotationExercice(i: Immobilisation, exercice: { debut: string; fin: string }): Montant` — amortissement linéaire, prorata temporis au jour : `valeur × jours / (dureeAnnees × 365)` sur la partie de l'exercice où le bien est détenu, arrondi à l'unité ; jamais plus que `valeurOrigine − cumulAvant`.
  - `cumulAmortissements(i, jusquAu: string): Montant`
  - `Depot.immobilisations(): Promise<Immobilisation[]>`, `Depot.enregistrerImmobilisation(i, acquisition?: { modeId?: string; aCredit?: boolean })` — si `acquisition` est fourni et la date est dans l'exercice ouvert, génère une écriture OD : débit `compte`, crédit mode de paiement ou **481** (fournisseurs d'investissement) ; mis en file comme toute écriture (même `maj` que l'immobilisation).
  - Compte d'amortissement par défaut : `'28' + compte.slice(1, 3)` (2441 → 2844, 245 → 2845, 2313 → 2831), modifiable par l'utilisateur.

- [ ] **Step 1: Write the failing tests** — (Review Focus 3) bien de 1 200 000 sur 5 ans acquis le 01/07/2026 → dotation 2026 = 1 200 000 × 184 / 1825 = 120 986 ; bien acquis 2020-01-01, 1 000 000, 5 ans → dotation 2026 = 0 et cumul au 31/12/2026 = 1 000 000 ; bien acquis 2022-03-15, 600 000, 4 ans → dotation 2026 = 150 000 et la somme des dotations 2022…2026 = 600 000 ; enregistrement avec acquisition à crédit → écriture 2441 D / 481 C équilibrée et mise en file ; SQL : `saisie` refusé sur `immobilisations`, `comptable` accepté.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** `npm test` et `npm run test:sql` → PASS.
- [ ] **Step 5: Commit** — `feat(officine): fixed-asset register and depreciation`

### Task 3: Écritures manuelles d'opérations diverses

**Files:**
- Modify: `src/data/depot.ts`
- Create: `src/ui/EcritureManuelle.tsx` (onglet « Écriture manuelle » dans Comptabilité)
- Test: `src/data/depot-od.test.ts`, `src/ui/EcritureManuelle.test.tsx`

**Interfaces:**
- Produces : `Depot.ajouterEcritureManuelle(e: { date: string; libelle: string; lignes: LigneEcriture[]; journal?: 'OD' }): Promise<Ecriture>` (`operationId: null`, refus si déséquilibrée, < 2 lignes, compte inconnu, montant non entier ou négatif, ligne à la fois débit et crédit, ou période clôturée) ; `Depot.supprimerEcritureManuelle(id)` (refus si `operationId` non nul ou période clôturée). Mises en file (plan 2).
- UI : lignes compte (liste des comptes) / débit / crédit, totaux en direct, bouton désactivé tant que déséquilibré ; visible pour `proprietaire`, `comptable` et en mode local.

- [ ] **Step 1: Write the failing tests** — écriture 6222 D 50 000 / 571 C 50 000 acceptée et visible dans la balance ; déséquilibrée refusée ; compte inconnu refusé ; période clôturée refusée ; suppression d'une écriture liée à une opération refusée ; UI : bouton actif seulement quand débit = crédit.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): manual adjusting entries`

### Task 4: Clôture d'exercice

**Files:**
- Create: `src/domain/cloture.ts`
- Modify: `src/data/depot.ts`, `src/domain/types.ts` (`Parametres.exercicesClotures: string[]` — années clôturées, défaut `[]`)
- Test: `src/domain/cloture.test.ts`, `src/data/depot-cloture.test.ts`

**Interfaces:**
- Consumes : Tasks 2 et 3 ; `balance` (plan 1).
- Produces :
  - `interface PropositionCloture { exercice: { debut: string; fin: string }; stockInitial: Montant; stockFinal: Montant; ecritures: Omit<Ecriture, 'id'>[] /* variation de stock + dotations */; resultatAvant: Montant; resultatApres: Montant }`
  - `proposerCloture(ecritures: Ecriture[], comptes: Compte[], immobilisations: Immobilisation[], exercice, stockFinal: Montant): PropositionCloture` — variation de stock en deux écritures OD au `fin` : annulation du stock initial (6031 D / 31 C, montant = solde du 31 au début, issu des à-nouveaux) et constatation du stock final (31 D / 6031 C) ; dotations : une écriture 681 D / 28x C par immobilisation (montant de Task 2, ignorée si 0).
  - `Depot.cloturerExercice(stockFinal: Montant | null, options: { compteResultat: string /* défaut '104' pour une entreprise individuelle, '13' sinon */ }): Promise<{ resultat: Montant }>` — refuse si `stockFinal === null` (Review Focus 4 : message « Saisissez la valeur du stock au 31/12 (0 si aucun stock). ») ; refuse si l'exercice est déjà dans `exercicesClotures` (Review Focus 2) ; écrit les écritures proposées ; verrouille la période (`cloturerPeriode(fin)`) ; crée les à-nouveaux de l'exercice suivant (id **`an-<année suivante>`**, journal `AN`, date = début suivant) : soldes des classes 1 à 5, et le résultat de l'exercice (classes 6-8) viré au compte `compteResultat` ; met à jour `parametres.exercice` (année suivante) et `exercicesClotures`. Tout dans une transaction ; tout est mis en file de synchronisation.
  - Le bilan d'ouverture saisi au plan 1 (`ID_OUVERTURE`) reste celui du premier exercice ; les à-nouveaux suivants utilisent `an-<année>`.

- [ ] **Step 1: Write the failing tests** — sur un exercice 2026 complet (ouverture avec stock 2 000 000, ventes, achats, un bien de Task 2) et `stockFinal = 2 300 000` : variation de stock nette = +300 000 (6031 créditeur) ; dotation passée ; à-nouveaux 2027 équilibrés, le 31 à 2 300 000, le résultat sur 104 ; `parametres.exercice.debut === '2027-01-01'` ; une opération datée du 15/12/2026 est ensuite refusée (« période clôturée ») ; seconde clôture 2026 refusée ; `stockFinal = null` refusé ; `stockFinal = 0` accepté.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS (+ suite complète).
- [ ] **Step 5: Commit** — `feat(officine): fiscal-year closing with stock, depreciation and carry-forward`

### Task 5: Bilan

**Files:**
- Create: `src/etats/bilan.ts`
- Test: `src/etats/bilan.test.ts`

**Interfaces:**
- Consumes : Task 1 (`classer`, `RUBRIQUES`), `balance`.
- Produces : `interface LigneEtat { code: string; libelle: string; brut?: Montant; amort?: Montant; net: Montant; netN1: Montant | null; total?: boolean }` ; `bilan(ecritures, comptes, exercice): { actif: LigneEtat[]; passif: LigneEtat[]; controles: Controle[] }` ; `interface Controle { libelle: string; ok: boolean; ecart: Montant }`.
- Règles : balance cumulée jusqu'à `exercice.fin` (à-nouveaux compris) ; avant clôture, le résultat de l'exercice (somme des classes 6 à 8) est porté en **CJ** ; `netN1` = bilan calculé au `debut − 1 jour` (soit, pour le premier exercice, le bilan d'ouverture), `null` si aucune écriture antérieure n'existe ; contrôle « Total actif = Total passif ».

- [ ] **Step 1: Write the failing test** — sur le jeu de Task 4 avant et après clôture : `BZ.net === DZ.net` ; `CJ.net` = résultat attendu (calculé à la main dans le test) ; AM brut/amort/net cohérents ; colonne N-1 = bilan d'ouverture ; contrôle ok ; un compte créditeur de caisse va en DR et l'équilibre tient.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): SYSCOHADA balance sheet`

### Task 6: Compte de résultat et chiffres N-1

**Files:**
- Create: `src/etats/compte-resultat.ts`, `src/etats/n1.ts`
- Modify: `src/data/depot.ts` (`lireN1`, `ecrireN1` — clé meta synchronisée `n1:<année>`, ajoutée aux méta synchronisées et autorisée côté serveur pour proprietaire/comptable ; migration `0003_meta_n1.sql` si le serveur filtre les clés meta)
- Test: `src/etats/compte-resultat.test.ts`

**Interfaces:**
- Produces : `compteResultat(ecritures, comptes, exercice, n1?: Record<string, Montant>): { lignes: LigneEtat[]; controles: Controle[] }` — mouvements de l'exercice (hors à-nouveaux) ; soldes intermédiaires XA…XI calculés par Task 1 ; `netN1` : si l'exercice précédent existe dans les écritures, calculé ; sinon valeur saisie dans `n1` ; sinon `null` (Review Focus 5). Contrôle : `XI` = `CJ` du bilan (fonction `controleResultat(bilan, cr)` exportée).

- [ ] **Step 1: Write the failing test** — jeu de Task 4 : TA, RA, RB, XA, RH, RK, RL, XI attendus ; `XI === CJ` ; premier exercice sans `n1` → toutes les lignes `netN1: null` ; avec `n1 = { TA: 40_000_000 }` → `TA.netN1 === 40_000_000`, les autres `null`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): income statement with intermediate balances`

### Task 7: Tableau des flux de trésorerie

**Files:**
- Create: `src/etats/tft.ts`
- Test: `src/etats/tft.test.ts`

**Interfaces:**
- Produces : `tft(ecritures, comptes, immobilisations, exercice): { lignes: LigneEtat[]; controles: Controle[] }` avec : **ZA** trésorerie nette au 1er janvier (BT − DT d'ouverture) ; **FA** CAFG = XI + RL − TJ − TN + RO ; FB variation actif circulant HAO ; FC variation des stocks ; FD variation des créances ; FE variation du passif circulant ; **ZB** = FA − FB − FC − FD + FE ; FF/FG/FH décaissements d'acquisitions d'immobilisations incorporelles/corporelles/financières (mouvements débit 21/22-24/26-27 de l'exercice hors à-nouveaux) ; FI encaissements de cessions ; FJ autres ; **ZC** ; FK augmentations de capital par apports nouveaux (crédits 1041/101-103 de l'exercice) ; FL subventions ; FM prélèvements sur le capital (débits 1047) ; FN distributions ; **ZD** ; FO emprunts (crédits 16) ; FP autres dettes financières ; FQ remboursements (débits 16-17) ; **ZE** ; **ZF** = ZD + ZE ; **ZG** = ZB + ZC + ZF ; **ZH** = ZA + ZG. Contrôle : ZH = BT − DT du bilan de clôture.

- [ ] **Step 1: Write the failing test** — jeu de Task 4 enrichi d'un apport, d'un prélèvement, d'un emprunt et d'un achat d'immobilisation payé : ZH = trésorerie du bilan, contrôle ok ; chaque grand flux recalculé à la main dans le test.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): cash-flow statement`

### Task 8: Notes annexes principales et système minimal de trésorerie

**Files:**
- Create: `src/etats/notes.ts`, `src/etats/smt.ts`
- Test: `src/etats/notes.test.ts`, `src/etats/smt.test.ts`

**Interfaces:**
- Produces :
  - `notes(ecritures, comptes, immobilisations, exercice): Note[]` avec `interface Note { numero: string; titre: string; colonnes: string[]; lignes: (string | Montant)[][] }` — notes livrées : **3A** immobilisations (brut début, acquisitions, sorties, brut fin par compte), **3C** amortissements (début, dotations, reprises, fin), **6** stocks (début, fin, variation), **7** clients et **17** fournisseurs (soldes), **21** chiffre d'affaires (par compte 70x), **27** charges de personnel (66x). Les montants de 3A/3C se rapprochent de AI/AM du bilan (contrôle).
  - `etatRecettesDepenses(ecritures, comptes, exercice): { recettes: { libelle: string; montant: Montant }[]; depenses: { libelle: string; montant: Montant }[]; totalRecettes; totalDepenses; resultat; tresorerieDebut; tresorerieFin; controles: Controle[] }` — uniquement les mouvements des comptes de trésorerie (52-58), classés par nature de la contrepartie (ventes, apports, emprunts, achats de marchandises, autres charges par classe 6x, acquisitions d'immobilisations, remboursements, prélèvements, impôts) ; contrôle : `tresorerieDebut + totalRecettes − totalDepenses = tresorerieFin`.

- [ ] **Step 1: Write the failing tests** — notes 3A/3C cohérentes avec AM du bilan ; note 21 = TA+TB+TC+TD ; SMT : recettes = ventes encaissées (espèces + Airtel) + apport, dépenses = achats payés + loyer, contrôle de trésorerie ok ; une vente à crédit non encaissée n'apparaît pas en recette.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): key notes and minimal cash-basis statement`

### Task 9: Identité de l'officine et exports PDF / Excel

**Files:**
- Modify: `src/domain/types.ts` (`Parametres.identite: { raisonSociale: string; nif: string; rccm: string; adresse: string; ville: string; exploitant: string }` — chaînes vides par défaut, ville par défaut `Lastoursville`), `src/ui/parametres/General.tsx` (champs Identité)
- Create: `src/export/etats-pdf.ts`, `src/export/etats-excel.ts`
- Test: `src/export/etats.test.ts`

**Interfaces:**
- Consumes : Tasks 5 à 8.
- Produces : `exporterEtatsPdf(d: DonneesEtats): Promise<Blob>` et `exporterEtatsExcel(d: DonneesEtats): ArrayBuffer`, avec `interface DonneesEtats { identite; exercice; systeme: 'normal' | 'SMT'; bilan?; compteResultat?; tft?; notes?; smt?; controles: Controle[] }` — en-tête sur chaque page : raison sociale, NIF, RCCM, exercice, système ; montants formatés ; colonnes N-1 « — » si `null` ; pied de page : avertissement (Global Constraints) et numéro de page ; Excel : une feuille par état + feuille « Contrôles ». **Refus** (`ErreurSaisie` avec la liste des écarts) si un contrôle est en échec.
- `npm install jspdf@2 jspdf-autotable@3`.

- [ ] **Step 1: Write the failing tests** — Excel : feuilles `Bilan actif`, `Bilan passif`, `Compte de résultat`, `TFT`, `Notes`, `Contrôles` (système normal) ou `Recettes et dépenses`, `Contrôles` (SMT) ; valeurs relues égales aux calculs ; PDF : un `Blob` `application/pdf` non vide dont le texte (extrait via `jspdf` en mode test ou en inspectant les appels `text` d'un double) contient la raison sociale et l'avertissement ; contrôle en échec → refus.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): statement exports to PDF and Excel`

### Task 10: Écrans Clôture, Immobilisations et États financiers

**Files:**
- Create: `src/ui/Cloture.tsx`, `src/ui/Immobilisations.tsx`, `src/ui/Etats.tsx`
- Modify: `src/ui/navigation.tsx` (routes `#/cloture`, `#/immobilisations`, `#/etats` ; réservées proprietaire/comptable/local), `src/ui/Accueil.tsx` (liens), `src/ui/Comptabilite.tsx` (onglet Écriture manuelle de Task 3), `src/ui/styles.css`
- Test: `src/ui/Cloture.test.tsx`, `src/ui/Etats.test.tsx`, `src/ui/Immobilisations.test.tsx`

Comportement :
- **Immobilisations** : liste (libellé, compte, date, valeur, durée, dotation de l'exercice, valeur nette), ajout/modification, option « acquis cette année » (payé par mode / à crédit).
- **Clôture** : assistant en 4 étapes — 1) vérifications (balance équilibrée, aucune modification refusée en attente, synchronisation à jour si en ligne) ; 2) stock au 31/12 (champ obligatoire) ; 3) aperçu des écritures proposées et du résultat avant/après ; 4) compte d'affectation du résultat (104 par défaut pour une entreprise individuelle) et confirmation (`window.confirm` « La clôture est définitive pour l'exercice <année>. Continuer ? »).
- **États financiers** : choix de l'exercice et du système (proposition SMT/normal selon le CA, comme au plan 1) ; onglets Bilan / Compte de résultat / TFT / Notes (ou Recettes et dépenses en SMT) ; bloc « Contrôles » (vert / rouge avec l'écart) ; saisie des chiffres N-1 (premier exercice) ; boutons « Exporter en PDF » et « Exporter en Excel » (désactivés si un contrôle échoue) ; tableaux défilants à 360 px.

- [ ] **Step 1: Write the failing tests** — clôture : sans stock le bouton suivant est désactivé ; parcours complet → message « Exercice 2026 clôturé » et paramètres en 2027 ; états : contrôles verts sur un jeu équilibré, export Excel déclenche un téléchargement ; rôle `saisie` → « Accès réservé… » sur les trois routes.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): closing, fixed assets and financial statements screens`

### Task 11: Vérification de bout en bout

**Files:**
- Create: `apps/officine-ohada/e2e/cloture-etats.spec.ts`
- Modify: `README.md` (sections « Clôture de l'exercice » et « États financiers », limites mises à jour : DSF au plan 4)

- [ ] **Step 1: Write the test** — mobile 360 px et ordinateur : bilan d'ouverture → ventes, achats, dépense → immobilisation acquise en juillet → clôture avec stock final → états : contrôles verts, export PDF et Excel téléchargés (`comptes-annuels-2026.pdf`, `comptes-annuels-2026.xlsx`) → saisie d'une opération datée 2026 refusée ; aucun débordement horizontal sur les nouvelles routes en mobile.
- [ ] **Step 2: Run** `npm test`, `npm run test:sql`, `npm run build`, `npm run e2e -- --trace off` → tout vert.
- [ ] **Step 3: Commit** — `test(officine): end-to-end closing and statements`

---

## Hors de ce plan

- **Plan 4** — DSF Gabon (entreprise individuelle, régime simplifié) à partir de ces états, après vérification des modèles DGI 2026.
- Notes annexes complètes (37 notes) ; réévaluations, cessions détaillées d'immobilisations, provisions : à ajouter selon les besoins du comptable.
