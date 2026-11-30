/** Tables locales synchronisables. */
export type NomTable = 'parametres' | 'comptes' | 'categories' | 'operations' | 'ecritures' | 'immobilisations' | 'meta';

/** Entrée de la file d'envoi : l'enregistrement (table, clé) a changé à `maj`. Absent à l'envoi = supprimé. */
export interface EntreeFile { n?: number; table: NomTable; cle: string; maj: string }

/** `maj` des valeurs par défaut : plus petit que tout horodatage réel, toute vraie version l'emporte. */
export const MAJ_DEFAUT = '000000000000000-0000-defaut';

const COMPTEUR_MAX = 9999;

/**
 * Horloge logique hybride : `maj` = `ms(15)-compteur(4)-appareil`, comparé par ordre de chaîne.
 * Ne recule jamais et dépasse tout `maj` observé, même si l'horloge système de l'appareil est en retard.
 */
export class Horloge {
  private ms = 0;
  private compteur = -1;

  constructor(private readonly appareilId: string, private readonly maintenant: () => number = Date.now) {}

  suivant(): string {
    const t = Math.floor(this.maintenant());
    if (t > this.ms) {
      this.ms = t;
      this.compteur = 0;
    } else if (this.compteur < COMPTEUR_MAX) {
      this.compteur += 1;
    } else {
      this.ms += 1;
      this.compteur = 0;
    }
    return `${this.ms.toString().padStart(15, '0')}-${this.compteur.toString().padStart(4, '0')}-${this.appareilId}`;
  }

  observer(maj: string): void {
    const [ms, compteur] = maj.split('-', 2).map(Number);
    if (!Number.isFinite(ms) || !Number.isFinite(compteur)) return;
    if (ms > this.ms || (ms === this.ms && compteur > this.compteur)) {
      this.ms = ms;
      this.compteur = compteur;
    }
  }
}
