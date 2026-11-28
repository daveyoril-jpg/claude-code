# Officine OHADA — Plan 1 : socle (saisie, import Excel, moteur comptable) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une application web installable où le propriétaire saisit ses achats, ventes du jour (espèces / Airtel Money) et dépenses, importe ses fichiers Excel, saisit son bilan d'ouverture, et obtient journaux, grand livre et balance SYSCOHADA exportables en Excel — données gardées sur l'appareil.

**Architecture:** Un noyau métier en TypeScript pur (`src/domain/`) sans dépendance à l'interface : opérations → écritures en partie double → balance. Une couche de persistance locale (IndexedDB via Dexie) et des modules d'import/export Excel (SheetJS) autour. Une interface React mobile d'abord, en PWA. La synchronisation en ligne (Supabase), les états financiers, la clôture et la DSF sont dans les plans 2 à 4.

**Tech Stack:** Node 22, Vite 6, React 18, TypeScript 5 (strict), Vitest, @testing-library/react, fake-indexeddb, Dexie 4, xlsx (SheetJS) 0.20.x depuis le CDN officiel SheetJS, vite-plugin-pwa, Playwright (préinstallé) pour les tests de bout en bout.

**Spec:** `docs/superpowers/specs/2026-11-28-officine-ohada-design.md`

## Global Constraints

- Code dans `apps/officine-ohada/` ; commandes lancées depuis ce dossier.
- Interface et libellés en **français** ; montants en **XAF, entiers** (aucun centime, jamais de `number` flottant pour additionner : entiers seulement).
- Affichage des montants : séparateur de milliers espace insécable, suffixe ` FCFA` (ex. `1 250 000 FCFA`).
- Dates stockées en ISO `YYYY-MM-DD` ; affichées `JJ/MM/AAAA`.
- **Rien de figé** : comptes, catégories, modes de paiement, régime fiscal, système comptable, taux et seuils sont des données modifiables par l'utilisateur (valeurs par défaut fournies).
- Valeurs par défaut : pays `GA`, forme `entreprise_individuelle`, régime `reel_simplifie`, système proposé `SMT` si CA HT < 60 000 000 FCFA sinon `normal`, TVA taux normal 18 % (médicaments : statut `a_verifier`, défaut exonéré, modifiable).
- Une écriture n'est enregistrée que si total débit = total crédit.
- Une période clôturée est en lecture seule.
- Mise en page utilisable dès 360 px de large.

## Review Focus

1. Fichier Excel avec dates en numéro de série Excel ou en texte `JJ/MM/AAAA`, et montants `1 250 000`, `1.250.000`, `1250000 FCFA` → tous lus correctement ; une ligne illisible est signalée avec son numéro, pas ignorée en silence. (Test : Task 7.)
2. Vente du jour où espèces + Airtel Money ≠ total saisi → refusée avec un message clair. (Test : Task 3.)
3. Le même fichier importé deux fois → les lignes déjà importées sont détectées et non dupliquées. (Test : Task 7.)
4. Modification ou suppression d'une opération d'une période clôturée → refusée. (Test : Task 6.)
5. Sauvegarde exportée puis restaurée sur un appareil vide → mêmes opérations, mêmes paramètres, même balance. (Test : Task 8.)

---

### Task 1: Projet, outils et montants XAF

**Files:**
- Create: `apps/officine-ohada/package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.tsx`, `.gitignore`
- Create: `apps/officine-ohada/src/domain/montant.ts`
- Test: `apps/officine-ohada/src/domain/montant.test.ts`

**Interfaces:**
- Produces: `type Montant = number` (entier XAF) ; `formaterMontant(m: Montant): string` ; `lireMontant(texte: string | number): Montant | null` ; `formaterDate(iso: string): string` ; `lireDate(v: string | number): string | null` (accepte ISO, `JJ/MM/AAAA`, `JJ-MM-AAAA`, numéro de série Excel).
- Scripts npm : `dev`, `build`, `test` (`vitest run`), `e2e`.

- [ ] **Step 1: Initialiser le projet** — Vite React-TS, Vitest (environnement `jsdom`), dépendances listées dans Tech Stack. Vérifier : `npm run build` réussit.
- [ ] **Step 2: Write the failing test**

