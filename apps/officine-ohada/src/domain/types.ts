import type { Montant } from './montant';

export interface Compte { numero: string; libelle: string; classe: number }

export type ModePaiement = { id: string; libelle: string; compte: string };

export type TypeOperation =
  | 'achat' | 'vente_jour' | 'depense' | 'apport_exploitant' | 'prelevement_exploitant'
  | 'vente_credit' | 'reglement_fournisseur' | 'encaissement_client';

export interface Categorie {
  id: string;
  libelle: string;
  type: TypeOperation;
  compte: string;
  tva: 'exonere' | 'taxable';
  /** Catégorie dont la TVA suit parametres.tvaMedicaments. */
  medicament?: boolean;
}

export interface Parametres {
  pays: 'GA';
  forme: 'entreprise_individuelle' | 'societe';
  regime: 'reel_simplifie' | 'reel_normal' | 'autre';
  systeme: 'SMT' | 'normal';
  seuilSMT: Montant;
  tauxTVA: number;
  tvaMedicaments: { statut: 'exonere' | 'taxable'; aVerifier: boolean; source: string };
  modesPaiement: ModePaiement[];
  exercice: { debut: string; fin: string };
}
