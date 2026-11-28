import type { Compte } from './types';

const COMPTES: Array<[string, string]> = [
  ['103', 'Capital personnel'],
  ['104', "Compte de l'exploitant"],
  ['1041', "Apports de l'exploitant"],
  ['1047', "Prélèvements de l'exploitant"],
  ['12', 'Report à nouveau'],
  ['13', 'Résultat net de l’exercice'],
  ['162', 'Emprunts auprès des établissements de crédit'],
  ['244', 'Matériel et mobilier'],
  ['245', 'Matériel de transport'],
  ['284', 'Amortissements du matériel'],
  ['31', 'Marchandises'],
  ['401', 'Fournisseurs'],
  ['411', 'Clients'],
  ['4431', 'TVA collectée'],
  ['4452', 'TVA déductible sur achats'],
  ['521', 'Banque'],
  ['5521', 'Airtel Money'],
  ['571', 'Caisse'],
  ['60111', 'Achats de médicaments'],
  ['60112', 'Achats de parapharmacie'],
  ['6031', 'Variation de stocks de marchandises'],
  ['6051', 'Eau'],
  ['6052', 'Électricité'],
  ['6222', 'Locations de bâtiments'],
  ['6281', 'Téléphone'],
  ['631', 'Frais bancaires'],
  ['641', 'Impôts et taxes'],
  ['661', 'Rémunérations du personnel'],
  ['664', 'Charges sociales'],
  ['681', 'Dotations aux amortissements'],
  ['70111', 'Ventes de médicaments'],
  ['70112', 'Ventes de parapharmacie'],
];

export function planComptableParDefaut(): Compte[] {
  return COMPTES.map(([numero, libelle]) => ({ numero, libelle, classe: Number(numero[0]) }));
}
