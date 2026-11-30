import type { Exercice } from '../domain/cloture';
import type { ChiffresN1 } from '../domain/n1-validation';
import type { Montant } from '../domain/montant';
import { RUBRIQUES, RUBRIQUES_TFT, type Etat, type Rubrique } from './referentiel';

/**
 * Chiffres N-1 : exercice précédent et chiffres saisis à la main (premier exercice seulement, quand les
 * écritures de l'exercice précédent ne sont pas dans l'application).
 */

const JOUR_MS = 86_400_000;

/** Dates réelles des exercices clôturés, par année (`Parametres.exercicesDates`). */
export type ExercicesDates = Record<string, Exercice>;

/**
 * Exercice qui finit la veille du début de `e` : celui enregistré à sa clôture (`exercicesDates`, dates réelles
 * d'un premier exercice court ou long) s'il existe, sinon l'exercice d'un an.
 */
export function exercicePrecedent(e: Exercice, exercicesDates: ExercicesDates = {}): Exercice {
  const debutN = Date.parse(`${e.debut}T00:00:00Z`);
  const fin = new Date(debutN - JOUR_MS).toISOString().slice(0, 10);
  const enregistre = Object.values(exercicesDates).find((x) => x.fin === fin);
  if (enregistre) return { debut: enregistre.debut, fin: enregistre.fin };
  const debut = new Date(debutN);
  debut.setUTCFullYear(debut.getUTCFullYear() - 1);
  return { debut: debut.toISOString().slice(0, 10), fin };
}

export { chiffresN1Valides, verifierChiffresN1, type ChiffresN1 } from '../domain/n1-validation';

/**
 * Colonne N-1 d'un état à partir des chiffres saisis : un code saisi est repris tel quel ; un total non
 * saisi est recalculé par sa formule si toutes ses composantes sont connues (saisies ou recalculées) ;
 * tout le reste est null (affiché « — »).
 */
export function colonneN1Saisie(etat: Etat, saisis: ChiffresN1): Map<string, Montant | null> {
  const rubriques = [...RUBRIQUES, ...RUBRIQUES_TFT];
  const parCode = new Map(rubriques.map((r) => [r.code, r]));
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
  for (const r of rubriques) if (r.etat === etat) valeur(r);
  return resultat;
}
