import { ErreurSaisie } from './ecritures';
import type { Montant } from './montant';
import { RUBRIQUES, RUBRIQUES_TFT } from '../etats/referentiel';

/**
 * Validation des chiffres N-1 saisis à la main (meta synchronisée `n1:<année>`), utilisée par le dépôt.
 * Le référentiel des rubriques est un module de données sans dépendance.
 */

/** Chiffres N-1 saisis, par code de rubrique. */
export type ChiffresN1 = Record<string, Montant>;

/** Codes de rubrique admis pour une saisie N-1 (ceux du référentiel, tableau des flux de trésorerie compris). */
const CODES_N1 = new Set([...RUBRIQUES, ...RUBRIQUES_TFT].map((r) => r.code));

/** Vérifie des chiffres N-1 saisis : codes du référentiel, montants entiers (positifs ou négatifs). */
export function verifierChiffresN1(valeurs: unknown): asserts valeurs is ChiffresN1 {
  if (typeof valeurs !== 'object' || valeurs === null || Array.isArray(valeurs)) {
    throw new ErreurSaisie('Chiffres N-1 invalides.');
  }
  for (const [code, montant] of Object.entries(valeurs)) {
    if (!CODES_N1.has(code)) throw new ErreurSaisie(`Rubrique inconnue : ${code}.`);
    if (typeof montant !== 'number' || !Number.isSafeInteger(montant)) {
      throw new ErreurSaisie(`Le montant de la rubrique ${code} doit être un nombre entier.`);
    }
  }
}

/** Garde les seules entrées valides d'une valeur stockée (reçue d'un autre appareil) ; null si ce n'est pas un objet. */
export function chiffresN1Valides(valeur: unknown): ChiffresN1 | null {
  if (typeof valeur !== 'object' || valeur === null || Array.isArray(valeur)) return null;
  return Object.fromEntries(Object.entries(valeur)
    .filter(([code, m]) => CODES_N1.has(code) && typeof m === 'number' && Number.isSafeInteger(m)));
}
