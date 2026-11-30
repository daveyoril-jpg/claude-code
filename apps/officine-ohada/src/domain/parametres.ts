import type { Montant } from './montant';
import type { Identite, Parametres } from './types';

export function identiteParDefaut(): Identite {
  return { raisonSociale: '', nif: '', rccm: '', adresse: '', ville: 'Lastoursville', exploitant: '' };
}

/**
 * Identité lue depuis des paramètres stockés ou reçus : un champ absent prend sa valeur par défaut, un champ
 * qui n'est pas du texte devient vide.
 */
export function lireIdentite(valeur: unknown): Identite {
  const stockee = typeof valeur === 'object' && valeur !== null ? (valeur as Record<string, unknown>) : {};
  const identite = identiteParDefaut();
  for (const cle of Object.keys(identite) as (keyof Identite)[]) {
    if (!(cle in stockee)) continue;
    const v = stockee[cle];
    identite[cle] = typeof v === 'string' ? v : '';
  }
  return identite;
}

export function parametresParDefaut(annee: number): Parametres {
  return {
    pays: 'GA',
    forme: 'entreprise_individuelle',
    regime: 'reel_simplifie',
    systeme: 'SMT',
    seuilSMT: 60_000_000,
    tauxTVA: 18,
    tvaMedicaments: {
      statut: 'exonere',
      aVerifier: true,
      source: 'Loi de finances 2026 (n° 041/2025) — fin d’exonération signalée par Deloitte, à confirmer auprès de la DGI',
    },
    modesPaiement: [
      { id: 'especes', libelle: 'Espèces', compte: '571' },
      { id: 'airtel', libelle: 'Airtel Money', compte: '5521' },
      { id: 'banque', libelle: 'Banque', compte: '521' },
    ],
    exercice: { debut: `${annee}-01-01`, fin: `${annee}-12-31` },
    exercicesClotures: [],
    identite: identiteParDefaut(),
  };
}

/** SMT si le CA HT est strictement inférieur au seuil, sinon système normal. */
export function proposerSysteme(caHT: Montant, p: Parametres): 'SMT' | 'normal' {
  return caHT < p.seuilSMT ? 'SMT' : 'normal';
}
