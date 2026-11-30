import { ErreurSaisie, estEquilibree } from './ecritures';
import { dotationExercice } from './immobilisations';
import type { Montant } from './montant';
import { ID_OUVERTURE } from './ouverture';
import type { Compte, Ecriture, Immobilisation, LigneEcriture } from './types';

export type Exercice = { debut: string; fin: string };

export interface PropositionCloture {
  exercice: Exercice;
  /** Stock d'ouverture (comptes 31x au début, issus des à-nouveaux) : pour l'affichage. */
  stockInitial: Montant;
  stockFinal: Montant;
  /** Variation de stock puis dotations, datées de la fin d'exercice, avec leur identifiant stable `cl-<année>-…`. */
  ecritures: Ecriture[];
  /** Comptes cités par ces écritures et absents du plan (28x d'un bien, par exemple). */
  comptesACreer: Compte[];
  resultatAvant: Montant;
  resultatApres: Montant;
}

const COMPTE_VARIATION_STOCK = '6031';
const COMPTE_DOTATIONS = '681';
const LIBELLES_CLOTURE: Record<string, string> = {
  [COMPTE_VARIATION_STOCK]: 'Variation de stocks de marchandises',
  [COMPTE_DOTATIONS]: 'Dotations aux amortissements',
};

const JOUR_MS = 86_400_000;
const enUtc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const decaler = (iso: string, jours: number) => new Date(enUtc(iso).getTime() + jours * JOUR_MS).toISOString().slice(0, 10);

/** Année d'un exercice : celle de sa date de fin. */
export const anneeExercice = (e: Exercice) => e.fin.slice(0, 4);

/** Identifiant de l'écriture d'à-nouveaux qui ouvre l'exercice de cette année. */
export const idANouveaux = (annee: string) => `an-${annee}`;

/** Exercice suivant : du lendemain de la fin, pour un an. */
export function exerciceSuivant(e: Exercice): Exercice {
  const debut = decaler(e.fin, 1);
  const dans1An = enUtc(debut);
  dans1An.setUTCFullYear(dans1An.getUTCFullYear() + 1);
  return { debut, fin: decaler(dans1An.toISOString().slice(0, 10), -1) };
}

const ouvreSurUnANouveau = (ecritures: Ecriture[], exercice: Exercice) =>
  ecritures.some((e) => e.journal === 'AN' && e.id.startsWith('an-') && e.date === exercice.debut);

/**
 * Écritures de l'exercice : celles datées du `debut` au `fin`. Pour le premier exercice (pas d'à-nouveau
 * `an-…` au début), le bilan d'ouverture compte aussi s'il est daté d'avant le début.
 */
export function ecrituresDeLExercice(ecritures: Ecriture[], exercice: Exercice): Ecriture[] {
  const premier = !ouvreSurUnANouveau(ecritures, exercice);
  return ecritures.filter((e) => (e.date >= exercice.debut && e.date <= exercice.fin)
    || (premier && e.id === ID_OUVERTURE && e.date < exercice.debut));
}

/**
 * Premier exercice (pas d'à-nouveau `an-…` au début) : écritures datées d'avant le début, hors bilan
 * d'ouverture. Elles ne seraient reprises nulle part : la clôture les refuse. Après une clôture, les écritures
 * antérieures appartiennent aux exercices clôturés et sont reprises par l'à-nouveau.
 */