```ts
expect(formaterMontant(1250000)).toBe('1 250 000 FCFA');
expect(lireMontant('1 250 000')).toBe(1250000);
expect(lireMontant('1.250.000')).toBe(1250000);
expect(lireMontant('1250000 FCFA')).toBe(1250000);
expect(lireMontant(15000)).toBe(15000);
expect(lireMontant('abc')).toBeNull();
expect(lireMontant('12,5')).toBeNull(); // pas de décimales en XAF
expect(lireDate('05/03/2026')).toBe('2026-03-05');
expect(lireDate(46086)).toBe('2026-03-05'); // série Excel
expect(lireDate('2026-03-05')).toBe('2026-03-05');
expect(lireDate('31/02/2026')).toBeNull();
expect(formaterDate('2026-03-05')).toBe('05/03/2026');
```

- [ ] **Step 3: Run test to verify it fails** — `npm test -- montant` → FAIL (module absent).
- [ ] **Step 4: Implémenter `montant.ts`** — série Excel : jours depuis 1899-12-30 (UTC).
- [ ] **Step 5: Run test to verify it passes** — `npm test -- montant` → PASS.
- [ ] **Step 6: Commit** — `git add apps/officine-ohada && git commit -m "feat(officine): scaffold app and XAF amount/date helpers"`

### Task 2: Plan comptable, catégories et paramètres par défaut

**Files:**
- Create: `src/domain/types.ts`, `src/domain/plan-comptable.ts`, `src/domain/categories.ts`, `src/domain/parametres.ts`
- Test: `src/domain/referentiel.test.ts`

**Interfaces:**
- Produces (dans `types.ts`) :
  - `interface Compte { numero: string; libelle: string; classe: number }`
  - `type ModePaiement = { id: string; libelle: string; compte: string }`
  - `type TypeOperation = 'achat' | 'vente_jour' | 'depense' | 'apport_exploitant' | 'prelevement_exploitant' | 'vente_credit' | 'reglement_fournisseur' | 'encaissement_client'`
  - `interface Categorie { id: string; libelle: string; type: TypeOperation; compte: string; tva: 'exonere' | 'taxable' }`
  - `interface Parametres { pays: 'GA'; forme: 'entreprise_individuelle' | 'societe'; regime: 'reel_simplifie' | 'reel_normal' | 'autre'; systeme: 'SMT' | 'normal'; seuilSMT: Montant; tauxTVA: number; tvaMedicaments: { statut: 'exonere' | 'taxable'; aVerifier: boolean; source: string }; modesPaiement: ModePaiement[]; exercice: { debut: string; fin: string } }`
- Produces : `planComptableParDefaut(): Compte[]`, `categoriesParDefaut(): Categorie[]`, `parametresParDefaut(annee: number): Parametres`, `proposerSysteme(caHT: Montant, p: Parametres): 'SMT' | 'normal'`.

Comptes par défaut à inclure au minimum : 103 Capital personnel, 104 Compte de l'exploitant (1041 apports, 1047 prélèvements), 12 Report à nouveau, 13 Résultat, 2xx principaux d'immobilisations (244 Matériel et mobilier, 245 Matériel de transport, 284 amortissements), 162 Emprunts, 31 Marchandises, 401 Fournisseurs, 411 Clients, 4431 TVA collectée, 4452 TVA déductible sur achats, 521 Banque, 5521 Airtel Money, 571 Caisse, 60111 Achats médicaments, 60112 Achats parapharmacie, 6031 Variation de stocks de marchandises, 6051 Eau, 6052 Électricité, 6222 Locations de bâtiments, 6281 Téléphone, 631 Frais bancaires, 641 Impôts et taxes, 661 Rémunérations du personnel, 664 Charges sociales, 681 Dotations aux amortissements, 70111 Ventes médicaments, 70112 Ventes parapharmacie. Modes de paiement par défaut : `especes` → 571, `airtel` → 5521, `banque` → 521.

- [ ] **Step 1: Write the failing test**

```ts
const p = parametresParDefaut(2026);
expect(p).toMatchObject({ pays: 'GA', forme: 'entreprise_individuelle', regime: 'reel_simplifie', seuilSMT: 60_000_000, tauxTVA: 18 });
expect(p.exercice).toEqual({ debut: '2026-01-01', fin: '2026-12-31' });
expect(p.modesPaiement.map(m => m.compte)).toEqual(['571', '5521', '521']);
expect(proposerSysteme(59_999_999, p)).toBe('SMT');
expect(proposerSysteme(60_000_000, p)).toBe('normal');
const comptes = new Set(planComptableParDefaut().map(c => c.numero));
for (const c of categoriesParDefaut()) expect(comptes.has(c.compte)).toBe(true);
for (const m of p.modesPaiement) expect(comptes.has(m.compte)).toBe(true);
expect(categoriesParDefaut().find(c => c.id === 'achat_parapharmacie')?.tva).toBe('taxable');
```

