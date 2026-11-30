import { ecrituresDeLExercice, type Exercice } from '../domain/cloture';
import type { Montant } from '../domain/montant';
import type { Compte, Ecriture, Immobilisation } from '../domain/types';
import { bilan, rubriquesBilan, type Controle, type LigneEtat } from './bilan';
import { compteResultat, estANouveau, mouvements, n1Calculable } from './compte-resultat';
import { colonneN1Saisie, exercicePrecedent, type ChiffresN1, type ExercicesDates } from './n1';
import { RUBRIQUES_TFT } from './referentiel';

export interface TableauFlux { lignes: LigneEtat[]; controles: Controle[] }

type Filtre = (compte: string) => boolean;
const parmi = (...prefixes: string[]): Filtre => (c) => prefixes.some((p) => c.startsWith(p));
const sauf = (f: Filtre, ...exclus: string[]): Filtre => (c) => f(c) && !exclus.some((e) => c.startsWith(e));

const totalDebits = (ecritures: Ecriture[], f: Filtre): Montant =>
  ecritures.reduce((t, e) => t + e.lignes.reduce((s, l) => s + (f(l.compte) ? l.debit : 0), 0), 0);
const totalCredits = (ecritures: Ecriture[], f: Filtre): Montant =>
  ecritures.reduce((t, e) => t + e.lignes.reduce((s, l) => s + (f(l.compte) ? l.credit : 0), 0), 0);
/** Variation du solde créditeur (crédits − débits) sur l'exercice. */
const variationCrediteur = (ecritures: Ecriture[], f: Filtre): Montant => totalCredits(ecritures, f) - totalDebits(ecritures, f);
/** Somme, écriture par écriture, d'un montant calculé sur les lignes de chacune. */
const parEcriture = (ecritures: Ecriture[], f: (e: Ecriture) => Montant): Montant =>
  ecritures.reduce((t, e) => t + f(e), 0);

/** Fournisseurs d'investissements (481, 482) : dettes sur immobilisations incorporelles (4811) et autres. */
const DETTES_IMMO_INCORPORELLES = parmi('4811');
const DETTES_IMMO_AUTRES = sauf(parmi('481', '482'), '4811');
/** Intérêts courus sur emprunts : charge non décaissée, présentée comme une dette circulante. */
const INTERETS_COURUS = parmi('166');
const EMPRUNTS = sauf(parmi('16'), '166');
const AUTRES_DETTES_FINANCIERES = parmi('17', '181', '182', '183', '184');
const CAPITAL = parmi('101', '102', '103', '104');
const APPORTS = sauf(CAPITAL, '1047');
const PRELEVEMENTS = parmi('1047');
/** Primes, écarts de réévaluation, réserves, report à nouveau, résultat : capitaux propres hors apports. */
const RESERVES_ET_RESULTATS = parmi('105', '106', '11', '12', '13');
/** Associés, dividendes à payer. */
const DIVIDENDES = parmi('465');
/** Créances sur cessions d'immobilisations : le prix de cession non encore encaissé. */
const CREANCES_CESSION = parmi('485');
const VALEURS_CEDEES = parmi('81');

