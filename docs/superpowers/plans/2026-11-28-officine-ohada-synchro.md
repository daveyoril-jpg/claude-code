# Officine OHADA — Plan 2 : comptes en ligne, rôles et synchronisation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Le propriétaire crée un compte, son officine en ligne, invite son comptable et ses employés ; chaque appareil garde ses données en local (hors connexion) et se synchronise avec la base en ligne dès que le réseau revient.

**Architecture:** L'appareil reste la source de vérité locale (Dexie, plan 1). Chaque écriture locale ajoute une entrée dans une file d'envoi (`file_sync`) dans la même transaction. Un moteur de synchronisation pousse la file puis tire les changements distants depuis un curseur, avec résolution « dernière modification gagne » (horodatage logique). Côté serveur, Supabase (PostgreSQL) stocke tous les enregistrements dans une table générique `enregistrements` (JSONB), protégée par des règles de sécurité par ligne (RLS) selon l'officine et le rôle. Le moteur parle à une interface `ServeurDistant` : une implémentation Supabase pour la production, une implémentation en mémoire pour les tests. Sans configuration Supabase, l'application fonctionne exactement comme au plan 1 (mode « sur cet appareil uniquement »).

**Tech Stack:** plan 1 + `@supabase/supabase-js` 2.x ; PostgreSQL 16 local (préinstallé, cluster `16/main`) pour tester le schéma SQL et les règles RLS ; Netlify pour l'hébergement (fichier de configuration seulement, la mise en ligne réelle se fait avec les comptes du propriétaire).

**Spec:** `docs/superpowers/specs/2026-11-28-officine-ohada-design.md` (§ 2 objectifs : données en ligne, hors connexion, rôles propriétaire / comptable / saisie ; § 3 contraintes : réseau intermittent, données isolées par officine, accès authentifié)

## Global Constraints

- Tout le code applicatif dans `apps/officine-ohada/` ; SQL dans `apps/officine-ohada/supabase/migrations/`.
- Interface en français ; montants XAF entiers ; dates ISO stockées, JJ/MM/AAAA affichées (plan 1, inchangé).
- **Sans `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`, l'application se comporte exactement comme au plan 1** ; tous les tests du plan 1 (94 unitaires + e2e) restent verts.
- Aucune donnée d'une officine n'est lisible ni modifiable par un utilisateur qui n'en est pas membre.
- Rôles : `proprietaire` (tout), `comptable` (tout sauf gérer les membres), `saisie` (opérations et leurs écritures seulement ; lecture du reste).
- Une période clôturée reste en lecture seule, y compris côté serveur.
- Aucune clé secrète dans le code ni dans le dépôt : seule la clé publique « anon » de Supabase est utilisée côté navigateur, fournie par variable d'environnement.
- Résolution des conflits : la version au plus grand `maj` (horodatage logique, voir Task 1) gagne ; une opération et son écriture voyagent et s'appliquent ensemble.

## Review Focus

1. La même opération modifiée hors ligne sur le téléphone puis sur l'ordinateur → après synchronisation des deux, les deux appareils montrent la même version et une seule écriture. (Test : Task 3.)
2. Suppression sur un appareil pendant qu'un autre modifie hors ligne → l'opération et son écriture finissent toutes deux présentes ou toutes deux absentes, jamais l'une sans l'autre. (Test : Task 3.)
3. Un employé (`saisie`) qui tente de modifier les paramètres ou un compte via l'API → refusé par le serveur. (Test : Task 4.)
4. Envoi interrompu par une coupure réseau → la file reste, l'envoi suivant réussit, aucun doublon. (Test : Task 3.)
5. Horloge d'un téléphone en retard d'un jour → une modification faite après avoir reçu la version distante gagne quand même. (Test : Task 1.)

---

### Task 1: Métadonnées de synchronisation et file d'envoi locale

