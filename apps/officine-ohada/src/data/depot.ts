import { BaseOfficine, type LigneParametres, type Meta } from './db';
import { ErreurSaisie, genererEcriture, memeImputation } from '../domain/ecritures';
import { categoriesParDefaut } from '../domain/categories';
import { ecritureOuverture, type SoldeOuverture } from '../domain/ouverture';
import { formaterDate, lireDate, type Montant } from '../domain/montant';
import { parametresParDefaut } from '../domain/parametres';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Categorie, Compte, Ecriture, Operation, Parametres, TypeOperation } from '../domain/types';

const CLE_CLOTURE = 'dateCloture';
const CLE_INITIALISE = 'initialise';

export class Depot {
  private constructor(private readonly db: BaseOfficine) {}

  static async ouvrir(nom = 'officine-ohada'): Promise<Depot> {
    const db = new BaseOfficine(nom);
    await db.open();
    await db.transaction('rw', [db.parametres, db.comptes, db.categories, db.meta], async () => {
      if (await db.meta.get(CLE_INITIALISE)) return;
      await db.parametres.put({ ...parametresParDefaut(new Date().getFullYear()), id: 'courant' });
      await db.comptes.bulkPut(planComptableParDefaut());
      await db.categories.bulkPut(categoriesParDefaut());
      await db.meta.put({ cle: CLE_INITIALISE, valeur: true });
    });
    return new Depot(db);
  }

  async parametres(): Promise<Parametres> {
    const { id: _id, ...p } = (await this.db.parametres.get('courant'))!;
    return p;
  }

  async enregistrerParametres(p: Parametres): Promise<void> {
    await this.db.parametres.put({ ...p, id: 'courant' });
  }

  comptes(): Promise<Compte[]> { return this.db.comptes.toArray(); }
  async enregistrerCompte(c: Compte): Promise<void> { await this.db.comptes.put(c); }
  categories(): Promise<Categorie[]> { return this.db.categories.toArray(); }
  async enregistrerCategorie(c: Categorie): Promise<void> { await this.db.categories.put(c); }

  async lireMeta<T>(cle: string): Promise<T | undefined> {
    return (await this.db.meta.get(cle))?.valeur as T | undefined;
  }

  async ecrireMeta(cle: string, valeur: unknown): Promise<void> {
    await this.db.meta.put({ cle, valeur });
  }

  async dateCloture(): Promise<string | null> {
    return ((await this.db.meta.get(CLE_CLOTURE))?.valeur as string | undefined) ?? null;
  }

