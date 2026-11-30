import { ecrituresDeLExercice, type Exercice } from '../domain/cloture';
import type { Montant } from '../domain/montant';
import type { Compte, Ecriture, Immobilisation } from '../domain/types';
import { bilan, type Controle } from './bilan';
import { compteResultat, estANouveau } from './compte-resultat';

/** Note annexe : tableau dont la dernière ligne est le total ; ses contrôles de rapprochement avec les états. */
export interface Note {
  numero: string;
  titre: string;
  colonnes: string[];
  lignes: (string | Montant)[][];
  controles: Controle[];
}

type Filtre = (compte: string) => boolean;
const parmi = (...prefixes: string[]): Filtre => (c) => prefixes.some((p) => c.startsWith(p));
const sauf = (f: Filtre, ...exclus: string[]): Filtre => (c) => f(c) && !exclus.some((e) => c.startsWith(e));

const IMMOBILISATIONS = sauf(parmi('2'), '28', '29');
const AMORTISSEMENTS = parmi('28');
const DEPRECIATIONS_IMMO = parmi('29');
const STOCKS = parmi('31');
const CLIENTS = sauf(parmi('41'), '419');
const FOURNISSEURS = sauf(parmi('40'), '409');
const CHIFFRE_AFFAIRES = parmi('70');
const PERSONNEL = parmi('66');