**Files:**
- Modify: `src/data/db.ts` (Dexie `version(2)` : tables `file_sync: '++n, table, cle'` ; index inchangés sinon)
- Modify: `src/data/depot.ts`
- Create: `src/sync/horloge.ts`
- Test: `src/sync/horloge.test.ts`, `src/data/depot-sync.test.ts`

**Interfaces:**
- Produces :
  - `type NomTable = 'parametres' | 'comptes' | 'categories' | 'operations' | 'ecritures' | 'meta'`
  - `interface EntreeFile { n?: number; table: NomTable; cle: string; maj: string }` (`maj` = horodatage logique)
  - `class Horloge { constructor(appareilId: string, maintenant?: () => number); suivant(): string; observer(maj: string): void }` — format `maj` : `${ms.toString().padStart(15,'0')}-${compteur.toString().padStart(4,'0')}-${appareilId}` ; `suivant()` = max(maintenant, dernier observé/émis) avec compteur incrémenté si même ms ; comparaison par ordre de chaîne.
  - Chaque enregistrement stocké gagne un champ `maj: string`. Toute écriture du `Depot` (ajouter/modifier/supprimer opération, paramètres, compte, catégorie, ouverture, clôture, `ecrireMeta`) ajoute dans la **même transaction** une `EntreeFile` par enregistrement touché (opération **et** son écriture avec le **même** `maj`).
  - Suppressions : la ligne locale disparaît ; l'entrée de file la signale (enregistrement absent au moment de l'envoi = suppression).
  - `Depot.appareilId(): Promise<string>` (créé une fois, stocké dans `meta`). **Seule la clé `meta` `dateCloture` est synchronisée** ; toutes les autres (`appareilId`, `curseurSync`, `officineId`, `initialise`, `correspondance:*`) restent locales à l'appareil.
  - `Depot.fileSync(): Promise<EntreeFile[]>`, `Depot.retirerDeFile(ns: number[]): Promise<void>`, `Depot.toutMettreEnFile(): Promise<void>` (pour le premier envoi d'une officine).
- Consumes : `Depot` (plan 1).

- [ ] **Step 1: Write the failing tests**

```ts
// horloge
const h = new Horloge('A', () => 1000);
const a = h.suivant(), b = h.suivant();
expect(a < b).toBe(true);
// Review Focus 5 : horloge en retard après observation
const lente = new Horloge('B', () => 500);
lente.observer('000000000002000-0000-A');
expect(lente.suivant() > '000000000002000-0000-A').toBe(true);
// depot
const d = await Depot.ouvrir('t-' + crypto.randomUUID());
const op = await d.ajouterOperation(vente);
const file = await d.fileSync();
expect(file.map(f => f.table).sort()).toEqual(['ecritures', 'operations']);
expect(new Set(file.map(f => f.maj)).size).toBe(1);
await d.supprimerOperation(op.id);
expect((await d.fileSync()).filter(f => f.cle === op.id)).toHaveLength(2); // ajout + suppression
await d.ecrireMeta('correspondance:x', {}); // locale
expect((await d.fileSync()).some(f => f.table === 'meta' && f.cle === 'correspondance:x')).toBe(false);
// une saisie refusée n'ajoute rien à la file
const avant = (await d.fileSync()).length;
await expect(d.ajouterOperation({ ...vente, repartition: [] })).rejects.toThrow();
expect((await d.fileSync()).length).toBe(avant);
// les données du plan 1 (sans maj) s'ouvrent toujours : migration version 2 ajoute maj = horloge.suivant()
```

- [ ] **Step 2: Run** `npm test -- horloge depot-sync` → FAIL.
- [ ] **Step 3: Implémenter** (migration Dexie `version(2).upgrade` qui pose `maj` sur les lignes existantes).
- [ ] **Step 4: Run** → PASS ; `npm test` complet → tout vert (les tests du plan 1 ne doivent pas changer, sauf ajout du champ `maj` dans les comparaisons d'égalité de sauvegarde si nécessaire — la sauvegarde exporte et restaure `maj`).
- [ ] **Step 5: Commit** — `feat(officine): sync metadata, logical clock and local outbox`

### Task 2: Interface serveur distant et serveur en mémoire

**Files:**
- Create: `src/sync/serveur.ts`, `src/sync/serveur-memoire.ts`
- Test: `src/sync/serveur-memoire.test.ts`

**Interfaces:**
- Produces :
  - `interface Changement { table: NomTable; cle: string; maj: string; donnees: unknown | null }` (`null` = suppression)
  - `interface ServeurDistant { envoyer(officineId: string, changements: Changement[]): Promise<void>; recevoir(officineId: string, curseur: number | null, limite: number): Promise<{ changements: Changement[]; curseur: number | null }> }`
  - Règle serveur (identique en mémoire et en SQL, Task 4) : un changement n'écrase la version stockée que si `maj` entrant > `maj` stocké ; sinon il est ignoré sans erreur (idempotent). Chaque version acceptée reçoit un numéro de séquence serveur croissant ; `recevoir` renvoie les changements de séquence > curseur, triés, et le nouveau curseur.
  - `class ServeurMemoire implements ServeurDistant` (+ `couper(oui: boolean)` pour simuler une panne réseau : les appels rejettent `new ErreurReseau()`), `class ErreurReseau extends Error`.

- [ ] **Step 1: Write the failing test** — envoi de `{cle:'o1', maj:'…02'}` puis `{cle:'o1', maj:'…01'}` → `recevoir(…, null, 100)` renvoie une seule version, celle en `…02` ; renvoyer deux fois le même changement ne crée pas de nouvelle séquence ; `recevoir` avec le curseur renvoyé → liste vide ; `couper(true)` → `envoyer` rejette `ErreurReseau`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): remote server interface and in-memory server`

### Task 3: Moteur de synchronisation

**Files:**
- Create: `src/sync/synchroniser.ts`
- Modify: `src/data/depot.ts` (méthode d'application des changements distants)
- Test: `src/sync/synchroniser.test.ts`

**Interfaces:**
- Consumes : Task 1 (`fileSync`, `retirerDeFile`, `Horloge`, `maj`), Task 2 (`ServeurDistant`, `Changement`, `ErreurReseau`).
- Produces :
  - `Depot.appliquerDistants(changements: Changement[]): Promise<void>` — une transaction ; pour chaque changement : si une version locale existe avec `maj` ≥ entrant, ignorer ; sinon écrire (ou supprimer si `donnees === null`) **sans** ajouter à la file ; observe chaque `maj` dans l'horloge. Une opération et son écriture (même `maj`, `ecriture.operationId === operation.id`) sont appliquées ou ignorées ensemble. Le verrou de période ne s'applique pas aux changements distants (le serveur l'a déjà appliqué).
  - `synchroniser(depot: Depot, serveur: ServeurDistant, officineId: string): Promise<{ envoyes: number; recus: number }>` — 1) lit la file, construit les `Changement` (donnée courante ou `null` si absente ; plusieurs entrées pour la même clé → une seule, la plus récente), envoie par lots de 200, retire de la file seulement après succès ; 2) tire par lots de 500 depuis `meta.curseurSync` jusqu'à liste vide, applique, enregistre le curseur après chaque lot. Erreur réseau : la propage, la file et le curseur restent cohérents.
  - Après application distante, l'interface doit se rafraîchir : `synchroniser` renvoie `recus` ; l'appelant appelle `rafraichir()` (Task 6).

- [ ] **Step 1: Write the failing tests** — deux dépôts (« téléphone », « ordinateur ») et un `ServeurMemoire` :

```ts
// Review Focus 1
await sync(tel); await sync(ordi);                         // ordi reçoit la vente
await tel.modifierOperation({ ...op, libelle: 'Tel' });     // hors ligne
await ordi.modifierOperation({ ...opOrdi, libelle: 'Ordi' }); // plus tard
await sync(tel); await sync(ordi); await sync(tel);
for (const d of [tel, ordi]) {
  expect((await d.operations())[0].libelle).toBe('Ordi');
  expect((await d.ecritures()).filter(e => e.operationId === op.id)).toHaveLength(1);
}
// Review Focus 2
await tel.supprimerOperation(op.id); await ordi.modifierOperation(...); // ordi plus récent
await sync(tel); await sync(ordi); await sync(tel);
for (const d of [tel, ordi]) {
  const ops = (await d.operations()).filter(o => o.id === op.id);
  const ecs = (await d.ecritures()).filter(e => e.operationId === op.id);
  expect(ops.length).toBe(ecs.length); // 1 et 1, ou 0 et 0
}
// Review Focus 4
serveur.couper(true);
await expect(synchroniser(tel, serveur, 'off1')).rejects.toBeInstanceOf(ErreurReseau);
expect((await tel.fileSync()).length).toBeGreaterThan(0);
serveur.couper(false);
await synchroniser(tel, serveur, 'off1');
expect(await tel.fileSync()).toHaveLength(0);
// pas de doublon côté serveur après renvoi
// les paramètres et la clôture se propagent ; correspondance:* non
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS ; `npm test` complet vert.
- [ ] **Step 5: Commit** — `feat(officine): two-way sync engine with last-writer-wins`

### Task 4: Schéma Supabase, règles de sécurité et fonctions serveur

**Files:**
- Create: `supabase/migrations/0001_officine.sql`
- Create: `supabase/tests/rls.test.sql`, `supabase/tests/stub-supabase.sql` (schéma `auth` minimal : `auth.users`, `auth.uid()` lisant `current_setting('request.jwt.claim.sub', true)::uuid`, rôles `anon` et `authenticated`)
- Create: `scripts/tester-sql.sh` (démarre le cluster local `16/main` si arrêté — `pg_ctlcluster 16 main start` —, crée une base jetable, charge stub + migration + tests avec `psql -v ON_ERROR_STOP=1`, supprime la base) ; script npm `test:sql`

**Interfaces:**
- Produces (SQL) :
  - `officines(id uuid pk default gen_random_uuid(), nom text not null, cree_le timestamptz default now())`
  - `membres(officine_id uuid fk, user_id uuid, role text check in ('proprietaire','comptable','saisie'), pk(officine_id, user_id))`
  - `invitations(code text pk, officine_id uuid fk, role text check in ('comptable','saisie'), expire_le timestamptz, utilisee boolean default false)`
  - `enregistrements(officine_id uuid fk, table_nom text check in ('parametres','comptes','categories','operations','ecritures','meta'), cle text, maj text not null, donnees jsonb, seq bigint not null, auteur uuid, pk(officine_id, table_nom, cle))` + séquence `enregistrements_seq`
  - Fonctions `security definer` (`set search_path = public`) :
    - `creer_officine(nom text) returns uuid` — crée l'officine, ajoute l'appelant comme `proprietaire`.
    - `creer_invitation(officine uuid, role text) returns text` — propriétaire seulement ; code de 8 caractères majuscules/chiffres sans 0/O/1/I ; expire dans 7 jours.
    - `rejoindre_officine(code text) returns uuid` — code valide, non utilisé, non expiré → ajoute l'appelant avec le rôle ; marque le code utilisé.
    - `envoyer_changements(officine uuid, changements jsonb) returns void` — vérifie l'appartenance et le rôle (saisie : `operations`/`ecritures` seulement), applique la règle `maj` entrant > stocké, attribue `seq = nextval(...)`, refuse (exception `periode_cloturee`) une opération/écriture dont l'ancienne ou la nouvelle `date` ≤ la `dateCloture` stockée (`table_nom='meta', cle='dateCloture'`).
  - RLS activé sur les quatre tables : `select` sur `enregistrements`, `officines`, `membres` pour les membres de l'officine ; aucune écriture directe (`insert/update/delete`) sur `enregistrements` — uniquement via `envoyer_changements` ; `membres` modifiable par le propriétaire seulement (retirer un membre).
- Lecture côté client : `select table_nom, cle, maj, donnees, seq from enregistrements where officine_id = $1 and seq > $2 order by seq limit $3`.

- [ ] **Step 1: Write the failing SQL tests** (`rls.test.sql`, chaque cas dans un bloc `DO` qui lève une exception si le résultat est inattendu) : propriétaire A crée l'officine X ; utilisateur B (non membre) ne voit aucune ligne de X ; invitation `saisie` → C rejoint ; C peut envoyer une opération, **ne peut pas** envoyer `parametres` ni `comptes` (Review Focus 3) ; comptable D peut envoyer `parametres` mais pas créer d'invitation ; un code utilisé ou expiré est refusé ; `maj` plus ancien ignoré ; opération datée ≤ `dateCloture` refusée ; `insert` direct sur `enregistrements` refusé pour `authenticated`.
- [ ] **Step 2: Run** `npm run test:sql` → FAIL (migration absente).
- [ ] **Step 3: Écrire la migration.**
- [ ] **Step 4: Run** `npm run test:sql` → tous les blocs passent (sortie terminée par `TOUS LES TESTS SQL PASSENT`).
- [ ] **Step 5: Commit** — `feat(officine): Supabase schema, RLS and server functions`

### Task 5: Serveur Supabase et session

**Files:**
- Create: `src/sync/serveur-supabase.ts`, `src/sync/session.ts`, `src/sync/config.ts`
- Test: `src/sync/serveur-supabase.test.ts` (client Supabase factice injecté)

**Interfaces:**
- Produces :
  - `configSupabase(): { url: string; cleAnon: string } | null` — lit `import.meta.env.VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` ; `null` si l'une manque.
  - `class ServeurSupabase implements ServeurDistant { constructor(client: SupabaseClient) }` — `envoyer` = `client.rpc('envoyer_changements', { officine, changements })` ; `recevoir` = la requête de Task 4 ; erreurs réseau (`TypeError: Failed to fetch`, statut 0 / 5xx) → `ErreurReseau` ; erreur `periode_cloturee` → `ErreurSaisie` (« période clôturée »).
  - `interface Session { utilisateur: { id: string; email: string } | null; officines: { id: string; nom: string; role: Role }[] }`, `type Role = 'proprietaire' | 'comptable' | 'saisie'`
  - Fonctions : `seConnecter(email, motDePasse)`, `creerCompte(email, motDePasse)`, `seDeconnecter()`, `lireSession()`, `creerOfficine(nom)`, `creerInvitation(officineId, role)`, `rejoindreOfficine(code)` — toutes sur un client injecté ; messages d'erreur traduits en français (identifiants invalides, e-mail déjà utilisé, mot de passe trop court < 8, code invalide ou expiré).

- [ ] **Step 1: Write the failing tests** — avec un client factice : `envoyer` appelle `rpc` avec les bons arguments ; `recevoir` renvoie les changements et le dernier `seq` ; un rejet `Failed to fetch` devient `ErreurReseau` ; `periode_cloturee` devient `ErreurSaisie` ; `configSupabase()` renvoie `null` sans variables.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter** (`npm install @supabase/supabase-js@2`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(officine): Supabase server adapter and session functions`

### Task 6: Écrans Compte et officine, rôles dans l'interface, synchronisation automatique

**Files:**
- Create: `src/ui/Compte.tsx`, `src/ui/SyncContext.tsx`, `src/ui/EtatSync.tsx`
- Modify: `src/ui/App.tsx`, `src/ui/navigation.tsx` (route `#/compte`), `src/ui/Accueil.tsx` (lien « Compte et synchronisation »), écrans réservés
- Test: `src/ui/Compte.test.tsx`, `src/ui/SyncContext.test.tsx`

**Interfaces:**
- Consumes : Tasks 3 et 5 ; `useDepot`, `useVersion` (plan 1).
- Produces : `SyncProvider` (prop facultative `serveur?: ServeurDistant` et `session?` pour les tests) ; `useSync(): { etat: 'local' | 'synchronise' | 'en_attente' | 'hors_ligne' | 'erreur'; enAttente: number; role: Role | null; synchroniserMaintenant(): Promise<void> }`.

Comportement :
- Sans configuration Supabase → `etat: 'local'`, l'écran Compte explique « Les données restent sur cet appareil. » ; rien d'autre ne change.
- Écran Compte : connexion / création de compte ; puis, si aucune officine : « Créer mon officine en ligne » (nom prérempli) — au premier envoi, `toutMettreEnFile()` puis synchronisation ; ou « Rejoindre avec un code » — **refusé si l'appareil contient déjà des opérations** (« Cet appareil contient déjà des données. Rejoignez l'officine depuis un appareil vide ou après une sauvegarde. »). Le propriétaire voit les membres et génère des codes d'invitation (comptable / saisie). `officineId` mémorisé dans `meta` (local).
- Synchronisation : au démarrage, à l'événement `online`, 2 s après chaque écriture locale (anti-rebond), toutes les 60 s ; jamais deux en parallèle ; `rafraichir()` si `recus > 0`.
- `EtatSync` dans l'en-tête : « Synchronisé », « En attente (n) », « Hors ligne », « Erreur de synchronisation » (cliquable → réessayer), rien en mode local.
- Rôle `saisie` : navigation sans Comptabilité, Paramètres, Ouverture ; Accueil sans liens vers ces écrans ; accès direct par l'URL → message « Accès réservé au propriétaire et au comptable ».

- [ ] **Step 1: Write the failing tests** — (a) sans serveur : pas d'indicateur, Compte affiche le message local ; (b) avec `ServeurMemoire` et session factice propriétaire : une saisie passe « En attente (2) » puis « Synchronisé » ; (c) rôle `saisie` : pas d'entrée Comptabilité dans la navigation, `#/parametres` affiche le message réservé ; (d) rejoindre avec des opérations locales → message de refus ; (e) `serveur.couper(true)` → « Hors ligne » puis retour à « Synchronisé » après `couper(false)` et événement `online`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implémenter.** **Step 4: Run** → PASS ; `npm test` complet vert ; `npm run e2e -- --trace off` vert (mode local).
- [ ] **Step 5: Commit** — `feat(officine): account screen, roles and automatic sync`

### Task 7: Préparation de la mise en ligne

**Files:**
- Create: `apps/officine-ohada/netlify.toml` (`base = "apps/officine-ohada"`, `command = "npm run build"`, `publish = "dist"`, en-têtes : `Cache-Control: no-cache` pour `sw.js` et `index.html`)
- Create: `apps/officine-ohada/.env.example` (`VITE_SUPABASE_URL=`, `VITE_SUPABASE_ANON_KEY=` vides, avec commentaire : clé publique « anon » uniquement, jamais la clé `service_role`)
- Modify: `apps/officine-ohada/README.md` — section « Mise en ligne » pas à pas en français : créer le projet Supabase (gratuit), coller `supabase/migrations/0001_officine.sql` dans l'éditeur SQL, activer la connexion par e-mail, copier l'URL et la clé anon, créer le site Netlify relié au dépôt, renseigner les deux variables, déployer, installer l'application sur le téléphone ; section « Synchronisation et rôles ».
- Modify: `.gitignore` de l'app : `.env`, `.env.local`.

- [ ] **Step 1:** `npm run build` avec `VITE_SUPABASE_URL=https://exemple.supabase.co VITE_SUPABASE_ANON_KEY=test` → OK ; sans variables → OK.
- [ ] **Step 2:** `npm test`, `npm run test:sql`, `npm run e2e -- --trace off` → tout vert.
- [ ] **Step 3: Commit** — `docs(officine): deployment configuration and guide`

---

## Hors de ce plan

- La mise en ligne effective (création des comptes Supabase et Netlify) : faite avec le propriétaire, qui fournit l'URL et la clé publique, une fois ce plan fusionné.
- **Plan 3** — clôture de l'exercice et états SYSCOHADA. **Plan 4** — DSF Gabon.