- [ ] **Step 2: Run test to verify it fails** — `npm test -- referentiel` → FAIL.
- [ ] **Step 3: Implémenter les quatre fichiers.**
- [ ] **Step 4: Run test to verify it passes** — PASS.
- [ ] **Step 5: Commit** — `feat(officine): default SYSCOHADA chart, categories and Gabon parameters`

### Task 3: Génération des écritures depuis les opérations

**Files:**
- Create: `src/domain/ecritures.ts`
- Test: `src/domain/ecritures.test.ts`

**Interfaces:**
- Consumes: types de Task 2, `Montant`.
- Produces :
  - `interface Operation { id: string; date: string; type: TypeOperation; categorieId: string; libelle: string; montantTTC: Montant; repartition: { modeId: string; montant: Montant }[]; tiers?: string; source: 'saisie' | 'import'; empreinteImport?: string }` (pour `achat`/`depense` à crédit : `repartition` vide et `tiers` obligatoire → 401).
  - `interface LigneEcriture { compte: string; debit: Montant; credit: Montant }`
  - `interface Ecriture { id: string; operationId: string | null; journal: 'AC' | 'VT' | 'CA' | 'BQ' | 'OD' | 'AN'; date: string; libelle: string; lignes: LigneEcriture[] }`
  - `genererEcriture(op: Operation, ref: { categories: Categorie[]; parametres: Parametres }): Ecriture` — lève `ErreurSaisie` (classe exportée, message en français).
  - `estEquilibree(e: Ecriture): boolean`

Règles : TVA extraite du TTC si la catégorie est `taxable` (ou médicaments selon `parametres.tvaMedicaments.statut`) : `tva = Math.round(ttc * taux / (100 + taux))`, `ht = ttc - tva`. Journal : `VT` pour ventes, `AC` pour achats, `CA` pour dépenses payées en espèces, `OD` sinon.

- [ ] **Step 1: Write the failing test**

```ts
// Fixtures : ref = { categories: categoriesParDefaut(), parametres: parametresParDefaut(2026) } ;
// base = { id:'o2', date:'2026-03-05', libelle:'x', source:'saisie' } ;
// venteBase = { ...base, type:'vente_jour', categorieId:'vente_medicaments' }
// Vente du jour exonérée, 150 000 espèces + 50 000 Airtel
const e = genererEcriture({ id:'o1', date:'2026-03-05', type:'vente_jour', categorieId:'vente_medicaments', libelle:'Ventes du jour', montantTTC:200000, repartition:[{modeId:'especes',montant:150000},{modeId:'airtel',montant:50000}], source:'saisie' }, ref);
expect(e.journal).toBe('VT');
expect(e.lignes).toEqual([
  { compte:'571', debit:150000, credit:0 },
  { compte:'5521', debit:50000, credit:0 },
  { compte:'70111', debit:0, credit:200000 },
]);
// Achat parapharmacie taxable 118 000 TTC payé en espèces → 100 000 HT + 18 000 TVA
const a = genererEcriture({ ...base, type:'achat', categorieId:'achat_parapharmacie', montantTTC:118000, repartition:[{modeId:'especes',montant:118000}] }, ref);
expect(a.lignes).toContainEqual({ compte:'60112', debit:100000, credit:0 });
expect(a.lignes).toContainEqual({ compte:'4452', debit:18000, credit:0 });
expect(a.lignes).toContainEqual({ compte:'571', debit:0, credit:118000 });
// Achat à crédit chez un grossiste → 401
const c = genererEcriture({ ...base, type:'achat', categorieId:'achat_medicaments', montantTTC:500000, repartition:[], tiers:'Grossiste X' }, ref);
expect(c.lignes).toContainEqual({ compte:'401', debit:0, credit:500000 });
// Prélèvement de l'exploitant
expect(genererEcriture({ ...base, type:'prelevement_exploitant', categorieId:'prelevement', montantTTC:30000, repartition:[{modeId:'especes',montant:30000}] }, ref).lignes)
  .toEqual([{ compte:'1047', debit:30000, credit:0 }, { compte:'571', debit:0, credit:30000 }]);
// Review Focus 2 : répartition ≠ total
expect(() => genererEcriture({ ...venteBase, montantTTC:200000, repartition:[{modeId:'especes',montant:150000}] }, ref)).toThrow(/ne correspond pas au total/);
// Montant nul ou négatif, catégorie inconnue, achat à crédit sans fournisseur
expect(() => genererEcriture({ ...venteBase, montantTTC:0, repartition:[] }, ref)).toThrow(ErreurSaisie);
expect(() => genererEcriture({ ...venteBase, categorieId:'inconnue' }, ref)).toThrow(ErreurSaisie);
expect(() => genererEcriture({ ...base, type:'achat', categorieId:'achat_medicaments', montantTTC:1000, repartition:[] }, ref)).toThrow(/fournisseur/);
// Toute écriture générée est équilibrée
expect(estEquilibree(e) && estEquilibree(a) && estEquilibree(c)).toBe(true);
// Médicaments passés en taxable via les paramètres → TVA appliquée
const refTaxable = { ...ref, parametres: { ...ref.parametres, tvaMedicaments: { ...ref.parametres.tvaMedicaments, statut:'taxable' } } };
expect(genererEcriture({ ...venteBase, montantTTC:118000, repartition:[{modeId:'especes',montant:118000}] }, refTaxable).lignes)
  .toContainEqual({ compte:'4431', debit:0, credit:18000 });
```

