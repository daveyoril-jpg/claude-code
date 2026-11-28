import type { Montant } from './montant';
import type { Categorie, Ecriture, LigneEcriture, Operation, Parametres } from './types';

export type { Operation, LigneEcriture, Ecriture } from './types';

export class ErreurSaisie extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErreurSaisie';
  }
}

export function estEquilibree(e: Ecriture): boolean {
  const debit = e.lignes.reduce((s, l) => s + l.debit, 0);
  const credit = e.lignes.reduce((s, l) => s + l.credit, 0);
  return debit === credit;
}

/**
 * Vrai si deux versions d'une opération ont la même imputation comptable (seuls libellé ou tiers diffèrent) :
 * l'écriture existante peut alors être gardée telle quelle, avec le statut TVA de l'époque.
 */
export function memeImputation(a: Operation, b: Operation): boolean {
  const repartition = (o: Operation) => JSON.stringify(o.repartition.map((r) => [r.modeId, r.montant]));
  return a.date === b.date && a.type === b.type && a.categorieId === b.categorieId
    && a.montantTTC === b.montantTTC && repartition(a) === repartition(b);
}

const debit = (compte: string, montant: Montant): LigneEcriture => ({ compte, debit: montant, credit: 0 });
const credit = (compte: string, montant: Montant): LigneEcriture => ({ compte, debit: 0, credit: montant });

function journalPour(op: Operation): Ecriture['journal'] {
  if (op.type === 'vente_jour' || op.type === 'vente_credit') return 'VT';
  if (op.type === 'achat') return 'AC';
  if (op.type === 'depense' && op.repartition.length > 0 && op.repartition.every((r) => r.modeId === 'especes')) return 'CA';
  return 'OD';
}

export function genererEcriture(
  op: Operation,
  ref: { categories: Categorie[]; parametres: Parametres },
): Ecriture {
  const { parametres } = ref;
  const total = op.montantTTC;
  if (!Number.isSafeInteger(total) || total <= 0) {
    throw new ErreurSaisie('Le montant doit être un nombre entier strictement positif.');
  }
  const categorie = ref.categories.find((c) => c.id === op.categorieId);
  if (!categorie) throw new ErreurSaisie(`Catégorie inconnue : ${op.categorieId}.`);
  if (categorie.type !== op.type) {
    throw new ErreurSaisie(`La catégorie « ${categorie.libelle} » ne correspond pas au type d'opération.`);
  }

  const aCredit = op.repartition.length === 0;
  const tiers = op.tiers?.trim();
  const tiersObligatoire = op.type === 'achat' || op.type === 'depense' || op.type === 'vente_credit';
  const sansRepartition = op.type === 'achat' || op.type === 'depense' || op.type === 'vente_credit';
  if (aCredit && tiersObligatoire && !tiers) {
    throw new ErreurSaisie(
      op.type === 'vente_credit' ? 'Indiquez le client pour une vente à crédit.' : 'Indiquez le fournisseur pour une opération à crédit.',
    );
  }
  if (op.type === 'vente_credit' && !aCredit) {
    throw new ErreurSaisie('Une vente à crédit ne comporte pas de règlement immédiat.');
  }
  if (!aCredit || !sansRepartition) {
    for (const r of op.repartition) {
      if (!Number.isSafeInteger(r.montant) || r.montant <= 0) {
        throw new ErreurSaisie('Chaque montant de règlement doit être un entier strictement positif.');
      }
    }
    const somme = op.repartition.reduce((s, r) => s + r.montant, 0);
    if (somme !== total) {
      throw new ErreurSaisie('La somme des règlements ne correspond pas au total de l\'opération.');
    }
  }

  const paiements = op.repartition.map((r) => {
    const mode = parametres.modesPaiement.find((m) => m.id === r.modeId);
    if (!mode) throw new ErreurSaisie(`Mode de paiement inconnu : ${r.modeId}.`);
    return { compte: mode.compte, montant: r.montant };
  });

  const taxable = categorie.medicament ? parametres.tvaMedicaments.statut === 'taxable' : categorie.tva === 'taxable';
  const avecTva = taxable && ['achat', 'depense', 'vente_jour', 'vente_credit'].includes(op.type);
  const tva = avecTva ? Math.round((total * parametres.tauxTVA) / (100 + parametres.tauxTVA)) : 0;
  const ht = total - tva;

  let lignes: LigneEcriture[];
  switch (op.type) {
    case 'achat':
    case 'depense': {
      lignes = [debit(categorie.compte, ht)];
      if (tva > 0) lignes.push(debit('4452', tva));
      if (aCredit) lignes.push(credit('401', total));
      else lignes.push(...paiements.map((p) => credit(p.compte, p.montant)));
      break;
    }
    case 'vente_jour':
    case 'vente_credit': {
      lignes = op.type === 'vente_credit' ? [debit('411', total)] : paiements.map((p) => debit(p.compte, p.montant));
      lignes.push(credit(categorie.compte, ht));
      if (tva > 0) lignes.push(credit('4431', tva));
      break;
    }
    case 'apport_exploitant':
      lignes = [...paiements.map((p) => debit(p.compte, p.montant)), credit(categorie.compte, total)];
      break;
    case 'prelevement_exploitant':
      lignes = [debit(categorie.compte, total), ...paiements.map((p) => credit(p.compte, p.montant))];
      break;
    case 'reglement_fournisseur':
      lignes = [debit(categorie.compte, total), ...paiements.map((p) => credit(p.compte, p.montant))];
      break;
    case 'encaissement_client':
      lignes = [...paiements.map((p) => debit(p.compte, p.montant)), credit(categorie.compte, total)];
      break;
  }

  const ecriture: Ecriture = {
    id: crypto.randomUUID(),
    operationId: op.id,
    journal: journalPour(op),
    date: op.date,
    libelle: op.libelle,
    lignes,
  };
  if (!estEquilibree(ecriture)) throw new ErreurSaisie('Écriture déséquilibrée : débit et crédit diffèrent.');
  return ecriture;
}
