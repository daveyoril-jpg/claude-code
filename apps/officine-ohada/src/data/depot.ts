import { BaseOfficine, CLE_APPAREIL, TABLES_DONNEES, type LigneParametres, type Meta, type Stocke } from './db';
import { ErreurSaisie, estEquilibree, genererEcriture, memeImputation } from '../domain/ecritures';
import { categoriesParDefaut } from '../domain/categories';
import {
  anneeExercice, ecritureANouveaux, ecrituresAnterieures, exerciceSuivant, idANouveaux, proposerCloture,
  type PropositionCloture,
} from '../domain/cloture';
import {
  COMPTE_FOURNISSEURS_INVESTISSEMENT, ecritureAcquisition, idEcritureAcquisition, verifierImmobilisation,
} from '../domain/immobilisations';
import { ecritureOuverture, ID_OUVERTURE, type SoldeOuverture } from '../domain/ouverture';
import { formaterDate, lireDate, type Montant } from '../domain/montant';
import { lireExercicesDates, lireIdentite, parametresParDefaut } from '../domain/parametres';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Categorie, Compte, Ecriture, Immobilisation, LigneEcriture, Operation, Parametres, TypeOperation } from '../domain/types';
import { chiffresN1Valides, verifierChiffresN1, type ChiffresN1 } from '../domain/n1-validation';
import { Horloge, MAJ_DEFAUT, type EntreeFile, type NomTable } from '../sync/horloge';
import type { Changement, Refus } from '../sync/serveur';

const CLE_CLOTURE = 'dateCloture';
const CLE_INITIALISE = 'initialise';
const CLE_OFFICINE = 'officineId';
const CLE_CURSEUR = 'curseurSync';
/** Refus du serveur pas encore vus par l'utilisateur (liste de RefusEnregistre). */
const CLE_REFUS = 'refusSync';
/** Chiffres N-1 saisis pour l'exercice d'une année : clé `n1:<année>`. */
const PREFIXE_N1 = 'n1:';
/** Clés meta partagées entre appareils (clôture, chiffres N-1) ; toutes les autres restent locales. */
const estMetaSynchronisee = (cle: string) => cle === CLE_CLOTURE || cle.startsWith(PREFIXE_N1);
/** Rattachement de l'appareil à une officine en ligne. */
const CLES_OFFICINE = [CLE_OFFICINE, 'roleOfficine', CLE_CURSEUR, CLE_REFUS];
/** Clés propres à cet appareil : jamais reprises d'une sauvegarde, conservées à la restauration. */
const CLES_APPAREIL = new Set([CLE_APPAREIL, ...CLES_OFFICINE]);

/** Libellés des comptes de résultat créés à la clôture s'ils manquent au plan. */
const LIBELLES_RESULTAT: Record<string, string> = {
  '104': "Compte de l'exploitant",
  '131': 'Résultat net : bénéfice',
  '139': 'Résultat net : perte',
};

/** Refus du serveur conservé sur l'appareil jusqu'à « J'ai compris ». `date` : horodatage ISO du refus. */
export interface RefusEnregistre extends Refus {
  libelle?: string;
  date: string;
}

export class Depot {
  private constructor(private readonly db: BaseOfficine, private readonly horloge: Horloge) {}

  static async ouvrir(nom = 'officine-ohada'): Promise<Depot> {
    const db = new BaseOfficine(nom);
    await db.open();
    const appareil = await db.transaction('rw', [db.parametres, db.comptes, db.categories, db.meta], async () => {
      if (!(await db.meta.get(CLE_INITIALISE))) {
        await Depot.ecrireValeursParDefaut(db);
        await db.meta.put({ cle: CLE_INITIALISE, valeur: true, maj: MAJ_DEFAUT });
      }
      const existant = (await db.meta.get(CLE_APPAREIL))?.valeur as string | undefined;
      if (existant) return existant;
      const id = crypto.randomUUID();
      await db.meta.put({ cle: CLE_APPAREIL, valeur: id, maj: MAJ_DEFAUT });
      return id;
    });
    const horloge = new Horloge(appareil);
    // L'horloge repart après le plus grand `maj` connu (versions reçues d'appareils en avance comprises).
    for (const t of [...TABLES_DONNEES, 'file_sync'] as const) {
      await db.table(t).each((l: { maj?: string }) => { if (l.maj) horloge.observer(l.maj); });
    }
    return new Depot(db, horloge);
  }

  /** Remet paramètres, comptes et catégories aux valeurs par défaut (à appeler dans une transaction). */
  private static async reinitialiserReglages(db: BaseOfficine): Promise<void> {
    await Promise.all([db.parametres.clear(), db.comptes.clear(), db.categories.clear()]);
    await Depot.ecrireValeursParDefaut(db);
  }

  /** Valeurs par défaut : pas mises en file, `maj` minimal pour que toute vraie version l'emporte. */
  private static async ecrireValeursParDefaut(db: BaseOfficine): Promise<void> {
    const maj = MAJ_DEFAUT;
    await db.parametres.put({ ...parametresParDefaut(new Date().getFullYear()), id: 'courant', maj });
    await db.comptes.bulkPut(planComptableParDefaut().map((c) => ({ ...c, maj })));
    await db.categories.bulkPut(categoriesParDefaut().map((c) => ({ ...c, maj })));
  }

