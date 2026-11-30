import { balance } from '../domain/balance';
import { anneeExercice, ecrituresDeLExercice, type Exercice } from '../domain/cloture';
import type { Montant } from '../domain/montant';
import { ID_OUVERTURE } from '../domain/ouverture';
import type { Compte, Ecriture } from '../domain/types';
import type { Bilan, Controle, LigneEtat } from './bilan';
import { classer, type MontantsRubrique } from './classement';
import { colonneN1Saisie, exercicePrecedent, type ChiffresN1, type ExercicesDates } from './n1';
import { RUBRIQUES } from './referentiel';

export interface CompteResultat {
  lignes: LigneEtat[];
  controles: Controle[];
  /** Comptes de gestion (classes 6 à 8) qu'aucune rubrique du compte de résultat ne reprend. */
  nonClasses: string[];
}

interface Colonne { rubriques: Map<string, MontantsRubrique>; nonClasses: string[]; ecartNonClasses: Montant }

const estGestion = (compte: string) => /^[6-8]/.test(compte);

/** À-nouveaux (journal AN) et bilan d'ouverture : soldes repris, pas des mouvements de l'exercice. */
export const estANouveau = (e: Ecriture) => e.journal === 'AN' || e.id === ID_OUVERTURE;

/** Mouvements de l'exercice hors à-nouveaux (journal AN, bilan d'ouverture) ; écritures de clôture comprises. */
export const mouvements = (ecritures: Ecriture[], exercice: Exercice) =>
  ecrituresDeLExercice(ecritures, exercice).filter((e) => !estANouveau(e));

/**
 * Les chiffres N-1 des états de flux (compte de résultat, TFT) se calculent sur l'exercice précédent quand il
 * est clôturé (année dans `exercicesClotures`) ou que ses écritures mouvementent des comptes de gestion
 * (classes 6 à 8) ; sinon ils sont saisis à la main.
 */
export function n1Calculable(
  ecritures: Ecriture[], exercice: Exercice, exercicesClotures: string[], exercicesDates: ExercicesDates = {},
): boolean {
  const precedent = exercicePrecedent(exercice, exercicesDates);
  return exercicesClotures.includes(anneeExercice(precedent))
    || mouvements(ecritures, precedent).some((e) => e.lignes.some((l) => estGestion(l.compte)));
}

function colonne(ecritures: Ecriture[], comptes: Compte[]): Colonne {
  const lignes = balance(ecritures, comptes).lignes.filter((l) => estGestion(l.compte));
  const { rubriques, nonClasses } = classer(lignes);
  const ecartNonClasses = lignes.filter((l) => nonClasses.includes(l.compte))
    .reduce((t, l) => t + l.soldeDebiteur + l.soldeCrediteur, 0);
  return { rubriques, nonClasses, ecartNonClasses };
}

const RESULTAT = RUBRIQUES.filter((r) => r.etat === 'resultat');

/**
 * Compte de résultat SYSCOHADA (colonnes N et N-1) : mouvements de l'exercice hors à-nouveaux (R12),
 * soldes intermédiaires XA…XI calculés par les formules du référentiel.
 *
 * N-1 : calculé sur les écritures de l'exercice précédent (dates réelles enregistrées à sa clôture, sinon
 * l'exercice d'un an qui finit la veille ; hors à-nouveaux) quand cet exercice est clôturé
 * (année dans `exercicesClotures`) ou que ses écritures mouvementent des comptes de gestion (classes 6 à 8) ;
 * sinon chiffres saisis `n1` (totaux non saisis recalculés quand toutes leurs composantes le sont) ; sinon
 * null. Une écriture isolée de bilan datée de l'exercice précédent ne masque donc pas les chiffres saisis.
 */
export function compteResultat(
  ecritures: Ecriture[], comptes: Compte[], exercice: Exercice, n1?: ChiffresN1, exercicesClotures: string[] = [],
  exercicesDates: ExercicesDates = {},
): CompteResultat {
  const n = colonne(mouvements(ecritures, exercice), comptes);
  const precedent = exercicePrecedent(exercice, exercicesDates);
  const calcule = n1Calculable(ecritures, exercice, exercicesClotures, exercicesDates)
    ? colonne(mouvements(ecritures, precedent), comptes) : null;
  const saisi = !calcule && n1 ? colonneN1Saisie('resultat', n1) : null;
  const netN1 = (code: string): Montant | null =>
    calcule ? calcule.rubriques.get(code)!.net : saisi ? saisi.get(code) ?? null : null;
  return {
    lignes: RESULTAT.map((r) => ({
      code: r.code,
      libelle: r.libelle,
      net: n.rubriques.get(r.code)!.net,
      netN1: netN1(r.code),
      ...(r.formule ? { total: true } : {}),
    })),
    controles: [{ libelle: 'Comptes de gestion non classés', ok: n.nonClasses.length === 0, ecart: n.ecartNonClasses }],
    nonClasses: n.nonClasses,
  };
}

/** Contrôle obligatoire : résultat net du bilan (CJ) = résultat net du compte de résultat (XI). */
export function controleResultat(b: Bilan, cr: Pick<CompteResultat, 'lignes'>): Controle {
  const cj = b.passif.find((l) => l.code === 'CJ')!.net;
  const xi = cr.lignes.find((l) => l.code === 'XI')!.net;
  return { libelle: 'Résultat du bilan = résultat du compte de résultat', ok: cj === xi, ecart: cj - xi };
}
