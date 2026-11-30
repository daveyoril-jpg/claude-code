import { anneeExercice, type Exercice } from '../domain/cloture';
import { ErreurSaisie } from '../domain/ecritures';
import { formaterMontant } from '../domain/montant';
import type { Compte, Ecriture, Identite, Immobilisation, Parametres } from '../domain/types';
import { bilan, type Bilan, type Controle } from './bilan';
import { compteResultat, controleResultat, type CompteResultat } from './compte-resultat';
import type { ChiffresN1 } from './n1';
import { notes, type Note } from './notes';
import { etatRecettesDepenses, type EtatRecettesDepenses } from './smt';
import { tft, type TableauFlux } from './tft';

/** Avertissement porté par chaque état exporté (Global Constraints). */
export const AVERTISSEMENT = 'Document préparé avec Officine OHADA — à faire vérifier par un professionnel avant tout dépôt.';

/** États d'un exercice, prêts à afficher ou exporter, avec l'ensemble de leurs contrôles. */
export interface DonneesEtats {
  identite: Identite;
  exercice: Exercice;
  systeme: 'normal' | 'SMT';
  /** Exercice clôturé (année dans `exercicesClotures`) ; sinon états provisoires (inventaire non passé). */
  cloture: boolean;
  bilan?: Bilan;
  compteResultat?: CompteResultat;
  tft?: TableauFlux;
  notes?: Note[];
  smt?: EtatRecettesDepenses;
  controles: Controle[];
}

/**
 * Calcule les états de l'exercice : système normal → bilan, compte de résultat, TFT et notes ; SMT → état des
 * recettes et dépenses. `controles` réunit tous les contrôles des états produits, dont le contrôle CJ = XI.
 */
export function assemblerEtats(
  ecritures: Ecriture[], comptes: Compte[], immobilisations: Immobilisation[], parametres: Parametres,
  exercice: Exercice, systeme: 'normal' | 'SMT', n1?: ChiffresN1,
): DonneesEtats {
  const cloture = parametres.exercicesClotures.includes(anneeExercice(exercice));
  const base = { identite: parametres.identite, exercice, systeme, cloture };
  if (systeme === 'SMT') {
    const smt = etatRecettesDepenses(ecritures, comptes, exercice);
    return { ...base, smt, controles: smt.controles };
  }
  const { exercicesClotures, exercicesDates } = parametres;
  const b = bilan(ecritures, comptes, exercice, exercicesClotures, exercicesDates);
  const cr = compteResultat(ecritures, comptes, exercice, n1, exercicesClotures, exercicesDates);
  const flux = tft(ecritures, comptes, immobilisations, exercice, n1, exercicesClotures, exercicesDates);
  const n = notes(ecritures, comptes, immobilisations, exercice);
  return {
    ...base,
    bilan: b,
    compteResultat: cr,
    tft: flux,
    notes: n,
    controles: [
      ...b.controles, ...cr.controles, controleResultat(b, cr), ...flux.controles, ...n.flatMap((x) => x.controles),
    ],
  };
}

/** Refuse l'export si un contrôle est en échec, en listant chaque écart. */
export function verifierControles(controles: Controle[]): void {
  const echecs = controles.filter((c) => !c.ok);
  if (echecs.length === 0) return;
  throw new ErreurSaisie(
    echecs.map((c) => `Contrôle en échec : ${c.libelle} (écart ${formaterMontant(c.ecart)})`).join('\n'),
  );
}
