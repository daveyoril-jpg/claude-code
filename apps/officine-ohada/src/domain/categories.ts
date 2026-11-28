import type { Categorie } from './types';

export function categoriesParDefaut(): Categorie[] {
  return [
    { id: 'achat_medicaments', libelle: 'Achat de médicaments', type: 'achat', compte: '60111', tva: 'exonere', medicament: true },
    { id: 'achat_parapharmacie', libelle: 'Achat de parapharmacie', type: 'achat', compte: '60112', tva: 'taxable' },
    { id: 'vente_medicaments', libelle: 'Vente de médicaments', type: 'vente_jour', compte: '70111', tva: 'exonere', medicament: true },
    { id: 'vente_parapharmacie', libelle: 'Vente de parapharmacie', type: 'vente_jour', compte: '70112', tva: 'taxable' },
    { id: 'depense_loyer', libelle: 'Loyer', type: 'depense', compte: '6222', tva: 'exonere' },
    { id: 'depense_electricite', libelle: 'Électricité', type: 'depense', compte: '6052', tva: 'exonere' },
    { id: 'depense_eau', libelle: 'Eau', type: 'depense', compte: '6051', tva: 'exonere' },
    { id: 'depense_telephone', libelle: 'Téléphone', type: 'depense', compte: '6281', tva: 'exonere' },
    { id: 'depense_salaires', libelle: 'Salaires', type: 'depense', compte: '661', tva: 'exonere' },
    { id: 'depense_charges_sociales', libelle: 'Charges sociales', type: 'depense', compte: '664', tva: 'exonere' },
    { id: 'depense_impots', libelle: 'Impôts et taxes', type: 'depense', compte: '641', tva: 'exonere' },
    { id: 'depense_frais_bancaires', libelle: 'Frais bancaires', type: 'depense', compte: '631', tva: 'exonere' },
    { id: 'apport', libelle: "Apport de l'exploitant", type: 'apport_exploitant', compte: '1041', tva: 'exonere' },
    { id: 'prelevement', libelle: "Prélèvement de l'exploitant", type: 'prelevement_exploitant', compte: '1047', tva: 'exonere' },
    { id: 'vente_credit_medicaments', libelle: 'Vente de médicaments à crédit', type: 'vente_credit', compte: '70111', tva: 'exonere', medicament: true },
    { id: 'reglement_fournisseur', libelle: 'Règlement fournisseur', type: 'reglement_fournisseur', compte: '401', tva: 'exonere' },
    { id: 'encaissement_client', libelle: 'Encaissement client', type: 'encaissement_client', compte: '411', tva: 'exonere' },
  ];
}