- [ ] **Step 2: Run test to verify it fails** — `npm test -- ecritures` → FAIL.
- [ ] **Step 3: Implémenter `ecritures.ts`.**
- [ ] **Step 4: Run test to verify it passes** — PASS.
- [ ] **Step 5: Commit** — `feat(officine): generate double-entry journal entries from operations`

### Task 4: Bilan d'ouverture

**Files:**
- Create: `src/domain/ouverture.ts`
- Test: `src/domain/ouverture.test.ts`

**Interfaces:**
- Produces : `interface SoldeOuverture { compte: string; montant: Montant; sens: 'debit' | 'credit' }` ; `ecritureOuverture(soldes: SoldeOuverture[], date: string): Ecriture` (journal `AN`, `operationId: null`). Si les soldes ne s'équilibrent pas, l'écart est porté au **104 Compte de l'exploitant** (au crédit si l'actif excède le passif, au débit sinon), et `ecart` est renvoyé pour être affiché : signature exacte `ecritureOuverture(...): { ecriture: Ecriture; ecart: Montant }`.

- [ ] **Step 1: Write the failing test**

```ts
const { ecriture, ecart } = ecritureOuverture([
  { compte:'571', montant:300000, sens:'debit' },
  { compte:'31', montant:2000000, sens:'debit' },
  { compte:'401', montant:800000, sens:'credit' },
], '2026-01-01');
expect(ecriture.journal).toBe('AN');
expect(ecart).toBe(1500000);
expect(ecriture.lignes).toContainEqual({ compte:'104', debit:0, credit:1500000 });
expect(estEquilibree(ecriture)).toBe(true);
expect(() => ecritureOuverture([{ compte:'571', montant:-5, sens:'debit' }], '2026-01-01')).toThrow(ErreurSaisie);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): opening balance entry`

### Task 5: Journaux, grand livre et balance

**Files:**
- Create: `src/domain/balance.ts`
- Test: `src/domain/balance.test.ts`

**Interfaces:**
- Produces :
  - `journal(ecritures: Ecriture[], code?: Ecriture['journal'], periode?: { du: string; au: string }): Ecriture[]` (trié par date puis id)
  - `interface LigneGrandLivre { date: string; journal: string; libelle: string; debit: Montant; credit: Montant; solde: Montant }` ; `grandLivre(ecritures, compte: string, periode?): LigneGrandLivre[]` (solde cumulé, débiteur positif)
  - `interface LigneBalance { compte: string; libelle: string; debit: Montant; credit: Montant; soldeDebiteur: Montant; soldeCrediteur: Montant }` ; `balance(ecritures, comptes: Compte[], periode?): { lignes: LigneBalance[]; totaux: { debit: Montant; credit: Montant; soldeDebiteur: Montant; soldeCrediteur: Montant } }` — comptes sans mouvement exclus, trié par numéro ; un compte absent du plan s'affiche avec le libellé `Compte non répertorié`.