/** Montants des flux et totaux du TFT d'un exercice. */
function colonne(ecritures: Ecriture[], comptes: Compte[], exercice: Exercice): Map<string, Montant> {
  const livre = ecrituresDeLExercice(ecritures, exercice);
  const ouverture = rubriquesBilan(livre.filter(estANouveau), comptes);
  const cloture = rubriquesBilan(livre, comptes);
  const mvts = mouvements(ecritures, exercice);
  const cr = new Map(compteResultat(ecritures, comptes, exercice).lignes.map((l) => [l.code, l.net]));
  const res = (code: string) => cr.get(code)!;
  const delta = (code: string) => cloture.get(code)!.net - ouverture.get(code)!.net;
  const dettesImmoIncorporelles = variationCrediteur(mvts, DETTES_IMMO_INCORPORELLES);
  const dettesImmoAutres = variationCrediteur(mvts, DETTES_IMMO_AUTRES);
  const creancesCession = -variationCrediteur(mvts, CREANCES_CESSION);
  // Dotations HAO (85, provisions réglementées comprises) et reprises HAO (86, dont 865 quote-part de
  // subventions virée au résultat) : charges et produits sans contrepartie de trésorerie.
  const dotationsHAO = -variationCrediteur(mvts, parmi('85'));
  const reprisesHAO = variationCrediteur(mvts, parmi('86'));
  // Dividendes mis en distribution (465 crédité contre réserves ou résultat) : sans effet de trésorerie ; tout
  // autre mouvement du 465 (paiement, virement en compte courant) est une distribution.
  const dividendesDecides = parEcriture(mvts, (e) =>
    Math.min(totalCredits([e], DIVIDENDES), totalDebits([e], RESERVES_ET_RESULTATS)));
  const variationDividendes = variationCrediteur(mvts, DIVIDENDES);

  const v = new Map<string, Montant>([
    ['ZA', ouverture.get('BT')!.net - ouverture.get('DT')!.net],
    // CAFG : résultat net + dotations − reprises (exploitation, financières, HAO) − produits de cession + VNC cédées.
    ['FA', res('XI') + res('RL') + res('RN') - res('TJ') - res('TL') - res('TN') + res('RO') + dotationsHAO - reprisesHAO],
    // Une augmentation d'actif diminue la trésorerie, une augmentation de dette l'augmente. Les dettes envers
    // les fournisseurs d'investissements (481, 482) vont en FF/FG (décaissement à leur paiement), les créances
    // sur cessions (485) en FI (encaissement du prix), les dividendes à payer (465) en FN.
    ['FB', delta('BA') - delta('DH') + dettesImmoIncorporelles + dettesImmoAutres - creancesCession],
    ['FC', delta('BB')],
    ['FD', delta('BG')],
    ['FE', delta('DP') - delta('DH') + variationCrediteur(mvts, INTERETS_COURUS) - variationDividendes],
    // Acquisitions de l'exercice (débits hors à-nouveaux), moins leur part restant due aux fournisseurs
    // d'investissements ; les avances (25) virées au compte définitif ou remboursées ne sont pas des acquisitions.
    ['FF', totalDebits(mvts, parmi('21')) - dettesImmoIncorporelles],
    ['FG', totalDebits(mvts, parmi('22', '23', '24', '25')) - totalCredits(mvts, parmi('25')) - dettesImmoAutres],
    ['FH', totalDebits(mvts, parmi('26', '27'))],
    // Prix de cession encaissé : produits de cession moins la part restant due (485).
    ['FI', totalCredits(mvts, sauf(parmi('82'), '826')) - creancesCession],
    // Cessions d'immobilisations financières, et remboursements reçus des prêts et dépôts (27) hors sortie
    // à la valeur comptable (81, déjà reprise par la CAFG).
    ['FJ', totalCredits(mvts, parmi('826'))
      + totalCredits(mvts.filter((e) => totalDebits([e], VALEURS_CEDEES) === 0), parmi('27'))],
    // Apports : crédits du capital (hors 1047) non financés, dans la même écriture, par des réserves ou le
    // résultat (incorporation, affectation) ; tout débit du capital ou de l'exploitant est un prélèvement.
    ['FK', parEcriture(mvts, (e) => Math.max(0, totalCredits([e], APPORTS) - totalDebits([e], RESERVES_ET_RESULTATS)))],
    ['FL', totalCredits(mvts, parmi('14'))],
    ['FM', totalDebits(mvts, CAPITAL) - totalCredits(mvts, PRELEVEMENTS)],
    ['FN', dividendesDecides - variationDividendes],
    ['FO', totalCredits(mvts, EMPRUNTS)],
    ['FP', totalCredits(mvts, AUTRES_DETTES_FINANCIERES)],
    ['FQ', totalDebits(mvts, (c) => EMPRUNTS(c) || AUTRES_DETTES_FINANCIERES(c))],
  ]);
  const parCode = new Map(RUBRIQUES_TFT.map((r) => [r.code, r]));
  const calculer = (code: string): Montant => {
    if (!v.has(code)) {
      v.set(code, parCode.get(code)!.formule!.reduce((t, { code: c, signe }) => t + signe * calculer(c), 0));
    }
    return v.get(code)!;
  };
  for (const r of RUBRIQUES_TFT) calculer(r.code);
  return v;
}

/**
 * Tableau des flux de trésorerie SYSCOHADA (ZA…ZH, colonnes N et N-1) de l'exercice, calculé sur ses seules
 * écritures (R12). Variations FB…FE : bilan de clôture moins bilan d'ouverture (à-nouveaux de l'exercice).
 * Flux d'investissement et de financement : mouvements de l'exercice hors à-nouveaux.
 *
 * N-1 : calculé sur l'exercice précédent (dates réelles enregistrées à sa clôture, sinon d'un an) s'il est clôturé ou mouvemente des comptes de gestion, sinon chiffres
 * saisis `n1` (totaux recalculés quand leurs composantes sont connues), sinon null — même règle que le compte
 * de résultat. Le registre `immobilisations` n'est pas lu : les acquisitions viennent des écritures.
 *
 * Contrôles : ZH = trésorerie actif − trésorerie passif (BT − DT) du bilan ; ZA = BT − DT de la colonne N-1
 * du bilan (sans objet, donc juste, quand le bilan n'a pas de colonne N-1).
 */
export function tft(
  ecritures: Ecriture[], comptes: Compte[], _immobilisations: Immobilisation[], exercice: Exercice,
  n1?: ChiffresN1, exercicesClotures: string[] = [], exercicesDates: ExercicesDates = {},
): TableauFlux {
  const n = colonne(ecritures, comptes, exercice);
  const calcule = n1Calculable(ecritures, exercice, exercicesClotures, exercicesDates)
    ? colonne(ecritures, comptes, exercicePrecedent(exercice, exercicesDates)) : null;
  const saisi = !calcule && n1 ? colonneN1Saisie('tft', n1) : null;
  const netN1 = (code: string): Montant | null =>
    calcule ? calcule.get(code)! : saisi ? saisi.get(code) ?? null : null;

  const b = bilan(ecritures, comptes, exercice, exercicesClotures, exercicesDates);
  const bt = b.actif.find((l) => l.code === 'BT')!;
  const dt = b.passif.find((l) => l.code === 'DT')!;
  const ecartFin = n.get('ZH')! - (bt.net - dt.net);
  const ecartOuverture = bt.netN1 === null || dt.netN1 === null ? 0 : n.get('ZA')! - (bt.netN1 - dt.netN1);
  return {
    lignes: RUBRIQUES_TFT.map((r) => ({
      code: r.code,
      libelle: r.libelle,
      net: n.get(r.code)!,
      netN1: netN1(r.code),
      ...(r.formule ? { total: true } : {}),
    })),
    controles: [
      { libelle: 'Trésorerie TFT = trésorerie du bilan', ok: ecartFin === 0, ecart: ecartFin },
      { libelle: 'Trésorerie d’ouverture = trésorerie N-1 du bilan', ok: ecartOuverture === 0, ecart: ecartOuverture },
    ],
  };
}
