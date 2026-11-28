import { ErreurSaisie, estEquilibree } from './ecritures';
import type { Ecriture, LigneEcriture } from './types';
import type { Montant } from './montant';

/** Identifiant fixe de l'écriture d'ouverture : une seule par officine, quel que soit l'appareil. */
export const ID_OUVERTURE = 'ouverture';

export interface SoldeOuverture { compte: string; montant: Montant; sens: 'debit' | 'credit' }

/**
 * Écriture du bilan d'ouverture (journal AN). Les soldes à zéro sont ignorés ;
 * l'écart éventuel est porté au 104 Compte de l'exploitant et renvoyé pour affichage.
 */
export function ecritureOuverture(
  soldes: SoldeOuverture[],
  date: string,
): { ecriture: Ecriture; ecart: Montant } {
  if (soldes.length === 0) throw new ErreurSaisie("Indiquez au moins un solde d'ouverture.");
  for (const s of soldes) {
    if (!Number.isSafeInteger(s.montant) || s.montant < 0) {
      throw new ErreurSaisie(`Le solde du compte ${s.compte} doit être un entier positif ou nul.`);
    }
  }

  const lignes: LigneEcriture[] = soldes
    .filter((s) => s.montant > 0)
    .map((s) => (s.sens === 'debit'
      ? { compte: s.compte, debit: s.montant, credit: 0 }
      : { compte: s.compte, debit: 0, credit: s.montant }));
  if (lignes.length === 0) throw new ErreurSaisie("Indiquez au moins un solde d'ouverture non nul.");

  const totalDebit = lignes.reduce((t, l) => t + l.debit, 0);
  const totalCredit = lignes.reduce((t, l) => t + l.credit, 0);
  const ecart = Math.abs(totalDebit - totalCredit);
  if (totalDebit > totalCredit) lignes.push({ compte: '104', debit: 0, credit: ecart });
  else if (totalCredit > totalDebit) lignes.push({ compte: '104', debit: ecart, credit: 0 });

  const ecriture: Ecriture = {
    id: ID_OUVERTURE,
    operationId: null,
    journal: 'AN',
    date,
    libelle: "Bilan d'ouverture",
    lignes,
  };
  if (!estEquilibree(ecriture)) throw new ErreurSaisie('Écriture déséquilibrée : débit et crédit diffèrent.');
  return { ecriture, ecart };
}