- [ ] **Step 1: Write the failing test** — sur un jeu de 5 opérations (ouverture + vente + achat crédit + règlement + dépense) :

```ts
const b = balance(ecs, comptes);
expect(b.totaux.debit).toBe(b.totaux.credit);
expect(b.totaux.soldeDebiteur).toBe(b.totaux.soldeCrediteur);
expect(b.lignes.find(l => l.compte === '571')?.soldeDebiteur).toBe(attenduCaisse);
expect(grandLivre(ecs, '571').at(-1)?.solde).toBe(attenduCaisse);
expect(balance(ecs, comptes, { du:'2026-02-01', au:'2026-02-28' }).lignes).toEqual(lignesFevrier);
expect(journal(ecs, 'VT').every(e => e.journal === 'VT')).toBe(true);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): journals, general ledger and trial balance`

### Task 6: Persistance locale et règles de clôture de période

**Files:**
- Create: `src/data/db.ts`, `src/data/depot.ts`
- Test: `src/data/depot.test.ts` (avec `fake-indexeddb/auto`)

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces : classe `Depot` :
  - `static ouvrir(nom?: string): Promise<Depot>` (initialise paramètres, comptes et catégories par défaut au premier lancement)
  - `parametres(): Promise<Parametres>` / `enregistrerParametres(p: Parametres): Promise<void>`
  - `comptes()`, `enregistrerCompte(c: Compte)`, `categories()`, `enregistrerCategorie(c: Categorie)`
  - `ajouterOperation(op: Omit<Operation,'id'>): Promise<Operation>` — génère l'écriture (Task 3) et enregistre les deux dans une même transaction
  - `modifierOperation(op: Operation)`, `supprimerOperation(id: string)`
  - `operations(filtre?: { du?: string; au?: string; type?: TypeOperation }): Promise<Operation[]>`
  - `ecritures(): Promise<Ecriture[]>`
  - `enregistrerOuverture(soldes: SoldeOuverture[], date: string): Promise<{ ecart: Montant }>` (remplace l'écriture `AN` existante)
  - `cloturerPeriode(jusquAu: string): Promise<void>` / `dateCloture(): Promise<string | null>`
  - `empreintesImport(): Promise<Set<string>>`
- Identifiants : `crypto.randomUUID()`.

- [ ] **Step 1: Write the failing test**

```ts
const d = await Depot.ouvrir('test-' + crypto.randomUUID());
const op = await d.ajouterOperation(venteDuJour);
expect((await d.ecritures()).filter(e => e.operationId === op.id)).toHaveLength(1);
await d.modifierOperation({ ...op, montantTTC: 250000, repartition: [{ modeId:'especes', montant:250000 }] });
expect((await d.ecritures()).find(e => e.operationId === op.id)?.lignes[0].debit).toBe(250000);
// Review Focus 4
await d.cloturerPeriode('2026-03-31');
await expect(d.modifierOperation(op)).rejects.toThrow(/période clôturée/);
await expect(d.supprimerOperation(op.id)).rejects.toThrow(/période clôturée/);
await expect(d.ajouterOperation({ ...venteDuJour, date:'2026-03-10' })).rejects.toThrow(/période clôturée/);
// Une saisie invalide n'écrit rien
await expect(d.ajouterOperation({ ...venteDuJour, date:'2026-04-02', repartition:[] })).rejects.toThrow(ErreurSaisie);
expect(await d.operations({ du:'2026-04-01' })).toHaveLength(0);
// Les données survivent à la réouverture
const d2 = await Depot.ouvrir(nomUtilise);
expect(await d2.operations()).toHaveLength(1);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter (`Dexie` ; tables `parametres`, `comptes`, `categories`, `operations`, `ecritures`, `meta`).** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): local persistence with period lock`

### Task 7: Import Excel (lecture, correspondance de colonnes, contrôle)

**Files:**
- Create: `src/import/lecture.ts`, `src/import/correspondance.ts`
- Test: `src/import/import.test.ts` (classeurs construits en mémoire avec `XLSX.utils`)

**Interfaces:**
- Consumes: `lireMontant`, `lireDate` (Task 1), `Operation`, `Categorie`.
- Produces :
  - `lireClasseur(donnees: ArrayBuffer): { feuilles: { nom: string; entetes: string[]; lignes: (string | number | null)[][] }[] }` (accepte .xlsx, .xls, .csv)
  - `type ChampImport = 'date' | 'libelle' | 'type' | 'categorie' | 'montant' | 'especes' | 'airtel' | 'banque' | 'fournisseur'`
  - `type Correspondance = Partial<Record<ChampImport, number>>` (index de colonne)
  - `devinerCorrespondance(entetes: string[]): Correspondance` (reconnaît sans accents ni casse : « Date », « Libellé/Désignation », « Montant/Total/TTC », « Espèces », « Airtel », « Fournisseur/Grossiste », « Catégorie », « Type »)
  - `interface ResultatImport { valides: Omit<Operation,'id'>[]; erreurs: { ligne: number; message: string }[]; doublons: number[] }`
  - `convertirLignes(lignes, corr: Correspondance, ref: { categories: Categorie[]; parametres: Parametres; dejaImportees: Set<string> }): ResultatImport` — `ligne` = numéro de ligne Excel (en-tête = 1) ; `empreinteImport` = hachage stable (`date|libelle|montant|categorie`) ; le `type` vient de la catégorie ; si aucune colonne de paiement n'est remplie et qu'aucun fournisseur n'est indiqué → tout payé en espèces (vente, achat ou dépense) ; fournisseur indiqué sans paiement → achat à crédit.

- [ ] **Step 1: Write the failing test**

```ts
const wb = classeur([['Date','Désignation','Catégorie','Montant','Espèces','Airtel'],
  [46086,'Ventes du jour','Ventes médicaments','1 250 000','1 000 000','250 000'],
  ['06/03/2026','Achat grossiste','Achats médicaments','1.250.000 FCFA',null,null],
  ['31/02/2026','Ligne fausse','Ventes médicaments','1000',1000,null],
  ['07/03/2026','Montant illisible','Ventes médicaments','abc',null,null]]);
const f = lireClasseur(wb).feuilles[0];
const corr = devinerCorrespondance(f.entetes);
expect(corr).toMatchObject({ date:0, libelle:1, categorie:2, montant:3, especes:4, airtel:5 });
const r = convertirLignes(f.lignes, corr, { ...ref, dejaImportees: new Set() });
expect(r.valides).toHaveLength(2);
expect(r.valides[0]).toMatchObject({ date:'2026-03-05', type:'vente_jour', montantTTC:1250000, source:'import' });
expect(r.erreurs.map(e => e.ligne)).toEqual([4, 5]); // Review Focus 1
// Review Focus 3 : réimport du même fichier
const r2 = convertirLignes(f.lignes, corr, { ...ref, dejaImportees: new Set(r.valides.map(v => v.empreinteImport!)) });
expect(r2.valides).toHaveLength(0);
expect(r2.doublons).toEqual([2, 3]);
// CSV
expect(lireClasseur(new TextEncoder().encode('Date;Montant\n05/03/2026;1000').buffer).feuilles[0].lignes).toHaveLength(1);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): Excel/CSV import with column mapping and duplicate detection`

### Task 8: Exports Excel, modèle de saisie et sauvegarde/restauration

**Files:**
- Create: `src/export/excel.ts`, `src/export/sauvegarde.ts`
- Test: `src/export/export.test.ts`

**Interfaces:**
- Consumes: Tasks 5–7, `Depot`.
- Produces :
  - `modeleSaisie(): ArrayBuffer` — classeur avec feuilles `Achats`, `Ventes du jour`, `Dépenses` dont les en-têtes sont reconnus par `devinerCorrespondance`, plus une feuille `Catégories` listant les catégories en vigueur.
  - `exporterComptabilite(ecritures: Ecriture[], comptes: Compte[], periode?): ArrayBuffer` — feuilles `Journal` (date, journal, n° écriture, compte, libellé, débit, crédit), `Grand livre`, `Balance`.
  - `exporterSauvegarde(d: Depot): Promise<ArrayBuffer>` (classeur, une feuille par table + feuille `meta` avec version de format `1`) ; `restaurerSauvegarde(d: Depot, donnees: ArrayBuffer): Promise<void>` (refuse un dépôt non vide ou une version inconnue).

- [ ] **Step 1: Write the failing test**

```ts
const m = lireClasseur(modeleSaisie());
expect(m.feuilles.map(f => f.nom)).toEqual(['Achats','Ventes du jour','Dépenses','Catégories']);
expect(devinerCorrespondance(m.feuilles[1].entetes)).toMatchObject({ date:0, montant: expect.any(Number), especes: expect.any(Number), airtel: expect.any(Number) });
const compta = lireClasseur(exporterComptabilite(await d.ecritures(), await d.comptes()));
expect(compta.feuilles.map(f => f.nom)).toEqual(['Journal','Grand livre','Balance']);
// Review Focus 5 : aller-retour de sauvegarde
const sauv = await exporterSauvegarde(d);
const vide = await Depot.ouvrir('vide-' + crypto.randomUUID());
await restaurerSauvegarde(vide, sauv);
expect(await vide.operations()).toEqual(await d.operations());
expect(await vide.parametres()).toEqual(await d.parametres());
expect(balance(await vide.ecritures(), await vide.comptes())).toEqual(balance(await d.ecritures(), await d.comptes()));
await expect(restaurerSauvegarde(d, sauv)).rejects.toThrow(/non vide/);
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): Excel exports, entry template and backup/restore`

### Task 9: Coque de l'application, navigation mobile et PWA

**Files:**
- Create: `src/ui/App.tsx`, `src/ui/navigation.tsx`, `src/ui/styles.css`, `src/ui/DepotContext.tsx`, `public/icone-192.png`, `public/icone-512.png`
- Modify: `src/main.tsx`, `vite.config.ts` (vite-plugin-pwa : nom « Officine OHADA », `lang: 'fr'`, `display: 'standalone'`, mise en cache de l'application pour usage hors ligne)
- Test: `src/ui/App.test.tsx`

**Interfaces:**
- Consumes: `Depot`.
- Produces : `useDepot(): Depot` ; routes `#/` (Accueil), `#/saisir`, `#/operations`, `#/importer`, `#/comptabilite`, `#/ouverture`, `#/parametres`. Navigation en barre basse sur mobile (< 768 px), latérale sur ordinateur.

Accueil (minimal pour ce plan) : ventes du jour et du mois, achats et dépenses du mois, soldes Caisse / Airtel Money / Banque (depuis `balance`).

- [ ] **Step 1: Write the failing test** — le rendu affiche les 5 entrées de navigation principales (`Accueil`, `Saisir`, `Opérations`, `Importer`, `Comptabilité`) et, avec une vente de 200 000 aujourd'hui, l'accueil affiche `200 000 FCFA` sous « Ventes du jour ».
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS ; `npm run build` produit `dist/manifest.webmanifest` et un service worker.
- [ ] **Step 5: Commit** — `feat(officine): app shell, mobile navigation and PWA`

### Task 10: Écrans Saisir et Opérations

**Files:**
- Create: `src/ui/Saisir.tsx`, `src/ui/Operations.tsx`
- Test: `src/ui/Saisir.test.tsx`, `src/ui/Operations.test.tsx`

**Interfaces:**
- Consumes: `Depot.ajouterOperation/modifierOperation/supprimerOperation/operations`, `categories()`, `parametres().modesPaiement`.

Saisir : trois gros boutons `Achat`, `Ventes du jour`, `Dépense / charge`, plus `Autre opération` (apport, prélèvement, vente à crédit, règlement fournisseur, encaissement client). Formulaire : date (défaut aujourd'hui), catégorie (filtrée par type), libellé, montant total ; pour les ventes du jour un champ par mode de paiement (défaut : tout en espèces, le reste se recalcule) ; pour achat : « payé » (mode) ou « à crédit » (fournisseur obligatoire). Les erreurs de `ErreurSaisie` s'affichent sous le formulaire. Opérations : liste par date décroissante, filtres période/type, modification et suppression (boutons désactivés et mention « Période clôturée » si clôturée).

- [ ] **Step 1: Write the failing tests** — (a) saisir une vente du jour 200 000 dont 50 000 Airtel → `depot.operations()` contient une opération avec `repartition` `[{especes,150000},{airtel,50000}]` ; (b) espèces 100 000 + Airtel 50 000 pour un total de 200 000 → message `ne correspond pas au total` affiché et rien enregistré ; (c) achat à crédit sans fournisseur → message affiché ; (d) la liste des opérations affiche l'opération et la supprime.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): entry and operations screens`

### Task 11: Écran Importer

**Files:**
- Create: `src/ui/Importer.tsx`
- Test: `src/ui/Importer.test.tsx`

**Interfaces:**
- Consumes: `lireClasseur`, `devinerCorrespondance`, `convertirLignes`, `modeleSaisie`, `Depot.empreintesImport/ajouterOperation`.

Parcours : bouton « Télécharger le modèle » → déposer un fichier → choix de la feuille → tableau de correspondance (une liste déroulante par champ, préremplie) → aperçu : N lignes valides, erreurs listées avec numéro de ligne, doublons ignorés → bouton « Importer N opérations ». La correspondance validée est mémorisée (table `meta`, clé = en-têtes joints) et reproposée pour un fichier aux mêmes en-têtes.

- [ ] **Step 1: Write the failing test** — avec le classeur de Task 7 : l'aperçu affiche `2 opérations valides` et `2 lignes en erreur (lignes 4, 5)` ; après import, `depot.operations()` en contient 2 ; un second import du même fichier affiche `2 doublons ignorés` et n'ajoute rien.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): Excel import screen`

### Task 12: Écrans Comptabilité, Bilan d'ouverture et Paramètres

**Files:**
- Create: `src/ui/Comptabilite.tsx`, `src/ui/Ouverture.tsx`, `src/ui/Parametres.tsx`
- Test: `src/ui/Comptabilite.test.tsx`, `src/ui/Parametres.test.tsx`

**Interfaces:**
- Consumes: `journal`, `grandLivre`, `balance`, `exporterComptabilite`, `exporterSauvegarde`, `restaurerSauvegarde`, `Depot.*`.

Comptabilité : onglets Journal / Grand livre (choix du compte) / Balance, filtre de période, bouton « Exporter en Excel » ; bandeau rouge si la balance n'est pas équilibrée. Ouverture : tableau compte / montant / débit-crédit, affichage de l'écart porté au compte de l'exploitant. Paramètres : forme juridique, **régime fiscal (défaut réel simplifié)**, système (avec la proposition SMT/normal selon le CA de l'exercice), taux de TVA, statut TVA des médicaments avec la mention « à vérifier » et sa source, modes de paiement, catégories et comptes (ajout/modification), date de clôture de période, sauvegarde/restauration.

- [ ] **Step 1: Write the failing tests** — (a) la balance affichée a des totaux débit = crédit et l'export produit un fichier ; (b) passer le régime à `reel_normal` puis recharger → valeur conservée ; (c) ajouter un mode de paiement « Moov Money » lié à un nouveau compte 5522 → il apparaît dans Saisir ; (d) basculer les médicaments en `taxable` → une nouvelle vente de médicaments génère une ligne 4431.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): accounting, opening balance and settings screens`

### Task 13: Vérification de bout en bout (mobile et ordinateur)

**Files:**
- Create: `apps/officine-ohada/e2e/parcours.spec.ts`, `playwright.config.ts` (projets `mobile` 360×740 et `ordinateur` 1280×800 ; `webServer: npm run build && npx vite preview`)
- Create: `apps/officine-ohada/README.md` (lancer, tester, construire, limites du plan 1)

- [ ] **Step 1: Write the test** — parcours : bilan d'ouverture (caisse 300 000, stock 2 000 000, fournisseur 800 000) → vente du jour 200 000 (50 000 Airtel) → achat à crédit 500 000 → import du modèle rempli de 3 lignes → balance équilibrée → export Excel téléchargé → rechargement de la page : données toujours là → passage hors ligne (`context.setOffline(true)`), nouvelle saisie acceptée et visible. Vérifier qu'aucun élément ne dépasse la largeur de 360 px (`document.documentElement.scrollWidth <= 360`).
- [ ] **Step 2: Run** — `npm run e2e -- --trace off` → PASS sur les deux projets ; `npm test` → tout PASS ; `npm run build` → OK.
- [ ] **Step 3: Commit** — `test(officine): end-to-end flow on mobile and desktop`

---

## Plans suivants (hors de ce plan)

- **Plan 2** — Comptes en ligne et synchronisation (Supabase : authentification, tables, sécurité par officine, file de synchronisation hors ligne), rôles propriétaire / comptable / saisie, mise en ligne.
- **Plan 3** — Clôture (inventaire, amortissements, régularisations) et états SYSCOHADA (SMT et système normal) en PDF/Excel avec contrôles d'équilibre et colonnes N-1.
- **Plan 4** — DSF Gabon entreprise individuelle, régime simplifié (puis réel normal), après vérification des modèles DGI et des paramètres fiscaux 2026.
