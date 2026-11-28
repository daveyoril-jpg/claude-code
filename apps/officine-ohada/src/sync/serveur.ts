import type { NomTable } from './horloge';

/** Une version d'un enregistrement ; `donnees: null` = suppression. */
export interface Changement {
  table: NomTable;
  cle: string;
  maj: string;
  donnees: unknown | null;
}

export type MotifRefus = 'periode_cloturee' | 'role_insuffisant' | 'changement_invalide';

/** Changement refusé par le serveur : il n'a pas été écrit. */
export interface Refus {
  table: NomTable;
  cle: string;
  motif: MotifRefus;
}

export interface CleEnregistrement {
  table: NomTable;
  cle: string;
}

/**
 * Serveur distant. Règle : un changement n'écrase la version stockée que si
 * son `maj` est strictement supérieur ; sinon il est ignoré sans refus.
 * Chaque version acceptée reçoit un numéro de séquence croissant.
 * `envoyer` écrit les changements acceptés et renvoie les refusés ; une opération
 * et ses écritures du même lot sont refusées ensemble.
 */
export interface ServeurDistant {
  envoyer(officineId: string, changements: Changement[]): Promise<Refus[]>;
  recevoir(
    officineId: string,
    curseur: number | null,
    limite: number,
  ): Promise<{ changements: Changement[]; curseur: number | null }>;
  /** Versions stockées des clés demandées, dans le même ordre ; absente = `donnees: null`, `maj` MAJ_DEFAUT. */
  lire(officineId: string, cles: CleEnregistrement[]): Promise<Changement[]>;
}
