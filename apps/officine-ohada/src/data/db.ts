import Dexie, { type EntityTable } from 'dexie';
import type { Categorie, Compte, Ecriture, Operation, Parametres } from '../domain/types';

export type Meta = { cle: string; valeur: unknown };
export type LigneParametres = Parametres & { id: 'courant' };

export class BaseOfficine extends Dexie {
  parametres!: EntityTable<LigneParametres, 'id'>;
  comptes!: EntityTable<Compte, 'numero'>;
  categories!: EntityTable<Categorie, 'id'>;
  operations!: EntityTable<Operation, 'id'>;
  ecritures!: EntityTable<Ecriture, 'id'>;
  meta!: EntityTable<Meta, 'cle'>;

  constructor(nom: string) {
    super(nom);
    this.version(1).stores({
      parametres: 'id',
      comptes: 'numero',
      categories: 'id',
      operations: 'id, date, type',
      ecritures: 'id, operationId, journal, date',
      meta: 'cle',
    });
  }
}
