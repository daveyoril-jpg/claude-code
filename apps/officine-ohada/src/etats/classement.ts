import type { LigneBalance } from '../domain/balance';
import type { Montant } from '../domain/montant';
import { estProduit, RUBRIQUES, type RegleCompte, type Rubrique } from './referentiel';

export interface MontantsRubrique { brut: Montant; amort: Montant; net: Montant }

type Cote = 'bilan' | 'resultat';

const coteDuCompte = (compte: string): Cote | null =>
  /^[1-5]/.test(compte) ? 'bilan' : /^[6-8]/.test(compte) ? 'resultat' : null;

const coteDeRubrique = (r: Rubrique): Cote => (r.etat === 'resultat' ? 'resultat' : 'bilan');

const REGLES: Array<{ rubrique: Rubrique; regle: RegleCompte; cote: Cote }> = RUBRIQUES.flatMap((rubrique) =>
  rubrique.regles.map((regle) => ({ rubrique, regle, cote: coteDeRubrique(rubrique) })));

/**
 * Règle applicable à un compte : même côté (bilan pour les classes 1 à 5, résultat pour 6 à 8),
 * préfixe correspondant et non exclu, sens compatible avec le solde ; préfixe le plus long retenu.
 * Un solde nul est traité comme débiteur.
 */
function regleDuCompte(compte: string, debiteur: boolean) {
  const cote = coteDuCompte(compte);
  let retenue: (typeof REGLES)[number] | undefined;
  for (const x of REGLES) {
    const { regle } = x;
    if (x.cote !== cote || !compte.startsWith(regle.prefixe)) continue;
    if (regle.exclure?.some((e) => compte.startsWith(e))) continue;
    if ((regle.sens === 'debiteur' && !debiteur) || (regle.sens === 'crediteur' && debiteur)) continue;
    if (!retenue || regle.prefixe.length > retenue.regle.prefixe.length) retenue = x;
  }
  return retenue;
}

/**
 * Classe une balance dans les rubriques officielles. Chaque compte alimente exactement une rubrique ;
 * les comptes sans rubrique sont renvoyés dans `nonClasses`. Toutes les rubriques figurent dans le
 * résultat (à zéro si rien ne les alimente), totaux et soldes intermédiaires compris.
 *
 * Montants : actif brut = débit − crédit, amortissements = crédit − débit, net = brut − amort ;
 * passif = crédit − débit ; produits (T*) = crédit − débit ; charges (R*) = débit − crédit.
 * Hors actif, brut = net et amort = 0. Les classes 6 à 8 ne vont jamais au bilan (le résultat de
 * l'exercice non encore viré au compte 13 est ajouté en CJ par le bilan).
 */
export function classer(lignes: LigneBalance[]): { rubriques: Map<string, MontantsRubrique>; nonClasses: string[] } {
  const rubriques = new Map<string, MontantsRubrique>(RUBRIQUES.map((r) => [r.code, { brut: 0, amort: 0, net: 0 }]));
  const nonClasses: string[] = [];

  for (const l of lignes) {
    const debitMoinsCredit = l.soldeDebiteur - l.soldeCrediteur;
    const creditMoinsDebit = l.soldeCrediteur - l.soldeDebiteur;
    const x = regleDuCompte(l.compte, debitMoinsCredit >= 0);
    if (!x) {
      nonClasses.push(l.compte);
      continue;
    }
    const m = rubriques.get(x.rubrique.code)!;
    const r = x.rubrique;
    if (r.etat === 'actif') {
      if (x.regle.amortissement) m.amort += creditMoinsDebit;
      else m.brut += debitMoinsCredit;
      m.net = m.brut - m.amort;
    } else {
      const montant = r.etat === 'passif' || estProduit(r) ? creditMoinsDebit : debitMoinsCredit;
      m.brut += montant;
      m.net = m.brut;
    }
  }

  const parCode = new Map(RUBRIQUES.map((r) => [r.code, r]));
  const calculees = new Set<string>();
  const calculer = (r: Rubrique): MontantsRubrique => {
    const m = rubriques.get(r.code)!;
    if (!r.formule || calculees.has(r.code)) return m;
    for (const { code, signe } of r.formule) {
      const f = calculer(parCode.get(code)!);
      m.brut += signe * f.brut;
      m.amort += signe * f.amort;
      m.net += signe * f.net;
    }
    calculees.add(r.code);
    return m;
  };
  for (const r of RUBRIQUES) calculer(r);

  return { rubriques, nonClasses };
}