export function ecrituresAnterieures(ecritures: Ecriture[], exercice: Exercice): Ecriture[] {
  if (ouvreSurUnANouveau(ecritures, exercice)) return [];
  return ecritures
    .filter((e) => e.date < exercice.debut && e.id !== ID_OUVERTURE && !e.id.startsWith('an-'))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Soldes (débit − crédit) par compte, comptes à solde nul exclus, triés par numéro. */
function soldes(ecritures: Ecriture[], retenir: (compte: string) => boolean): [string, Montant][] {
  const s = new Map<string, Montant>();
  for (const e of ecritures) {
    for (const l of e.lignes) if (retenir(l.compte)) s.set(l.compte, (s.get(l.compte) ?? 0) + l.debit - l.credit);
  }
  return [...s.entries()].filter(([, m]) => m !== 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

const classe = (compte: string) => Number(compte[0]);
const estStock = (compte: string) => compte.startsWith('31');
const estGestion = (compte: string) => classe(compte) >= 6 && classe(compte) <= 8;

/** Résultat (produits − charges) des comptes de classes 6 à 8 : positif = bénéfice. */
function resultat(ecritures: Ecriture[]): Montant {
  return 0 - soldes(ecritures, estGestion).reduce((t, [, m]) => t + m, 0); // 0 − x : jamais −0
}

const debit = (compte: string, m: Montant): LigneEcriture => ({ compte, debit: m, credit: 0 });
const credit = (compte: string, m: Montant): LigneEcriture => ({ compte, debit: 0, credit: m });
/** Ligne qui solde un solde `m` (débiteur si positif). */
const solder = (compte: string, m: Montant) => (m > 0 ? credit(compte, m) : debit(compte, -m));

const ecritureOD = (id: string, date: string, libelle: string, lignes: LigneEcriture[]): Ecriture =>
  ({ id, operationId: null, journal: 'OD', date, libelle, lignes });

/**
 * Écritures d'inventaire de fin d'exercice (fonction pure) : annulation du stock initial (6031 D / 31x C,
 * solde des comptes 31x à la fin sur les écritures de l'exercice, à-nouveaux et inventaires intermédiaires
 * compris), constatation du stock final (31 D / 6031 C), puis une
 * dotation 681 D / 28x C par bien. Toute écriture de montant nul est omise.
 */
export function proposerCloture(
  ecritures: Ecriture[],
  comptes: Compte[],
  immobilisations: Immobilisation[],
  exercice: Exercice,
  stockFinal: Montant,
): PropositionCloture {
  if (!Number.isSafeInteger(stockFinal) || stockFinal < 0) {
    throw new ErreurSaisie('La valeur du stock final doit être un montant entier positif ou nul.');
  }
  const annee = anneeExercice(exercice);
  const { fin } = exercice;
  const livre = ecrituresDeLExercice(ecritures, exercice);
  const proposees: Ecriture[] = [];

  // Stock d'ouverture (à-nouveaux) : affiché seulement. L'annulation solde tout le stock porté aux 31x à la fin,
  // inventaires intermédiaires saisis en cours d'exercice compris, avant les écritures de clôture.
  const stockInitial = soldes(livre.filter((e) => e.date <= exercice.debut), estStock).reduce((t, [, m]) => t + m, 0);
  const aAnnuler = soldes(livre.filter((e) => !e.id.startsWith(`cl-${annee}-`)), estStock);
  if (aAnnuler.length > 0) {
    const total = aAnnuler.reduce((t, [, m]) => t + m, 0);
    const variation = total === 0 ? [] : [solder(COMPTE_VARIATION_STOCK, -total)];
    proposees.push(ecritureOD(`cl-${annee}-stock-si`, fin, 'Annulation du stock initial',
      [...variation, ...aAnnuler.map(([c, m]) => solder(c, m))]));
  }

  if (stockFinal > 0) {
    const compteStock = comptes.some((c) => c.numero === '31')
      ? '31'
      : comptes.map((c) => c.numero).filter(estStock).sort()[0];
    if (!compteStock) throw new ErreurSaisie('Aucun compte de stock (31) dans le plan comptable.');
    proposees.push(ecritureOD(`cl-${annee}-stock-sf`, fin, 'Constatation du stock final',
      [debit(compteStock, stockFinal), credit(COMPTE_VARIATION_STOCK, stockFinal)]));
  }

  const comptesACreer: Compte[] = [];
  const connu = (numero: string) => comptes.some((c) => c.numero === numero) || comptesACreer.some((c) => c.numero === numero);
  for (const i of immobilisations) {
    const dotation = dotationExercice(i, exercice);
    if (dotation <= 0) continue;
    proposees.push(ecritureOD(`cl-${annee}-dot-${i.id}`, fin, `Dotation aux amortissements : ${i.libelle.trim()}`,
      [debit(COMPTE_DOTATIONS, dotation), credit(i.compteAmortissement, dotation)]));
    if (!connu(i.compteAmortissement)) {
      const libelleBien = comptes.find((c) => c.numero === i.compte)?.libelle ?? `compte ${i.compte}`;
      comptesACreer.push({ numero: i.compteAmortissement, libelle: `Amortissements — ${libelleBien}`, classe: 2 });
    }
  }
  for (const numero of [COMPTE_VARIATION_STOCK, COMPTE_DOTATIONS]) {
    if (!connu(numero) && proposees.some((e) => e.lignes.some((l) => l.compte === numero))) {
      comptesACreer.push({ numero, libelle: LIBELLES_CLOTURE[numero], classe: 6 });
    }
  }

  for (const e of proposees) if (!estEquilibree(e)) throw new Error(`Écriture de clôture déséquilibrée : ${e.id}.`);
  return {
    exercice,
    stockInitial,
    stockFinal,
    ecritures: proposees,
    comptesACreer,
    resultatAvant: resultat(livre),
    resultatApres: resultat([...livre, ...proposees]),
  };
}

/**
 * À-nouveaux de l'exercice suivant (fonction pure), à calculer après les écritures de clôture : une ligne par
 * compte de classe 1 à 5 à solde non nul à la fin, puis le résultat (classes 6 à 8) porté à `compteResultat`
 * (crédit si bénéfice, débit si perte). `ecriture` vaut null si aucun solde n'est à reprendre.
 */
export function ecritureANouveaux(
  ecritures: Ecriture[],
  exercice: Exercice,
  compteResultat: string,
): { ecriture: Ecriture | null; resultat: Montant } {
  const livre = ecrituresDeLExercice(ecritures, exercice);
  const r = resultat(livre);
  const lignes = soldes(livre, (c) => classe(c) >= 1 && classe(c) <= 5).map(([c, m]) => (m > 0 ? debit(c, m) : credit(c, -m)));
  if (r !== 0) lignes.push(r > 0 ? credit(compteResultat, r) : debit(compteResultat, -r));
  if (lignes.length === 0) return { ecriture: null, resultat: r };
  const suivant = exerciceSuivant(exercice);
  const ecriture: Ecriture = {
    id: idANouveaux(anneeExercice(suivant)),
    operationId: null,
    journal: 'AN',
    date: suivant.debut,
    libelle: `À-nouveaux de l'exercice ${anneeExercice(suivant)}`,
    lignes,
  };
  // Garde-fou : un compte hors classes 1 à 8 (classe 9, numéro invalide) déséquilibrerait l'à-nouveau.
  if (!estEquilibree(ecriture)) {
    throw new ErreurSaisie('À-nouveaux déséquilibrés : vérifiez les comptes hors classes 1 à 8 avant de clôturer.');
  }
  return { ecriture, resultat: r };
}
