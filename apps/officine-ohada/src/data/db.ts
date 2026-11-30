import Dexie, { type EntityTable, type Transaction } from 'dexie';
import type { Categorie, Compte, Ecriture, Immobilisation, Operation, Parametres } from '../domain/types';
import { Horloge, type EntreeFile, type NomTable } from '../sync/horloge';

/** Un enregistrement stocké porte son horodatage logique de dernière modification. */
export type Stocke<T> = T & { maj: string };

export type Meta = Stocke<{ cle: string; valeur: unknown }>;
export type LigneParametres = Stocke<Parametres & { id: 'courant' }>;

export const TABLES_DONNEES: NomTable[] = ['parametres', 'comptes', 'categories', 'operations', 'ecritures', 'immobilisations', 'meta'];
/** Tables du plan 1, les seules que la migration vers la version 2 connaît. */
const TABLES_PLAN1 = ['parametres', 'comptes', 'categories', 'operations', 'ecritures', 'meta'] as const;
export const CLE_APPAREIL = 'appareilId';

export class BaseOfficine extends Dexie {
  parametres!: EntityTable<LigneParametres, 'id'>;
  comptes!: EntityTable<Stocke<Compte>, 'numero'>;
  categories!: EntityTable<Stocke<Categorie>, 'id'>;
  operations!: EntityTable<Stocke<Operation>, 'id'>;
  ecritures!: EntityTable<Stocke<Ecriture>, 'id'>;
  immobilisations!: EntityTable<Stocke<Immobilisation>, 'id'>;
  meta!: EntityTable<Meta, 'cle'>;
  file_sync!: EntityTable<EntreeFile, 'n'>;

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
    this.version(2).stores({ file_sync: '++n, table, cle' }).upgrade(poserMaj);
    this.version(3).stores({ immobilisations: 'id' });
  }
}

/** Migration du plan 1 : crée l'identifiant d'appareil et pose `maj` sur toutes les lignes existantes. */
async function poserMaj(tx: Transaction): Promise<void> {
  const meta = tx.table('meta');
  let appareil = (await meta.get(CLE_APPAREIL))?.valeur as string | undefined;
  if (!appareil) {
    appareil = crypto.randomUUID();
    await meta.put({ cle: CLE_APPAREIL, valeur: appareil });
  }
  const horloge = new Horloge(appareil);
  for (const t of TABLES_PLAN1) {
    await tx.table(t).toCollection().modify((ligne: { maj?: string }) => {
      if (!ligne.maj) ligne.maj = horloge.suivant();
    });
  }
}
