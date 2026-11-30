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

/** Identité de l'officine, reprise en en-tête des états exportés. */
export interface Identite {
  raisonSociale: string;
  nif: string;
  rccm: string;
  adresse: string;
  ville: string;
  exploitant: string;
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
  /** Années (celle de la date de fin) des exercices clôturés, dans l'ordre des clôtures. */
  exercicesClotures: string[];
  /** Dates réelles de chaque exercice clôturé, par année (celle de la date de fin), enregistrées à la clôture. */
  exercicesDates: Record<string, { debut: string; fin: string }>;
  identite: Identite;
}

export interface Operation {
  id: string;
  date: string;
  type: TypeOperation;
  categorieId: string;
  libelle: string;
  montantTTC: Montant;
  /** Vide pour un achat/dépense/vente à crédit (le tiers est alors obligatoire pour achat/dépense). */
  repartition: { modeId: string; montant: Montant }[];
  tiers?: string;
  source: 'saisie' | 'import';
  empreinteImport?: string;
}

export interface LigneEcriture { compte: string; debit: Montant; credit: Montant }

export interface Ecriture {
  id: string;
  operationId: string | null;
  journal: 'AC' | 'VT' | 'CA' | 'BQ' | 'OD' | 'AN';
  date: string;
  libelle: string;
  lignes: LigneEcriture[];
}

/** Bien inscrit au registre des immobilisations (amortissement linéaire). */
export interface Immobilisation {
  id: string;
  libelle: string;
  /** Compte d'immobilisation (classe 2, hors 28/29). */
  compte: string;
  /** Compte d'amortissement (28x). */
  compteAmortissement: string;
  dateAcquisition: string;
  valeurOrigine: Montant;
  dureeAnnees: number;
  dateSortie?: string;
  maj?: string;
}