/** Débits et crédits par compte retenu, triés par numéro. */
function cumuls(ecritures: Ecriture[], f: Filtre): Map<string, { debit: Montant; credit: Montant }> {
  const m = new Map<string, { debit: Montant; credit: Montant }>();
  for (const e of ecritures) {
    for (const l of e.lignes) {
      if (!f(l.compte)) continue;
      const c = m.get(l.compte) ?? { debit: 0, credit: 0 };
      c.debit += l.debit;
      c.credit += l.credit;
      m.set(l.compte, c);
    }
  }
  return new Map([...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Solde compté positivement dans le sens `sens` (1 : débit − crédit, −1 : crédit − débit), sans −0. */
const solde = (m: { debit: Montant; credit: Montant }, sens: 1 | -1) => (sens === 1 ? m.debit - m.credit : m.credit - m.debit);

const controle = (libelle: string, ecart: Montant): Controle => ({ libelle, ok: ecart === 0, ecart });

interface Contexte {
  /** À-nouveaux (ou bilan d'ouverture) de l'exercice. */
  an: Ecriture[];
  /** Mouvements de l'exercice hors à-nouveaux, écritures d'inventaire comprises. */
  mvts: Ecriture[];
  libelle: (compte: string) => string;
}

/** Lignes « compte, libellé, montants… » suivies du total de chaque colonne de montants. */
function avecTotal(lignes: [string, Montant[]][], largeur: number, ctx: Contexte): (string | Montant)[][] {
  const totaux = Array.from({ length: largeur }, (_, i) => lignes.reduce((t, [, m]) => t + m[i], 0));
  return [...lignes.map(([c, m]) => [c, ctx.libelle(c), ...m]), ['Total', '', ...totaux]];
}

/**
 * Tableau de mouvements (3A, 3C) : solde d'ouverture (à-nouveaux), augmentations, diminutions (hors à-nouveaux),
 * solde de clôture, par compte mouvementé. `sens` = 1 pour un compte de sens débiteur, −1 pour un créditeur.
 */
function mouvementsParCompte(ctx: Contexte, f: Filtre, sens: 1 | -1): [string, Montant[]][] {
  const debut = cumuls(ctx.an, f);
  const mvts = cumuls(ctx.mvts, f);
  const comptes = [...new Set([...debut.keys(), ...mvts.keys()])].sort();
  return comptes.map((c) => {
    const d = debut.get(c) ?? { debit: 0, credit: 0 };
    const m = mvts.get(c) ?? { debit: 0, credit: 0 };
    const ouverture = solde(d, sens);
    const hausse = sens === 1 ? m.debit : m.credit;
    const baisse = sens === 1 ? m.credit : m.debit;
    return [c, [ouverture, hausse, baisse, ouverture + hausse - baisse]];
  });
}

/** Solde de chaque compte retenu, compté positivement dans le sens `sens`. */
const soldes = (ecritures: Ecriture[], f: Filtre, sens: 1 | -1): [string, Montant[]][] =>
  [...cumuls(ecritures, f).entries()].map(([c, m]) => [c, [solde(m, sens)]]);
/** Soldes du sens `sens` seulement (débiteurs des clients, créditeurs des fournisseurs). */
const soldesDuSens = (ecritures: Ecriture[], f: Filtre, sens: 1 | -1) => soldes(ecritures, f, sens).filter(([, [s]]) => s > 0);
/** Soldes non nuls, quel que soit leur signe (rabais 709 ou remboursements en moins du total). */
const soldesNonNuls = (ecritures: Ecriture[], f: Filtre, sens: 1 | -1) => soldes(ecritures, f, sens).filter(([, [s]]) => s !== 0);

const totalNote = (lignes: (string | Montant)[][], colonne: number) => lignes[lignes.length - 1][colonne] as Montant;

/**
 * Notes annexes principales SYSCOHADA (système normal) de l'exercice, calculées sur ses seules écritures (R12) :
 * 3A immobilisations brutes, 3C amortissements, 6 stocks, 7 clients, 17 fournisseurs, 21 chiffre d'affaires,
 * 27 charges de personnel. Chaque note porte ses contrôles de rapprochement avec le bilan ou le compte de résultat.
 *
 * 3A : comptes 2x hors 28/29 ; acquisitions = débits, sorties = crédits de l'exercice (hors à-nouveaux).
 * 3C : comptes 28x seulement ; dotations = crédits, reprises et sorties = débits. Les dépréciations (29x),
 * présentées avec les amortissements dans la colonne « Amort./Dépréc. » du bilan, sont retranchées pour le
 * contrôle. Le registre `immobilisations` n'est pas lu : les montants viennent des écritures.
 */
export function notes(
  ecritures: Ecriture[], comptes: Compte[], _immobilisations: Immobilisation[], exercice: Exercice,
): Note[] {
  const livre = ecrituresDeLExercice(ecritures, exercice);
  const libelles = new Map(comptes.map((c) => [c.numero, c.libelle]));
  const ctx: Contexte = {
    an: livre.filter(estANouveau),
    mvts: livre.filter((e) => !estANouveau(e)),
    libelle: (c) => libelles.get(c) ?? 'Compte non répertorié',
  };
  const az = bilan(ecritures, comptes, exercice).actif.find((l) => l.code === 'AZ')!;
  const cr = new Map(compteResultat(ecritures, comptes, exercice).lignes.map((l) => [l.code, l.net]));
  const depreciations = [...cumuls(livre, DEPRECIATIONS_IMMO).values()].reduce((t, m) => t + m.credit - m.debit, 0);

  const immo = avecTotal(mouvementsParCompte(ctx, IMMOBILISATIONS, 1), 4, ctx);
  const amort = avecTotal(mouvementsParCompte(ctx, AMORTISSEMENTS, -1), 4, ctx);
  // Variation de stocks au sens du compte 603 (RB) : stock début − stock fin.
  const stocks = avecTotal(mouvementsParCompte(ctx, STOCKS, 1)
    .map(([c, [debut, , , fin]]): [string, Montant[]] => [c, [debut, fin, debut - fin]]), 3, ctx);
  const ca = avecTotal(soldesNonNuls(ctx.mvts, CHIFFRE_AFFAIRES, -1), 1, ctx);
  const personnel = avecTotal(soldesNonNuls(ctx.mvts, PERSONNEL, 1), 1, ctx);

  return [
    {
      numero: '3A',
      titre: 'Immobilisations brutes',
      colonnes: ['Compte', 'Libellé', 'Brut début', 'Acquisitions', 'Sorties', 'Brut fin'],
      lignes: immo,
      controles: [controle('Note 3A : brut fin = brut de l’actif immobilisé (AZ)', totalNote(immo, 5) - az.brut!)],
    },
    {
      numero: '3C',
      titre: 'Amortissements',
      colonnes: ['Compte', 'Libellé', 'Cumul début', 'Dotations', 'Reprises et sorties', 'Cumul fin'],
      lignes: amort,
      controles: [controle('Note 3C : cumul fin = amortissements de l’actif immobilisé (AZ, hors dépréciations 29x)',
        totalNote(amort, 5) - (az.amort! - depreciations))],
    },
    {
      numero: '6',
      titre: 'Stocks de marchandises',
      colonnes: ['Compte', 'Libellé', 'Stock début', 'Stock fin', 'Variation'],
      lignes: stocks,
      controles: [controle('Note 6 : variation = variation de stocks (RB)', totalNote(stocks, 4) - cr.get('RB')!)],
    },
    {
      numero: '7',
      titre: 'Clients',
      colonnes: ['Compte', 'Libellé', 'Solde'],
      lignes: avecTotal(soldesDuSens(livre, CLIENTS, 1), 1, ctx),
      controles: [],
    },
    {
      numero: '17',
      titre: 'Fournisseurs d’exploitation',
      colonnes: ['Compte', 'Libellé', 'Solde'],
      lignes: avecTotal(soldesDuSens(livre, FOURNISSEURS, -1), 1, ctx),
      controles: [],
    },
    {
      numero: '21',
      titre: 'Chiffre d’affaires',
      colonnes: ['Compte', 'Libellé', 'Montant'],
      lignes: ca,
      controles: [controle('Note 21 : total = chiffre d’affaires (XB)', totalNote(ca, 2) - cr.get('XB')!)],
    },
    {
      numero: '27',
      titre: 'Charges de personnel',
      colonnes: ['Compte', 'Libellé', 'Montant'],
      lignes: personnel,
      controles: [controle('Note 27 : total = charges de personnel (RK)', totalNote(personnel, 2) - cr.get('RK')!)],
    },
  ];
}
