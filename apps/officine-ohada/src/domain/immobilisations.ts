import { ErreurSaisie } from './ecritures';
import { lireDate, type Montant } from './montant';
import type { Ecriture, Immobilisation } from './types';

/** Fournisseurs d'investissement : contrepartie d'une acquisition à crédit. */
export const COMPTE_FOURNISSEURS_INVESTISSEMENT = '481';

const JOUR_MS = 86_400_000;

/** Identifiant stable de l'écriture d'acquisition d'un bien. */
export const idEcritureAcquisition = (immobilisationId: string) => `acq-${immobilisationId}`;

/** Compte d'amortissement proposé : 28 suivi des deux chiffres qui suivent le 2 (2441 → 2844). */
export function compteAmortissementParDefaut(compte: string): string {
  return '28' + compte.slice(1, 3);
}

const estDateIso = (v: unknown): v is string => typeof v === 'string' && lireDate(v) === v;

export function verifierImmobilisation(i: Immobilisation): void {
  if (!i.libelle?.trim()) throw new ErreurSaisie('Indiquez le libellé du bien.');
  if (!/^2[0-7]\d+$/.test(i.compte ?? '')) {
    throw new ErreurSaisie(`Le compte d'immobilisation doit être un compte de classe 2 hors 28 et 29 (reçu : ${i.compte}).`);
  }
  if (!/^28\d+$/.test(i.compteAmortissement ?? '')) {
    throw new ErreurSaisie(`Le compte d'amortissement doit commencer par 28 (reçu : ${i.compteAmortissement}).`);
  }
  if (!estDateIso(i.dateAcquisition)) {
    throw new ErreurSaisie('La date d\'acquisition est invalide : utilisez une date réelle au format AAAA-MM-JJ.');
  }
  if (!Number.isSafeInteger(i.valeurOrigine) || i.valeurOrigine <= 0) {
    throw new ErreurSaisie('La valeur d\'origine doit être un montant entier strictement positif.');
  }
  if (!Number.isInteger(i.dureeAnnees) || i.dureeAnnees < 1 || i.dureeAnnees > 100) {
    throw new ErreurSaisie('La durée d\'amortissement doit être un nombre entier d\'années (1 à 100).');
  }
  if (i.dateSortie !== undefined && (!estDateIso(i.dateSortie) || i.dateSortie < i.dateAcquisition)) {
    throw new ErreurSaisie('La date de sortie est invalide ou antérieure à la date d\'acquisition.');
  }
}

const enUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/**
 * Jours du `du` au `au` inclus, le 29 février non compté : une année pleine compte toujours 365 jours,
 * donc une année détenue entière donne exactement l'annuité et la durée de vie couvre `dureeAnnees × 365` jours.
 */
function joursDetention(du: string, au: string): number {
  if (au < du) return 0;
  let jours = (enUtc(au) - enUtc(du)) / JOUR_MS + 1;
  for (let a = Number(du.slice(0, 4)); a <= Number(au.slice(0, 4)); a += 1) {
    const bissextile = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
    const f29 = `${a}-02-29`;
    if (bissextile && f29 >= du && f29 <= au) jours -= 1;
  }
  return jours;
}

const veille = (iso: string) => new Date(enUtc(iso) - JOUR_MS).toISOString().slice(0, 10);

/**
 * Amortissements cumulés au `jusquAu` inclus : `valeur × jours détenus / (durée × 365)`, arrondi à l'unité,
 * plafonné à la valeur d'origine (atteinte exactement en fin de vie). Rien n'est amorti après la sortie.
 */
export function cumulAmortissements(i: Immobilisation, jusquAu: string): Montant {
  const fin = i.dateSortie && i.dateSortie < jusquAu ? i.dateSortie : jusquAu;
  const jours = joursDetention(i.dateAcquisition, fin);
  const vie = i.dureeAnnees * 365;
  if (jours >= vie) return i.valeurOrigine;
  return Math.round((i.valeurOrigine * jours) / vie);
}

/**
 * Dotation linéaire de l'exercice, prorata temporis au jour sur la partie détenue : différence des cumuls
 * arrondis, donc entière, jamais supérieure à `valeurOrigine − cumulAvant`, et la dernière année absorbe l'arrondi.
 */
export function dotationExercice(i: Immobilisation, exercice: { debut: string; fin: string }): Montant {
  return cumulAmortissements(i, exercice.fin) - cumulAmortissements(i, veille(exercice.debut));
}

/** Écriture OD d'acquisition : débit du compte d'immobilisation, crédit de `contrepartie` (trésorerie ou 481). */
export function ecritureAcquisition(i: Immobilisation, contrepartie: string): Ecriture {
  return {
    id: idEcritureAcquisition(i.id),
    operationId: null,
    journal: 'OD',
    date: i.dateAcquisition,
    libelle: `Acquisition : ${i.libelle.trim()}`,
    lignes: [
      { compte: i.compte, debit: i.valeurOrigine, credit: 0 },
      { compte: contrepartie, debit: 0, credit: i.valeurOrigine },
    ],
  };
}
