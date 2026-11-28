import type { NomTable } from './horloge';

/** Une version d'un enregistrement ; `donnees: null` = suppression. */
export interface Changement {
  table: NomTable;
  cle: string;
  maj: string;
  donnees: unknown | null;
}

/**
 * Serveur distant. Règle : un changement n'écrase la version stockée que si
 * son `maj` est strictement supérieur ; sinon il est ignoré sans erreur.
 * Chaque version acceptée reçoit un numéro de séquence croissant.
 */
export interface ServeurDistant {
  envoyer(officineId: string, changements: Changement[]): Promise<void>;
  recevoir(
    officineId: string,
    curseur: number | null,
    limite: number,
  ): Promise<{ changements: Changement[]; curseur: number | null }>;
}
