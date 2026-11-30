import { ecrituresDeLExercice, type Exercice } from '../domain/cloture';
import type { Montant } from '../domain/montant';
import type { Compte, Ecriture, LigneEcriture } from '../domain/types';
import type { Controle } from './bilan';
import { estANouveau } from './compte-resultat';

export interface LigneRecetteDepense { libelle: string; montant: Montant }

export interface EtatRecettesDepenses {
  recettes: LigneRecetteDepense[];
  depenses: LigneRecetteDepense[];
  totalRecettes: Montant;
  totalDepenses: Montant;
  /** Excédent (ou insuffisance, négatif) des recettes sur les dépenses. */
  resultat: Montant;
  tresorerieDebut: Montant;
  tresorerieFin: Montant;
  controles: Controle[];
}

/** Comptes de trésorerie du système minimal : banques, établissements financiers, caisse, régies (52 à 58). */
const estTresorerie = (compte: string) => /^5[2-8]/.test(compte);

type Sens = 'recette' | 'depense';

const VENTES = 'Ventes';
const CLIENTS = 'Encaissements clients';
const APPORTS = "Apports de l'exploitant";
const EMPRUNTS = 'Emprunts reçus';
const ACHATS = 'Achats et règlements fournisseurs';
const CHARGES_EXTERNES = 'Charges externes et impôts';
const PERSONNEL = 'Personnel et charges sociales';
const INVESTISSEMENTS = 'Investissements';
const REMBOURSEMENTS = "Remboursements d'emprunts";
const PRELEVEMENTS = "Prélèvements de l'exploitant";
const IMPOTS = 'Impôts et TVA';
const AUTRES_RECETTES = 'Autres recettes';
const AUTRES_DEPENSES = 'Autres dépenses';

/** Ordre d'affichage des rubriques ; seules les rubriques mouvementées sont présentées. */
const ORDRE = [VENTES, CLIENTS, APPORTS, EMPRUNTS, ACHATS, CHARGES_EXTERNES, PERSONNEL, INVESTISSEMENTS,
  REMBOURSEMENTS, PRELEVEMENTS, IMPOTS, AUTRES_RECETTES, AUTRES_DEPENSES];

const commencePar = (compte: string, ...prefixes: string[]) => prefixes.some((p) => compte.startsWith(p));

/** Rubrique d'un flux de trésorerie, d'après le compte de contrepartie et le sens du flux. */
function rubrique(compte: string, sens: Sens): string {
  if (commencePar(compte, '70')) return VENTES;
  if (commencePar(compte, '41')) return CLIENTS;
  if (commencePar(compte, '1047')) return PRELEVEMENTS;
  if (commencePar(compte, '101', '102', '103', '104')) return APPORTS;
  if (commencePar(compte, '16', '17')) return sens === 'recette' ? EMPRUNTS : REMBOURSEMENTS;
  if (commencePar(compte, '60', '40')) return ACHATS;
  if (commencePar(compte, '61', '62', '63', '64', '65')) return CHARGES_EXTERNES;
  if (commencePar(compte, '66', '42', '43')) return PERSONNEL;
  if (commencePar(compte, '2', '481')) return INVESTISSEMENTS;
  if (commencePar(compte, '44')) return IMPOTS;
  return sens === 'recette' ? AUTRES_RECETTES : AUTRES_DEPENSES;
}

/**
 * Flux de trésorerie d'une écriture, par rubrique. Le flux est la variation nette des comptes de trésorerie
 * de l'écriture (un virement interne entre deux d'entre eux s'annule). Il est réparti entre les contreparties
 * de même sens — crédits pour une recette, débits pour une dépense — au prorata de leur montant ; la dernière
 * absorbe l'arrondi. Ainsi une vente encaissée en partie ne compte en recette que pour la part encaissée.
 */
function fluxDeLEcriture(e: Ecriture): { sens: Sens; parRubrique: [string, Montant][] } | null {
  const tresorerie = e.lignes.filter((l) => estTresorerie(l.compte));
  const net = tresorerie.reduce((t, l) => t + l.debit - l.credit, 0);
  if (tresorerie.length === 0 || net === 0) return null;
  const sens: Sens = net > 0 ? 'recette' : 'depense';
  const montant = Math.abs(net);
  const poids = (l: LigneEcriture) => (sens === 'recette' ? l.credit - l.debit : l.debit - l.credit);
  const contreparties = e.lignes.filter((l) => !estTresorerie(l.compte) && poids(l) > 0);
  const totalPoids = contreparties.reduce((t, l) => t + poids(l), 0);
  if (totalPoids === 0) return { sens, parRubrique: [[sens === 'recette' ? AUTRES_RECETTES : AUTRES_DEPENSES, montant]] };
  let reparti = 0;
  const parRubrique = contreparties.map((l, i): [string, Montant] => {
    const part = i === contreparties.length - 1 ? montant - reparti : Math.round((montant * poids(l)) / totalPoids);
    reparti += part;
    return [rubrique(l.compte, sens), part];
  });
  return { sens, parRubrique };
}

const soldeTresorerie = (ecritures: Ecriture[]) => ecritures.reduce((t, e) =>
  t + e.lignes.reduce((s, l) => s + (estTresorerie(l.compte) ? l.debit - l.credit : 0), 0), 0);

const enLignes = (m: Map<string, Montant>): LigneRecetteDepense[] =>
  ORDRE.filter((libelle) => (m.get(libelle) ?? 0) !== 0).map((libelle) => ({ libelle, montant: m.get(libelle)! }));

/**
 * État des recettes et des dépenses (système minimal de trésorerie) de l'exercice, sur ses seules écritures
 * (R12) : mouvements des comptes de trésorerie (52 à 58) hors à-nouveaux, classés par nature de la
 * contrepartie (voir `fluxDeLEcriture`). Trésorerie de début : à-nouveaux (ou bilan d'ouverture) de l'exercice ;
 * de fin : solde de ces comptes sur toutes les écritures de l'exercice. Contrôle : début + recettes − dépenses = fin.
 */
export function etatRecettesDepenses(ecritures: Ecriture[], _comptes: Compte[], exercice: Exercice): EtatRecettesDepenses {
  const livre = ecrituresDeLExercice(ecritures, exercice);
  const recettes = new Map<string, Montant>();
  const depenses = new Map<string, Montant>();
  for (const e of livre.filter((x) => !estANouveau(x))) {
    const flux = fluxDeLEcriture(e);
    if (!flux) continue;
    const cumul = flux.sens === 'recette' ? recettes : depenses;
    for (const [r, m] of flux.parRubrique) cumul.set(r, (cumul.get(r) ?? 0) + m);
  }
  const total = (m: Map<string, Montant>) => [...m.values()].reduce((t, x) => t + x, 0);
  const totalRecettes = total(recettes);
  const totalDepenses = total(depenses);
  const tresorerieDebut = soldeTresorerie(livre.filter(estANouveau));
  const tresorerieFin = soldeTresorerie(livre);
  const ecart = tresorerieDebut + totalRecettes - totalDepenses - tresorerieFin;
  return {
    recettes: enLignes(recettes),
    depenses: enLignes(depenses),
    totalRecettes,
    totalDepenses,
    resultat: totalRecettes - totalDepenses,
    tresorerieDebut,
    tresorerieFin,
    controles: [{ libelle: 'Trésorerie début + recettes − dépenses = trésorerie fin', ok: ecart === 0, ecart }],
  };
}
