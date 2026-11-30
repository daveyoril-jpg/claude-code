import type { Exercice } from '../domain/cloture';
import { ErreurSaisie } from '../domain/ecritures';
import type { Montant } from '../domain/montant';
import { RUBRIQUES, type Etat, type Rubrique } from './referentiel';

/**
 * Chiffres N-1 : exercice précédent et chiffres saisis à la main (premier exercice seulement, quand les
 * écritures de l'exercice précédent ne sont pas dans l'application).
 */

const JOUR_MS = 86_400_000;

/** Exercice d'un an qui finit la veille du début de `e`. */
export function exercicePrecedent(e: Exercice): Exercice {
  const debutN = Date.parse(`${e.debut}T00:00:00Z`);
  const debut = new Date(debutN);
  debut.setUTCFullYear(debut.getUTCFullYear() - 1);
  return { debut: debut.toISOString().slice(0, 10), fin: new Date(debutN - JOUR_MS).toISOString().slice(0, 10) };
}

/** Chiffres N-1 saisis, par code de rubrique. */
export type ChiffresN1 = Record<string, Montant>;

/** Codes de rubrique admis pour une saisie N-1 (ceux du référentiel). */
const CODES_N1 = new Set(RUBRIQUES.map((r) => r.code));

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

/**
 * Colonne N-1 d'un état à partir des chiffres saisis : un code saisi est repris tel quel ; un total non
 * saisi est recalculé par sa formule si toutes ses composantes sont connues (saisies ou recalculées) ;
 * tout le reste est null (affiché « — »).
 */
export function colonneN1Saisie(etat: Etat, saisis: ChiffresN1): Map<string, Montant | null> {
  const parCode = new Map(RUBRIQUES.map((r) => [r.code, r]));
  const resultat = new Map<string, Montant | null>();
  const valeur = (r: Rubrique): Montant | null => {
    if (resultat.has(r.code)) return resultat.get(r.code)!;
    let v: Montant | null = null;
    if (Object.hasOwn(saisis, r.code)) v = saisis[r.code];
    else if (r.formule) {
      v = 0;
      for (const { code, signe } of r.formule) {
        const composante = valeur(parCode.get(code)!);
        if (composante === null) { v = null; break; }
        v += signe * composante;
      }
    }
    resultat.set(r.code, v);
    return v;
  };
  for (const r of RUBRIQUES) if (r.etat === etat) valeur(r);
  return resultat;
}
