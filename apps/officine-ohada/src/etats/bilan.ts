import { balance, type LigneBalance } from '../domain/balance';
import { anneeExercice, ecrituresDeLExercice, type Exercice } from '../domain/cloture';
import type { Montant } from '../domain/montant';
import type { Compte, Ecriture } from '../domain/types';
import { classer, type MontantsRubrique } from './classement';
import { exercicePrecedent, type ExercicesDates } from './n1';
import { RUBRIQUES, type Etat } from './referentiel';

export interface LigneEtat {
  code: string;
  libelle: string;
  /** Actif seulement. */
  brut?: Montant;
  /** Actif seulement : amortissements et dépréciations. */
  amort?: Montant;
  net: Montant;
  /** Net de l'exercice précédent ; null si aucune donnée antérieure. */
  netN1: Montant | null;
  /** Total ou sous-total. */
  total?: boolean;
}

export interface Controle { libelle: string; ok: boolean; ecart: Montant }

export interface Bilan {
  actif: LigneEtat[];
  passif: LigneEtat[];
  controles: Controle[];
  /** Comptes de classes 1 à 5 (ou hors classes 1 à 8) qu'aucune rubrique du bilan ne reprend. */
  nonClasses: string[];
}

interface Colonne { rubriques: Map<string, MontantsRubrique>; nonClasses: LigneBalance[] }

/** Compte de report à nouveau (CH) où sont présentés les soldes des comptes 13x. */
const COMPTE_EN_INSTANCE = '12';

const estGestion = (compte: string) => /^[6-8]/.test(compte);

/**
 * Bilan d'un jeu d'écritures (déjà limité à un exercice). CJ = résultat de l'exercice seul : les comptes de
 * gestion (classes 6 à 8) sont remplacés par une ligne de balance synthétique « 13 » portant leur solde
 * (produits − charges), ce qui laisse le classement calculer CP, DF et DZ. Un solde des comptes 13x (résultat
 * antérieur en instance d'affectation, repris par l'à-nouveau) est présenté en CH avec son signe, pour que
 * CJ égale le résultat net du compte de résultat (XI).
 */
function colonne(ecritures: Ecriture[], comptes: Compte[]): Colonne {
  const lignes = balance(ecritures, comptes).lignes;
  const resultat = lignes.filter((l) => estGestion(l.compte))
    .reduce((t, l) => t + l.soldeCrediteur - l.soldeDebiteur, 0);
  const auBilan = lignes.filter((l) => !estGestion(l.compte))
    .map((l) => (l.compte.startsWith('13') ? { ...l, compte: COMPTE_EN_INSTANCE } : l));
  if (resultat !== 0) {
    const credit = Math.max(resultat, 0);
    const debit = Math.max(-resultat, 0);
    auBilan.push({ compte: '13', libelle: "Résultat de l'exercice", debit, credit, soldeDebiteur: debit, soldeCrediteur: credit });
  }
  const { rubriques, nonClasses } = classer(auBilan);
  return { rubriques, nonClasses: auBilan.filter((l) => nonClasses.includes(l.compte)) };
}

/**
 * Colonne N-1 : bilan de l'exercice précédent calculé sur ses propres écritures quand il a été clôturé (année
 * dans `exercicesClotures` ou `exercicesDates`, ou à-nouveau `an-…` à l'ouverture de l'un des deux exercices) ;
 * le résultat N-1 reste ainsi distinct en CJ même s'il a été viré au 104 dans l'à-nouveau. Sinon bilan des
 * à-nouveaux de l'exercice (bilan d'ouverture) : des écritures isolées de l'année précédente ne le remplacent
 * pas au premier exercice. Sinon, à défaut de bilan d'ouverture, écritures de l'exercice précédent ; sinon null.
 */
function colonneN1(
  ecritures: Ecriture[], comptes: Compte[], exercice: Exercice, livre: Ecriture[],
  exercicesClotures: string[], exercicesDates: ExercicesDates,
): Colonne | null {
  const precedent = exercicePrecedent(exercice, exercicesDates);
  const precedentes = ecrituresDeLExercice(ecritures, precedent);
  const annee = anneeExercice(precedent);
  const cloture = exercicesClotures.includes(annee) || Object.hasOwn(exercicesDates, annee)
    || [...livre, ...precedentes].some((e) => e.journal === 'AN' && e.id.startsWith('an-'));
  if (cloture && precedentes.length > 0) return colonne(precedentes, comptes);
  const aNouveaux = livre.filter((e) => e.journal === 'AN' && e.date <= exercice.debut);
  if (aNouveaux.length > 0) return colonne(aNouveaux, comptes);
  return precedentes.length > 0 ? colonne(precedentes, comptes) : null;
}

/** Rubriques du bilan (montants nets, colonne N) d'un jeu d'écritures déjà limité : voir `colonne`. */
export const rubriquesBilan = (ecritures: Ecriture[], comptes: Compte[]): Map<string, MontantsRubrique> =>
  colonne(ecritures, comptes).rubriques;

function lignesEtat(etat: Etat, n: Colonne, n1: Colonne | null): LigneEtat[] {
  return RUBRIQUES.filter((r) => r.etat === etat).map((r) => {
    const m = n.rubriques.get(r.code)!;
    return {
      code: r.code,
      libelle: r.libelle,
      ...(etat === 'actif' ? { brut: m.brut, amort: m.amort } : {}),
      net: m.net,
      netN1: n1 ? n1.rubriques.get(r.code)!.net : null,
      ...(r.formule ? { total: true } : {}),
    };
  });
}

/**
 * Bilan SYSCOHADA (actif, passif, colonnes N et N-1) de l'exercice, calculé uniquement sur les écritures
 * de l'exercice (à-nouveau d'ouverture compris, R12). Avant clôture comme après, le résultat de l'exercice
 * (classes 6 à 8, écritures d'inventaire du 31/12 comprises) figure seul en CJ ; les comptes 13x vont en CH.
 */
export function bilan(
  ecritures: Ecriture[], comptes: Compte[], exercice: Exercice,
  exercicesClotures: string[] = [], exercicesDates: ExercicesDates = {},
): Bilan {
  const livre = ecrituresDeLExercice(ecritures, exercice);
  const n = colonne(livre, comptes);
  const n1 = colonneN1(ecritures, comptes, exercice, livre, exercicesClotures, exercicesDates);
  const totalActif = n.rubriques.get('BZ')!.net;
  const totalPassif = n.rubriques.get('DZ')!.net;
  const ecartNonClasses = n.nonClasses.reduce((t, l) => t + l.soldeDebiteur + l.soldeCrediteur, 0);
  return {
    actif: lignesEtat('actif', n, n1),
    passif: lignesEtat('passif', n, n1),
    controles: [
      { libelle: 'Total actif = Total passif', ok: totalActif === totalPassif, ecart: totalActif - totalPassif },
      { libelle: 'Comptes non classés', ok: n.nonClasses.length === 0, ecart: ecartNonClasses },
    ],
    nonClasses: n.nonClasses.map((l) => l.compte),
  };
}