  async cloturerPeriode(jusquAu: string): Promise<void> {
    if (lireDate(jusquAu) !== jusquAu) {
      throw new ErreurSaisie('Date de clôture invalide : utilisez une date réelle au format AAAA-MM-JJ.');
    }
    await this.db.transaction('rw', this.db.meta, async () => {
      const actuelle = await this.dateCloture();
      if (actuelle && jusquAu < actuelle) {
        throw new ErreurSaisie(`Une période clôturée ne peut pas être rouverte (clôture actuelle : ${formaterDate(actuelle)}).`);
      }
      await this.db.meta.put({ cle: CLE_CLOTURE, valeur: jusquAu });
    });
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

  async ajouterOperation(saisie: Omit<Operation, 'id'>): Promise<Operation> {
    const op: Operation = { ...saisie, id: crypto.randomUUID() };
    return this.db.transaction('rw', [this.db.operations, this.db.ecritures, this.db.categories, this.db.parametres, this.db.meta], async () => {
      await this.verifierPeriode(op.date);
      const ecriture = await this.ecritureDe(op);
      await this.db.operations.add(op);
      await this.db.ecritures.add(ecriture);
      return op;
    });
  }

  async modifierOperation(op: Operation): Promise<void> {
    await this.db.transaction('rw', [this.db.operations, this.db.ecritures, this.db.categories, this.db.parametres, this.db.meta], async () => {
      const ancienne = await this.db.operations.get(op.id);
      if (!ancienne) throw new ErreurSaisie('Opération introuvable.');
      await this.verifierPeriode(ancienne.date, op.date);
      const nouvelle = await this.ecritureDe(op); // valide aussi la saisie (tiers obligatoire, etc.)
      const existantes = await this.db.ecritures.where('operationId').equals(op.id).toArray();
      // Seuls libellé ou tiers changent : on garde les lignes d'origine (TVA de l'époque), libellé mis à jour.
      const ecriture = memeImputation(ancienne, op) && existantes.length === 1
        ? { ...existantes[0], libelle: op.libelle }
        : nouvelle;
      await this.db.ecritures.where('operationId').equals(op.id).delete();
      await this.db.operations.put(op);
      await this.db.ecritures.add(ecriture);
    });
  }

  async supprimerOperation(id: string): Promise<void> {
    await this.db.transaction('rw', [this.db.operations, this.db.ecritures, this.db.meta], async () => {
      const op = await this.db.operations.get(id);
      if (!op) return;
      await this.verifierPeriode(op.date);
      await this.db.ecritures.where('operationId').equals(id).delete();
      await this.db.operations.delete(id);
    });
  }

  async operations(filtre: { du?: string; au?: string; type?: TypeOperation } = {}): Promise<Operation[]> {
    const { du, au, type } = filtre;
    const liste = await this.db.operations.toArray();
    return liste
      .filter((o) => (!du || o.date >= du) && (!au || o.date <= au) && (!type || o.type === type))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  ecritures(): Promise<Ecriture[]> { return this.db.ecritures.toArray(); }

  async enregistrerOuverture(soldes: SoldeOuverture[], date: string): Promise<{ ecart: Montant }> {
    const { ecriture, ecart } = ecritureOuverture(soldes, date);
    await this.db.transaction('rw', [this.db.ecritures, this.db.meta], async () => {
      const anciennes = await this.db.ecritures.where('journal').equals('AN').toArray();
      await this.verifierPeriode(date, ...anciennes.map((e) => e.date));
      await this.db.ecritures.where('journal').equals('AN').delete();
      await this.db.ecritures.add(ecriture);
    });
    return { ecart };
  }

  async empreintesImport(): Promise<Set<string>> {
    const ops = await this.db.operations.toArray();
    return new Set(ops.map((o) => o.empreinteImport).filter((e): e is string => !!e));
  }

  /** Dépôt « non vide » : au moins une opération ou une écriture (les valeurs par défaut ne comptent pas). */
  async estVide(): Promise<boolean> {
    return (await this.db.operations.count()) === 0 && (await this.db.ecritures.count()) === 0;
  }

  /** Contenu brut de toutes les tables, pour la sauvegarde. */
  async exporterTout(): Promise<DonneesDepot> {
    const { db } = this;
    return db.transaction('r', [db.parametres, db.comptes, db.categories, db.operations, db.ecritures, db.meta], async () => ({
      parametres: await db.parametres.toArray(),
      comptes: await db.comptes.toArray(),
      categories: await db.categories.toArray(),
      operations: await db.operations.toArray(),
      ecritures: await db.ecritures.toArray(),
      meta: await db.meta.toArray(),
    }));
  }

  /** Remplace tout le contenu (ids conservés) en une seule transaction. Refuse un dépôt non vide. */
  async importerTout(d: DonneesDepot): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.parametres, db.comptes, db.categories, db.operations, db.ecritures, db.meta], async () => {
      if (!(await this.estVide())) throw new ErreurSaisie('Restauration impossible : le dépôt est non vide.');
      await Promise.all([db.parametres.clear(), db.comptes.clear(), db.categories.clear(), db.meta.clear()]);
      await db.parametres.bulkPut(d.parametres);
      await db.comptes.bulkPut(d.comptes);
      await db.categories.bulkPut(d.categories);
      await db.operations.bulkPut(d.operations);
      await db.ecritures.bulkPut(d.ecritures);
      await db.meta.bulkPut(d.meta);
    });
  }
}

export interface DonneesDepot {
  parametres: LigneParametres[];
  comptes: Compte[];
  categories: Categorie[];
  operations: Operation[];
  ecritures: Ecriture[];
  meta: Meta[];
}