  /**
   * Retire de l'appareil les données de l'officine (elles restent en ligne) : opérations, écritures,
   * réglages remis par défaut, clôture et clés de synchronisation effacées. Refusé si la file n'est pas vide.
   */
  async detacherOfficine(): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.parametres, db.comptes, db.categories, db.operations, db.ecritures, db.immobilisations, db.meta, db.file_sync], async () => {
      if ((await db.file_sync.count()) > 0) {
        throw new ErreurSaisie('Des modifications ne sont pas encore envoyées. Reconnectez-vous et synchronisez d\'abord.');
      }
      await Promise.all([db.operations.clear(), db.ecritures.clear(), db.immobilisations.clear()]);
      await Depot.reinitialiserReglages(db);
      await db.meta.bulkDelete([CLE_CLOTURE, ...CLES_OFFICINE]);
      await db.meta.where('cle').startsWith(PREFIXE_N1).delete();
    });
  }

  /**
   * Avant de rejoindre une officine (appareil sans opération, écriture ni immobilisation) : réglages remis
   * par défaut (`maj` « défaut », donc ceux de l'officine l'emportent), clôture locale effacée, file d'envoi vidée.
   */
  async preparerAdhesion(): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.parametres, db.comptes, db.categories, db.immobilisations, db.meta, db.file_sync], async () => {
      await Depot.reinitialiserReglages(db);
      await db.immobilisations.clear();
      await db.meta.bulkDelete([CLE_CLOTURE, CLE_CURSEUR, CLE_REFUS]);
      await db.meta.where('cle').startsWith(PREFIXE_N1).delete();
      await db.file_sync.clear();
    });
  }

  async appareilId(): Promise<string> {
    return (await this.lireMeta<string>(CLE_APPAREIL))!;
  }

  /** Ajoute une entrée à la file d'envoi ; à appeler dans la transaction de la modification. */
  private async enFile(table: NomTable, cle: string, maj: string): Promise<void> {
    await this.db.file_sync.add({ table, cle, maj });
  }

  fileSync(): Promise<EntreeFile[]> { return this.db.file_sync.orderBy('n').toArray(); }

  async retirerDeFile(ns: number[]): Promise<void> { await this.db.file_sync.bulkDelete(ns); }

  /**
   * Changements à envoyer, un par (table, clé), dans l'ordre de la file. `donnees` = version courante
   * (avec son `maj`) ou `null` si l'enregistrement n'existe plus ; `ns` = entrées de file couvertes.
   */
  async changementsEnFile(): Promise<{ changement: Changement; ns: number[] }[]> {
    const { db } = this;
    return db.transaction('r', [...TABLES_DONNEES.map((t) => db.table(t)), db.file_sync], async () => {
      const groupes = new Map<string, { table: NomTable; cle: string; maj: string; ns: number[] }>();
      for (const e of await db.file_sync.orderBy('n').toArray()) {
        const k = `${e.table}\u0000${e.cle}`;
        const g = groupes.get(k);
        if (!g) groupes.set(k, { table: e.table, cle: e.cle, maj: e.maj, ns: [e.n!] });
        else {
          g.ns.push(e.n!);
          if (e.maj > g.maj) g.maj = e.maj;
        }
      }
      const resultat: { changement: Changement; ns: number[] }[] = [];
      for (const { table, cle, maj, ns } of groupes.values()) {
        const courant = (await db.table(table).get(cle)) as { maj: string } | undefined;
        resultat.push({
          changement: courant ? { table, cle, maj: courant.maj, donnees: courant } : { table, cle, maj, donnees: null },
          ns,
        });
      }
      return resultat;
    });
  }

  /**
   * Applique des versions reçues du serveur, en une transaction, sans rien mettre en file ; renvoie le nombre
   * de changements appliqués. Une version locale au `maj` supérieur ou égal l'emporte, y compris une
   * suppression encore en file. Une opération et ses écritures de même `maj`
   * sont appliquées ou ignorées ensemble, selon l'opération locale. Pas de verrou de période :
   * le serveur l'a déjà appliqué. Seules les clés meta `dateCloture` et `n1:<année>` sont acceptées ; la
   * clôture ne recule ni ne disparaît jamais : une date plus tardive l'emporte quel que soit son `maj`.
   */
  async appliquerDistants(changements: Changement[]): Promise<number> {
    const { db } = this;
    const acceptes = changements.filter((c) => TABLES_DONNEES.includes(c.table)
      && (c.table !== 'meta' || estMetaSynchronisee(c.cle)));
    let appliques = 0;
    await db.transaction('rw', [...TABLES_DONNEES.map((t) => db.table(t)), db.file_sync], async () => {
      // Version locale : l'enregistrement, ou à défaut une suppression en attente d'envoi (son plus grand `maj`).
      const majLocal = async (c: Changement): Promise<string | undefined> => {
        const local = (await db.table(c.table).get(c.cle)) as { maj: string } | undefined;
        if (local) return local.maj;
        const enAttente = await db.file_sync.where('cle').equals(c.cle).filter((e) => e.table === c.table).toArray();
        return enAttente.reduce<string | undefined>((m, e) => (!m || e.maj > m ? e.maj : m), undefined);
      };
      const estPlusRecent = async (c: Changement) => {
        const local = await majLocal(c);
        return !local || c.maj > local;
      };
      const clotureAvance = async (c: Changement) => {
        const valeur = (c.donnees as { valeur?: unknown } | null)?.valeur;
        if (typeof valeur !== 'string') return false;
        const local = await db.meta.get(CLE_CLOTURE);
        if (!local) return true;
        const actuelle = local.valeur as string;
        return valeur > actuelle || (valeur === actuelle && c.maj > local.maj);
      };
      // Décision de chaque opération, prise avant toute écriture : ses écritures la suivent.
      const operations = new Map<string, { maj: string; appliquer: boolean }>();
      for (const c of acceptes) {
        if (c.table === 'operations') operations.set(c.cle, { maj: c.maj, appliquer: await estPlusRecent(c) });
      }
      for (const c of acceptes) {
        this.horloge.observer(c.maj);
        let appliquer: boolean;
        if (c.table === 'operations') appliquer = operations.get(c.cle)!.appliquer;
        else if (c.table === 'ecritures') {
          const local = await db.ecritures.get(c.cle);
          const opId = ((c.donnees as Ecriture | null) ?? local)?.operationId;
          const unite = opId ? operations.get(opId) : undefined;
          appliquer = unite && unite.maj === c.maj ? unite.appliquer : await estPlusRecent(c);
        } else if (c.table === 'meta' && c.cle === CLE_CLOTURE) appliquer = await clotureAvance(c);
        else appliquer = await estPlusRecent(c);
        if (!appliquer) continue;
        const table = db.table(c.table);
        if (c.donnees === null) await table.delete(c.cle);
        // La clé et le `maj` du changement font foi, quel que soit le contenu reçu.
        else await table.put({ ...(c.donnees as object), [table.schema.primKey.keyPath as string]: c.cle, maj: c.maj });
        appliques += 1;
      }
    });
    return appliques;
  }

  /**
   * Changements refusés par le serveur : les versions du serveur (`versions`, `donnees: null` = absente)
   * remplacent les locales quel que soit leur `maj`, et les refus sont ajoutés à la liste `refusSync`.
   * Une écriture refusée avec son opération n'y figure pas à part.
   */
  async appliquerRefus(refus: Refus[], versions: Changement[]): Promise<void> {
    const { db } = this;
    const forcees = versions.filter((v) => TABLES_DONNEES.includes(v.table)
      && (v.table !== 'meta' || estMetaSynchronisee(v.cle)));
    const serveur = new Map(forcees.map((v) => [`${v.table}\u0000${v.cle}`, v.donnees as Record<string, unknown> | null]));
    await db.transaction('rw', [...TABLES_DONNEES.map((t) => db.table(t)), db.file_sync], async () => {
      const operationsRefusees = new Set(refus.filter((r) => r.table === 'operations').map((r) => r.cle));
      const date = new Date().toISOString();
      const nouveaux: RefusEnregistre[] = [];
      for (const r of refus) {
        // Libellé et opération : la version locale avant remplacement, sinon celle du serveur.
        const enregistrement = ((TABLES_DONNEES.includes(r.table) ? await db.table(r.table).get(r.cle) : undefined)
          ?? serveur.get(`${r.table}\u0000${r.cle}`)) as { libelle?: unknown; operationId?: unknown } | null | undefined;
        const opId = enregistrement?.operationId;
        if (r.table === 'ecritures' && typeof opId === 'string' && operationsRefusees.has(opId)) continue;
        const libelle = typeof enregistrement?.libelle === 'string' ? { libelle: enregistrement.libelle } : {};
        nouveaux.push({ table: r.table, cle: r.cle, motif: r.motif, ...libelle, date });
      }

      const cles = new Set(forcees.map((v) => `${v.table}\u0000${v.cle}`));
      for (const v of forcees) {
        this.horloge.observer(v.maj);
        const table = db.table(v.table);
        if (v.donnees === null) {
          await table.delete(v.cle);
          if (v.table === 'operations') {
            const orphelines = await db.ecritures.where('operationId').equals(v.cle).primaryKeys();
            await db.ecritures.bulkDelete(orphelines.filter((id) => !cles.has(`ecritures\u0000${id}`)));
          }
        } else await table.put({ ...(v.donnees as object), [table.schema.primKey.keyPath as string]: v.cle, maj: v.maj });
      }

      if (nouveaux.length > 0) {
        const existants = ((await db.meta.get(CLE_REFUS))?.valeur as RefusEnregistre[] | undefined) ?? [];
        await db.meta.put({ cle: CLE_REFUS, valeur: [...existants, ...nouveaux], maj: this.horloge.suivant() });
      }
    });
  }

  async refusSync(): Promise<RefusEnregistre[]> {
    return (await this.lireMeta<RefusEnregistre[]>(CLE_REFUS)) ?? [];
  }

  async effacerRefus(): Promise<void> {
    await this.db.meta.delete(CLE_REFUS);
  }

  /**
   * Met en file tous les enregistrements synchronisables (premier envoi d'une officine). Une ligne encore
   * au `maj` « défaut » en reçoit un vrai : les réglages du propriétaire l'emportent sur ceux, par défaut,
   * des appareils qui rejoignent l'officine.
   */
  async toutMettreEnFile(): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.parametres, db.comptes, db.categories, db.operations, db.ecritures, db.immobilisations, db.meta, db.file_sync], async () => {
      for (const t of ['parametres', 'comptes', 'categories', 'operations', 'ecritures', 'immobilisations'] as const) {
        await db.table(t).toCollection().modify((l: { maj: string }) => {
          if (l.maj === MAJ_DEFAUT) l.maj = this.horloge.suivant();
        });
      }
      const entrees: EntreeFile[] = [
        ...(await db.parametres.toArray()).map((l) => ({ table: 'parametres' as const, cle: l.id, maj: l.maj })),
        ...(await db.comptes.toArray()).map((l) => ({ table: 'comptes' as const, cle: l.numero, maj: l.maj })),
        ...(await db.categories.toArray()).map((l) => ({ table: 'categories' as const, cle: l.id, maj: l.maj })),
        ...(await db.operations.toArray()).map((l) => ({ table: 'operations' as const, cle: l.id, maj: l.maj })),
        ...(await db.ecritures.toArray()).map((l) => ({ table: 'ecritures' as const, cle: l.id, maj: l.maj })),
        ...(await db.immobilisations.toArray()).map((l) => ({ table: 'immobilisations' as const, cle: l.id, maj: l.maj })),
        ...(await db.meta.toArray()).filter((l) => estMetaSynchronisee(l.cle))
          .map((l) => ({ table: 'meta' as const, cle: l.cle, maj: l.maj })),
      ];
      await db.file_sync.bulkAdd(entrees);
    });
  }

  /**
   * Paramètres courants ; un champ ajouté depuis les plans 1 et 2 (`exercicesClotures`, `exercicesDates`,
   * `identite`) prend sa valeur par défaut, champ par champ pour l'identité (un champ d'identité qui n'est pas du texte devient vide).
   */
  async parametres(): Promise<Stocke<Parametres>> {
    const { id: _id, ...p } = (await this.db.parametres.get('courant'))!;
    return {
      ...p,
      exercicesClotures: Array.isArray(p.exercicesClotures) ? p.exercicesClotures : [],
      exercicesDates: lireExercicesDates(p.exercicesDates),
      identite: lireIdentite(p.identite),
    };
  }

  async enregistrerParametres(p: Parametres): Promise<void> {
    await this.db.transaction('rw', [this.db.parametres, this.db.file_sync], async () => {
      const maj = this.horloge.suivant();
      await this.db.parametres.put({ ...p, id: 'courant', maj });
      await this.enFile('parametres', 'courant', maj);
    });
  }

  comptes(): Promise<Stocke<Compte>[]> { return this.db.comptes.toArray(); }

  async enregistrerCompte(c: Compte): Promise<void> {
    await this.db.transaction('rw', [this.db.comptes, this.db.file_sync], async () => {
      const maj = this.horloge.suivant();
      await this.db.comptes.put({ ...c, maj });
      await this.enFile('comptes', c.numero, maj);
    });
  }

  categories(): Promise<Stocke<Categorie>[]> { return this.db.categories.toArray(); }

  async enregistrerCategorie(c: Categorie): Promise<void> {
    await this.db.transaction('rw', [this.db.categories, this.db.file_sync], async () => {
      const maj = this.horloge.suivant();
      await this.db.categories.put({ ...c, maj });
      await this.enFile('categories', c.id, maj);
    });
  }

  async lireMeta<T>(cle: string): Promise<T | undefined> {
    return (await this.db.meta.get(cle))?.valeur as T | undefined;
  }

  async ecrireMeta(cle: string, valeur: unknown): Promise<void> {
    await this.db.transaction('rw', [this.db.meta, this.db.file_sync], async () => {
      const maj = this.horloge.suivant();
      await this.db.meta.put({ cle, valeur, maj });
      if (estMetaSynchronisee(cle)) await this.enFile('meta', cle, maj);
    });
  }

  /** Chiffres N-1 saisis pour les états de l'exercice `annee` (année de sa fin) ; null si aucun. */
  async lireN1(annee: string): Promise<ChiffresN1 | null> {
    return chiffresN1Valides(await this.lireMeta(PREFIXE_N1 + annee));
  }

  /**
   * Enregistre (et synchronise) les chiffres N-1 de l'exercice `annee`, utilisés quand les écritures de
   * l'exercice précédent ne sont pas dans l'application : codes du référentiel, montants entiers.
   */
  async ecrireN1(annee: string, valeurs: ChiffresN1): Promise<void> {
    if (!/^\d{4}$/.test(annee)) throw new ErreurSaisie(`Année invalide : ${annee}.`);
    verifierChiffresN1(valeurs);
    await this.ecrireMeta(PREFIXE_N1 + annee, { ...valeurs });
  }

  async dateCloture(): Promise<string | null> {
    return ((await this.db.meta.get(CLE_CLOTURE))?.valeur as string | undefined) ?? null;
  }

  /**
   * Verrouille les périodes jusqu'au `jusquAu` compris. Refusé à partir de la fin de l'exercice ouvert : le
   * verrou à cette date est posé par la clôture de l'exercice (sinon elle deviendrait impossible).
   */
  async cloturerPeriode(jusquAu: string): Promise<void> {
    if (lireDate(jusquAu) !== jusquAu) {
      throw new ErreurSaisie('Date de clôture invalide : utilisez une date réelle au format AAAA-MM-JJ.');
    }
    const { db } = this;
    await db.transaction('rw', [db.parametres, db.meta, db.file_sync], async () => {
      const { exercice, exercicesClotures } = await this.parametres();
      const ouvert = !exercicesClotures.includes(anneeExercice(exercice));
      if (jusquAu > exercice.fin || (ouvert && jusquAu === exercice.fin)) {
        throw new ErreurSaisie(`La clôture au ${formaterDate(exercice.fin)} se fait par la clôture de l'exercice (écran Clôture).`);
      }
      await this.verrouiller(jusquAu, this.horloge.suivant());
    });
  }

  /** Pose la date de clôture (jamais en arrière) avec ce `maj` et la met en file ; dans une transaction. */
  private async verrouiller(jusquAu: string, maj: string): Promise<void> {
    const actuelle = await this.dateCloture();
    if (actuelle && jusquAu < actuelle) {
      throw new ErreurSaisie(`Une période clôturée ne peut pas être rouverte (clôture actuelle : ${formaterDate(actuelle)}).`);
    }
    await this.db.meta.put({ cle: CLE_CLOTURE, valeur: jusquAu, maj });
    await this.enFile('meta', CLE_CLOTURE, maj);
  }

  private async verifierPeriode(...dates: string[]): Promise<void> {
    const cloture = await this.dateCloture();
    if (cloture && dates.some((d) => d <= cloture)) {
      throw new ErreurSaisie(`Opération impossible : période clôturée jusqu'au ${formaterDate(cloture)}.`);
    }
  }

  private async ecritureDe(op: Operation): Promise<Ecriture> {
    const [categories, parametres] = await Promise.all([this.categories(), this.parametres()]);
    return genererEcriture(op, { categories, parametres });
  }

  async ajouterOperation(saisie: Omit<Operation, 'id'>): Promise<Stocke<Operation>> {
    const { db } = this;
    return db.transaction('rw', [db.operations, db.ecritures, db.categories, db.parametres, db.meta, db.file_sync], async () => {
      const id = crypto.randomUUID();
      await this.verifierPeriode(saisie.date);
      const ecriture = await this.ecritureDe({ ...saisie, id });
      // L'opération et son écriture partagent le même `maj` : elles voyagent ensemble.
      const maj = this.horloge.suivant();
      const op = { ...saisie, id, maj };
      await db.operations.add(op);
      await db.ecritures.add({ ...ecriture, maj });
      await this.enFile('operations', op.id, maj);
      await this.enFile('ecritures', ecriture.id, maj);
      return op;
    });
  }

  async modifierOperation(op: Operation): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.operations, db.ecritures, db.categories, db.parametres, db.meta, db.file_sync], async () => {
      const ancienne = await db.operations.get(op.id);
      if (!ancienne) throw new ErreurSaisie('Opération introuvable.');
      await this.verifierPeriode(ancienne.date, op.date);
      const nouvelle = await this.ecritureDe(op); // valide aussi la saisie (tiers obligatoire, etc.)
      const existantes = await db.ecritures.where('operationId').equals(op.id).toArray();
      // Seuls libellé ou tiers changent : on garde les lignes d'origine (TVA de l'époque), libellé mis à jour.
      const base = memeImputation(ancienne, op) && existantes.length === 1
        ? { ...existantes[0], libelle: op.libelle }
        : nouvelle;
      const maj = this.horloge.suivant();
      // Identifiant d'écriture stable : un seul enregistrement par opération, côté serveur aussi.
      const ecriture = { ...base, id: existantes[0]?.id ?? base.id, maj };
      for (const e of existantes.filter((e) => e.id !== ecriture.id)) {
        await db.ecritures.delete(e.id);
        await this.enFile('ecritures', e.id, maj);
      }
      await db.operations.put({ ...op, maj });
      await db.ecritures.put(ecriture);
      await this.enFile('operations', op.id, maj);
      await this.enFile('ecritures', ecriture.id, maj);
    });
  }

  async supprimerOperation(id: string): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.operations, db.ecritures, db.meta, db.file_sync], async () => {
      const op = await db.operations.get(id);
      if (!op) return;
      await this.verifierPeriode(op.date);
      const maj = this.horloge.suivant();
      for (const e of await db.ecritures.where('operationId').equals(id).toArray()) {
        await db.ecritures.delete(e.id);
        await this.enFile('ecritures', e.id, maj);
      }
      await db.operations.delete(id);
      await this.enFile('operations', id, maj);
    });
  }

  async operations(filtre: { du?: string; au?: string; type?: TypeOperation } = {}): Promise<Stocke<Operation>[]> {
    const { du, au, type } = filtre;
    const liste = await this.db.operations.toArray();
    return liste
      .filter((o) => (!du || o.date >= du) && (!au || o.date <= au) && (!type || o.type === type))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  /**
   * Écriture d'opérations diverses saisie à la main (journal OD, sans opération). Refusée si elle est
   * déséquilibrée, a moins de 2 lignes, cite un compte inconnu, un montant non entier ou négatif, une ligne
   * à la fois au débit et au crédit, ou tombe dans une période clôturée.
   */
  async ajouterEcritureManuelle(e: { date: string; libelle: string; lignes: LigneEcriture[]; journal?: 'OD' }): Promise<Ecriture> {
    const libelle = e.libelle.trim();
    if (!libelle) throw new ErreurSaisie("Indiquez le libellé de l'écriture.");
    if (lireDate(e.date) !== e.date) throw new ErreurSaisie('Date invalide : utilisez une date réelle au format AAAA-MM-JJ.');
    if (e.lignes.length < 2) throw new ErreurSaisie("Une écriture comporte au moins deux lignes.");
    for (const l of e.lignes) {
      if (!Number.isSafeInteger(l.debit) || !Number.isSafeInteger(l.credit) || l.debit < 0 || l.credit < 0) {
        throw new ErreurSaisie('Les montants doivent être des entiers positifs ou nuls.');
      }
      if (l.debit > 0 && l.credit > 0) throw new ErreurSaisie('Une ligne ne peut pas être à la fois au débit et au crédit.');
      if (l.debit === 0 && l.credit === 0) throw new ErreurSaisie('Chaque ligne doit comporter un montant au débit ou au crédit.');
    }
    const ecriture: Ecriture = {
      id: crypto.randomUUID(), operationId: null, journal: 'OD', date: e.date, libelle,
      lignes: e.lignes.map((l) => ({ compte: l.compte, debit: l.debit, credit: l.credit })),
    };
    if (!estEquilibree(ecriture)) throw new ErreurSaisie('Écriture déséquilibrée : débit et crédit diffèrent.');
    const { db } = this;
    await db.transaction('rw', [db.ecritures, db.comptes, db.meta, db.file_sync], async () => {
      for (const l of ecriture.lignes) {
        if (!(await db.comptes.get(l.compte))) throw new ErreurSaisie(`Compte inconnu : ${l.compte}.`);
      }
      await this.verifierPeriode(ecriture.date);
      const maj = this.horloge.suivant();
      await db.ecritures.add({ ...ecriture, maj });
      await this.enFile('ecritures', ecriture.id, maj);
    });
    return ecriture;
  }

  /** Supprime une écriture manuelle ; refusée pour une écriture liée à une opération, d'ouverture, d'acquisition ou clôturée. */
  async supprimerEcritureManuelle(id: string): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.ecritures, db.meta, db.file_sync], async () => {
      const e = await db.ecritures.get(id);
      if (!e) throw new ErreurSaisie('Écriture introuvable.');
      if (e.operationId !== null || e.journal !== 'OD' || id.startsWith('acq-') || id.startsWith(ID_OUVERTURE)) {
        throw new ErreurSaisie("Cette écriture est générée automatiquement : elle ne peut pas être supprimée ici.");
      }
      await this.verifierPeriode(e.date);
      const maj = this.horloge.suivant();
      await db.ecritures.delete(id);
      await this.enFile('ecritures', id, maj);
    });
  }

  ecritures(): Promise<Stocke<Ecriture>[]> { return this.db.ecritures.toArray(); }

  immobilisations(): Promise<Stocke<Immobilisation>[]> { return this.db.immobilisations.toArray(); }

  /**
   * Ajoute ou modifie un bien du registre. Avec `acquisition` (bien acquis dans l'exercice ouvert), son écriture
   * OD d'acquisition `acq-<id>` est générée : débit du compte du bien, crédit du compte du mode de paiement ou du
   * 481 si `aCredit`. Sans `acquisition`, une écriture d'acquisition existante suit le bien (même contrepartie).
   * L'écriture n'est réécrite que si sa date ou ses lignes changent, et jamais dans une période clôturée.
   * Bien et écriture partagent le même `maj` et sont mis en file ensemble.
   */
  async enregistrerImmobilisation(i: Immobilisation, acquisition?: { modeId?: string; aCredit?: boolean }): Promise<void> {
    const { maj: _maj, ...bien } = i;
    verifierImmobilisation(bien);
    const { db } = this;
    await db.transaction('rw', [db.immobilisations, db.ecritures, db.parametres, db.meta, db.file_sync], async () => {
      const existante = await db.ecritures.get(idEcritureAcquisition(bien.id));
      let ecriture: Ecriture | undefined;
      if (acquisition) {
        const parametres = await this.parametres();
        const { debut, fin } = parametres.exercice;
        if (bien.dateAcquisition < debut || bien.dateAcquisition > fin) {
          throw new ErreurSaisie(`L'écriture d'acquisition n'est possible que pour un bien acquis dans l'exercice ouvert (${formaterDate(debut)} – ${formaterDate(fin)}).`);
        }
        ecriture = ecritureAcquisition(bien, Depot.contrepartieAcquisition(acquisition, parametres));
      } else if (existante) {
        const contrepartie = existante.lignes.find((l) => l.credit > 0)?.compte ?? COMPTE_FOURNISSEURS_INVESTISSEMENT;
        ecriture = ecritureAcquisition(bien, contrepartie);
      }
      if (ecriture && existante && existante.date === ecriture.date
        && JSON.stringify(existante.lignes) === JSON.stringify(ecriture.lignes)) {
        ecriture = undefined; // inchangée : ni réécrite, ni bloquée par une clôture
      }
      if (ecriture) await this.verifierPeriode(ecriture.date, ...(existante ? [existante.date] : []));
      const maj = this.horloge.suivant();
      await db.immobilisations.put({ ...bien, maj });
      await this.enFile('immobilisations', bien.id, maj);
      if (ecriture) {
        await db.ecritures.put({ ...ecriture, maj });
        await this.enFile('ecritures', ecriture.id, maj);
      }
    });
  }

  private static contrepartieAcquisition(acquisition: { modeId?: string; aCredit?: boolean }, p: Parametres): string {
    if (acquisition.aCredit) return COMPTE_FOURNISSEURS_INVESTISSEMENT;
    if (!acquisition.modeId) {
      throw new ErreurSaisie('Indiquez le mode de paiement de l\'acquisition, ou précisez qu\'elle est à crédit.');
    }
    const mode = p.modesPaiement.find((m) => m.id === acquisition.modeId);
    if (!mode) throw new ErreurSaisie(`Le mode de paiement « ${acquisition.modeId} » est inconnu.`);
    return mode.compte;
  }

  async enregistrerOuverture(soldes: SoldeOuverture[], date: string): Promise<{ ecart: Montant }> {
    const { ecriture, ecart } = ecritureOuverture(soldes, date);
    const { db } = this;
    await db.transaction('rw', [db.ecritures, db.meta, db.file_sync], async () => {
      const anciennes = await db.ecritures.where('journal').equals('AN').toArray();
      if (anciennes.some((e) => e.id.startsWith('an-'))) {
        throw new ErreurSaisie("Un exercice a déjà été clôturé : les à-nouveaux viennent de la clôture, le bilan d'ouverture ne se saisit plus.");
      }
      await this.verifierPeriode(date, ...anciennes.map((e) => e.date));
      const maj = this.horloge.suivant();
      // Identifiant fixe : deux appareils qui saisissent l'ouverture modifient la même écriture.
      for (const e of anciennes.filter((e) => e.id !== ecriture.id)) {
        await db.ecritures.delete(e.id);
        await this.enFile('ecritures', e.id, maj);
      }
      await db.ecritures.put({ ...ecriture, maj });
      await this.enFile('ecritures', ecriture.id, maj);
    });
    return { ecart };
  }

  /** Écritures de clôture proposées pour l'exercice ouvert, sans rien écrire. */
  async proposition(stockFinal: Montant): Promise<PropositionCloture> {
    const [ecritures, comptes, immobilisations, parametres] = await Promise.all([
      this.ecritures(), this.comptes(), this.immobilisations(), this.parametres(),
    ]);
    return proposerCloture(ecritures, comptes, immobilisations, parametres.exercice, stockFinal);
  }

  /**
   * Clôture l'exercice ouvert, en une transaction (rien n'est écrit en cas d'erreur), tout étant mis en file
   * avec un seul `maj` (un autre appareil reçoit ou écarte la clôture d'un bloc) : écritures de clôture au `fin`
   * (variation de stock, dotations), verrou de la période jusqu'au `fin`, à-nouveaux `an-<année suivante>`
   * (classes 1 à 5 et résultat : 104 pour une entreprise individuelle, 131 bénéfice / 139 perte pour une
   * société, sauf `compteResultat`), puis exercice suivant, exercice ajouté à `exercicesClotures` et ses dates
   * à `exercicesDates`.
   * En ligne, refusée tant que des modifications restent à envoyer ou des refus à voir.
   */
  async cloturerExercice(stockFinal: Montant | null, options: { compteResultat?: string } = {}): Promise<{ resultat: Montant }> {
    const { db } = this;
    return db.transaction('rw', [db.parametres, db.comptes, db.ecritures, db.immobilisations, db.meta, db.file_sync], async () => {
      const parametres = await this.parametres();
      const { exercice } = parametres;
      if (stockFinal === null) {
        throw new ErreurSaisie(`Saisissez la valeur du stock au ${formaterDate(exercice.fin).slice(0, 5)} (0 si aucun stock).`);
      }
      const annee = anneeExercice(exercice);
      if (parametres.exercicesClotures.includes(annee)) throw new ErreurSaisie(`L'exercice ${annee} est déjà clôturé.`);
      if (await db.meta.get(CLE_OFFICINE)
        && ((await db.file_sync.count()) > 0 || (await this.refusSync()).length > 0)) {
        throw new ErreurSaisie("Synchronisez d'abord : des modifications ne sont pas encore envoyées ou ont été refusées.");
      }
      await this.verifierPeriode(exercice.fin);

      const [ecritures, comptes, immobilisations] = await Promise.all([this.ecritures(), this.comptes(), this.immobilisations()]);
      const anterieures = ecrituresAnterieures(ecritures, exercice);
      if (anterieures.length > 0) {
        const liste = anterieures.slice(0, 5).map((e) => `${formaterDate(e.date)} ${e.libelle}`).join(' ; ');
        throw new ErreurSaisie(`Écritures antérieures au début de l'exercice : ${liste}${anterieures.length > 5 ? ' ; …' : ''}.`);
      }
      const proposition = proposerCloture(ecritures, comptes, immobilisations, exercice, stockFinal);
      const comptesACreer: Compte[] = [...proposition.comptesACreer];

      const benefice = proposition.resultatApres >= 0;
      const parDefaut = parametres.forme === 'entreprise_individuelle' ? '104' : benefice ? '131' : '139';
      const compteResultat = options.compteResultat ?? parDefaut;
      if (!compteResultat.startsWith('1')) {
        throw new ErreurSaisie(`Le compte de résultat doit être un compte de classe 1 (reçu : ${compteResultat}).`);
      }
      if (!comptes.some((c) => c.numero === compteResultat)) {
        if (compteResultat !== parDefaut) throw new ErreurSaisie(`Compte inconnu : ${compteResultat}.`);
        if (proposition.resultatApres !== 0) comptesACreer.push({ numero: compteResultat, libelle: LIBELLES_RESULTAT[compteResultat], classe: 1 });
      }

      const suivant = exerciceSuivant(exercice);
      const idAN = idANouveaux(anneeExercice(suivant));
      for (const id of [...proposition.ecritures.map((e) => e.id), idAN]) {
        if (await db.ecritures.get(id)) throw new ErreurSaisie(`L'écriture ${id} existe déjà : la clôture de ${annee} a peut-être été faite sur un autre appareil.`);
      }

      const maj = this.horloge.suivant();
      // 1. Comptes manquants et écritures de clôture, datées du `fin` encore ouvert.
      for (const c of comptesACreer) {
        await db.comptes.put({ ...c, maj });
        await this.enFile('comptes', c.numero, maj);
      }
      for (const e of proposition.ecritures) {
        await db.ecritures.add({ ...e, maj });
        await this.enFile('ecritures', e.id, maj);
      }
      // 2. Verrou de la période (meta synchronisée).
      await this.verrouiller(exercice.fin, maj);
      // 3. À-nouveaux de l'exercice suivant, calculés après les écritures de clôture.
      const { ecriture: an, resultat } = ecritureANouveaux([...ecritures, ...proposition.ecritures], exercice, compteResultat);
      if (an) {
        await db.ecritures.add({ ...an, maj });
        await this.enFile('ecritures', an.id, maj);
      }
      // 4. Exercice suivant.
      const { maj: _maj, ...p } = parametres;
      await db.parametres.put({
        ...p, exercice: suivant, exercicesClotures: [...p.exercicesClotures, annee],
        exercicesDates: { ...p.exercicesDates, [annee]: { debut: exercice.debut, fin: exercice.fin } }, id: 'courant', maj,
      });
      await this.enFile('parametres', 'courant', maj);
      return { resultat };
    });
  }

  async empreintesImport(): Promise<Set<string>> {
    const ops = await this.db.operations.toArray();
    return new Set(ops.map((o) => o.empreinteImport).filter((e): e is string => !!e));
  }

  /** Dépôt « non vide » : au moins une opération, écriture ou immobilisation (les valeurs par défaut ne comptent pas). */
  async estVide(): Promise<boolean> {
    const { db } = this;
    return (await db.operations.count()) === 0 && (await db.ecritures.count()) === 0
      && (await db.immobilisations.count()) === 0;
  }

  /** Contenu brut de toutes les tables (`maj` compris, file d'envoi exclue), pour la sauvegarde. */
  async exporterTout(): Promise<DonneesDepot> {
    const { db } = this;
    return db.transaction('r', [db.parametres, db.comptes, db.categories, db.operations, db.ecritures, db.immobilisations, db.meta], async () => ({
      parametres: await db.parametres.toArray(),
      comptes: await db.comptes.toArray(),
      categories: await db.categories.toArray(),
      operations: await db.operations.toArray(),
      ecritures: await db.ecritures.toArray(),
      immobilisations: await db.immobilisations.toArray(),
      meta: await db.meta.toArray(),
    }));
  }

  /** Refuse une restauration sur un appareil rattaché à une officine en ligne. */
  async verifierHorsOfficine(): Promise<void> {
    if (await this.db.meta.get(CLE_OFFICINE)) {
      throw new ErreurSaisie('Détachez d\'abord cet appareil de l\'officine pour restaurer une sauvegarde.');
    }
  }

  /**
   * Remplace tout le contenu (ids et `maj` conservés) en une seule transaction. Refuse un dépôt non vide
   * ou rattaché à une officine.
   * Rien n'est mis en file ; les clés propres à l'appareil (identifiant, synchronisation) restent celles d'ici.
   */
  async importerTout(d: DonneesImportees): Promise<void> {
    const { db } = this;
    // Une sauvegarde du plan 1 n'a pas de `maj` : on en pose un, comme la migration.
    const avecMaj = <T extends { maj?: string }>(l: T[]) => l.map((r) => {
      if (r.maj) this.horloge.observer(r.maj);
      return { ...r, maj: r.maj ?? this.horloge.suivant() };
    });
    await db.transaction('rw', [db.parametres, db.comptes, db.categories, db.operations, db.ecritures, db.immobilisations, db.meta], async () => {
      await this.verifierHorsOfficine();
      if (!(await this.estVide())) throw new ErreurSaisie('Restauration impossible : le dépôt est non vide.');
      const locales = (await db.meta.toArray()).filter((m) => CLES_APPAREIL.has(m.cle));
      await Promise.all([db.parametres.clear(), db.comptes.clear(), db.categories.clear(), db.meta.clear()]);
      await db.parametres.bulkPut(avecMaj(d.parametres));
      await db.comptes.bulkPut(avecMaj(d.comptes));
      await db.categories.bulkPut(avecMaj(d.categories));
      await db.operations.bulkPut(avecMaj(d.operations));
      await db.ecritures.bulkPut(avecMaj(d.ecritures));
      await db.immobilisations.bulkPut(avecMaj(d.immobilisations));
      await db.meta.bulkPut([...avecMaj(d.meta.filter((m) => !CLES_APPAREIL.has(m.cle))), ...locales]);
    });
  }
}

export interface DonneesDepot {
  parametres: LigneParametres[];
  comptes: Stocke<Compte>[];
  categories: Stocke<Categorie>[];
  operations: Stocke<Operation>[];
  ecritures: Stocke<Ecriture>[];
  immobilisations: Stocke<Immobilisation>[];
  meta: Meta[];
}

/** Contenu restaurable : `maj` peut manquer (sauvegarde antérieure à la synchronisation). */
export type DonneesImportees = {
  [T in keyof DonneesDepot]: (Omit<DonneesDepot[T][number], 'maj'> & { maj?: string })[];
};
