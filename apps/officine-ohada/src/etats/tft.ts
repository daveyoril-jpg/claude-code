import { ecrituresDeLExercice, type Exercice } from '../domain/cloture';
import type { Montant } from '../domain/montant';
import type { Compte, Ecriture, Immobilisation } from '../domain/types';
import { rubriquesBilan, type Controle, type LigneEtat } from './bilan';
import { compteResultat, estANouveau, mouvements, n1Calculable } from './compte-resultat';
import { colonneN1Saisie, exercicePrecedent, type ChiffresN1 } from './n1';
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

/** Fournisseurs d'investissements (481, 482) : dettes sur immobilisations incorporelles (4811) et autres. */
const DETTES_IMMO_INCORPORELLES = parmi('4811');
const DETTES_IMMO_AUTRES = sauf(parmi('481', '482'), '4811');
/** Intérêts courus sur emprunts : charge non décaissée, présentée comme une dette circulante. */
const INTERETS_COURUS = parmi('166');
const EMPRUNTS = sauf(parmi('16'), '166');
const AUTRES_DETTES_FINANCIERES = parmi('17', '181', '182', '183', '184');
const CAPITAL = parmi('101', '102', '103', '104');
const PRELEVEMENTS = parmi('1047');

interface Colonne { montants: Map<string, Montant>; tresorerieCloture: Montant }

/** Montants des flux et totaux du TFT d'un exercice, et trésorerie nette de son bilan de clôture. */
function colonne(ecritures: Ecriture[], comptes: Compte[], exercice: Exercice): Colonne {
  const livre = ecrituresDeLExercice(ecritures, exercice);
  const ouverture = rubriquesBilan(livre.filter(estANouveau), comptes);
  const cloture = rubriquesBilan(livre, comptes);
  const mvts = mouvements(ecritures, exercice);
  const cr = new Map(compteResultat(ecritures, comptes, exercice).lignes.map((l) => [l.code, l.net]));
  const res = (code: string) => cr.get(code)!;
  const delta = (code: string) => cloture.get(code)!.net - ouverture.get(code)!.net;
  const tresorerie = (b: typeof cloture) => b.get('BT')!.net - b.get('DT')!.net;
  const dettesImmoIncorporelles = variationCrediteur(mvts, DETTES_IMMO_INCORPORELLES);
  const dettesImmoAutres = variationCrediteur(mvts, DETTES_IMMO_AUTRES);

  const v = new Map<string, Montant>([
    ['ZA', tresorerie(ouverture)],
    // CAFG : résultat net + dotations − reprises (exploitation et financières) − produits de cession + VNC cédées.
    ['FA', res('XI') + res('RL') + res('RN') - res('TJ') - res('TL') - res('TN') + res('RO')],
    // Une augmentation d'actif diminue la trésorerie, une augmentation de dette l'augmente. Les dettes HAO
    // envers les fournisseurs d'investissements (481, 482) vont en FF/FG (décaissement à leur paiement).
    ['FB', delta('BA') - delta('DH') + dettesImmoIncorporelles + dettesImmoAutres],
    ['FC', delta('BB')],
    ['FD', delta('BG')],
    ['FE', delta('DP') - delta('DH') + variationCrediteur(mvts, INTERETS_COURUS)],
    // Acquisitions de l'exercice (débits hors à-nouveaux), moins leur part restant due aux fournisseurs
    // d'investissements ; les avances (25) virées au compte définitif ou remboursées ne sont pas des acquisitions.
    ['FF', totalDebits(mvts, parmi('21')) - dettesImmoIncorporelles],
    ['FG', totalDebits(mvts, parmi('22', '23', '24', '25')) - totalCredits(mvts, parmi('25')) - dettesImmoAutres],
    ['FH', totalDebits(mvts, parmi('26', '27'))],
    ['FI', totalCredits(mvts, sauf(parmi('82'), '826'))],
    ['FJ', totalCredits(mvts, parmi('826'))],
    // Apports de l'exploitant ; tout débit du compte de l'exploitant est un prélèvement.
    ['FK', totalCredits(mvts, sauf(CAPITAL, '1047'))],
    ['FL', totalCredits(mvts, parmi('14'))],
    ['FM', totalDebits(mvts, CAPITAL) - totalCredits(mvts, PRELEVEMENTS)],
    ['FN', 0], // entreprise individuelle : pas de dividendes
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
  return { montants: v, tresorerieCloture: tresorerie(cloture) };
}

/**
 * Tableau des flux de trésorerie SYSCOHADA (ZA…ZH, colonnes N et N-1) de l'exercice, calculé sur ses seules
 * écritures (R12). Variations FB…FE : bilan de clôture moins bilan d'ouverture (à-nouveaux de l'exercice).
 * Flux d'investissement et de financement : mouvements de l'exercice hors à-nouveaux.
 *
 * N-1 : calculé sur l'exercice précédent s'il est clôturé ou mouvemente des comptes de gestion, sinon chiffres
 * saisis `n1` (totaux recalculés quand leurs composantes sont connues), sinon null — même règle que le compte
 * de résultat. Le registre `immobilisations` n'est pas lu : les acquisitions viennent des écritures.
 *
 * Contrôles : ZH = trésorerie actif − trésorerie passif du bilan de clôture ; ZG = variation de cette trésorerie.
 */
export function tft(
  ecritures: Ecriture[], comptes: Compte[], _immobilisations: Immobilisation[], exercice: Exercice,
  n1?: ChiffresN1, exercicesClotures: string[] = [],
): TableauFlux {
  const { montants: n, tresorerieCloture: tresorerieFin } = colonne(ecritures, comptes, exercice);
  const calcule = n1Calculable(ecritures, exercice, exercicesClotures)
    ? colonne(ecritures, comptes, exercicePrecedent(exercice)).montants : null;
  const saisi = !calcule && n1 ? colonneN1Saisie('tft', n1) : null;
  const netN1 = (code: string): Montant | null =>
    calcule ? calcule.get(code)! : saisi ? saisi.get(code) ?? null : null;

  const ecartFin = n.get('ZH')! - tresorerieFin;
  const ecartVariation = n.get('ZG')! - (tresorerieFin - n.get('ZA')!);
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
      { libelle: 'Variation de trésorerie (ZG) = variation de la trésorerie du bilan', ok: ecartVariation === 0, ecart: ecartVariation },
    ],
  };
}
