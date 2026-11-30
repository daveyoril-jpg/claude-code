import { describe, expect, it } from 'vitest';
import { ecritureANouveaux, exerciceSuivant, proposerCloture } from '../domain/cloture';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Ecriture, LigneEcriture } from '../domain/types';
import { etatRecettesDepenses } from './smt';

const ex2026 = { debut: '2026-01-01', fin: '2026-12-31' };
const ex2027 = exerciceSuivant(ex2026);
const comptes = planComptableParDefaut();

const D = (compte: string, m: number): LigneEcriture => ({ compte, debit: m, credit: 0 });
const C = (compte: string, m: number): LigneEcriture => ({ compte, debit: 0, credit: m });
const ecr = (id: string, date: string, lignes: LigneEcriture[], journal: Ecriture['journal'] = 'OD'): Ecriture =>
  ({ id, operationId: null, journal, date, libelle: id, lignes });

/** Officine au SMT : caisse 300 000 et stock à l'ouverture ; ventes en espèces et Airtel Money. */
const livre2026: Ecriture[] = [
  ecr('ouverture', '2026-01-01', [D('31', 1_000_000), D('571', 300_000), C('104', 1_300_000)], 'AN'),
  ecr('vente-jour', '2026-03-10', [D('571', 400_000), D('5521', 250_000), C('70111', 650_000)], 'VT'),
  ecr('apport', '2026-02-01', [D('521', 500_000), C('1041', 500_000)], 'BQ'),
  ecr('achat', '2026-04-01', [D('60111', 350_000), C('571', 350_000)], 'AC'),
  ecr('loyer', '2026-05-01', [D('6222', 100_000), C('521', 100_000)], 'BQ'),
  ecr('vente-credit', '2026-11-01', [D('411', 200_000), C('70111', 200_000)], 'VT'),
  ecr('achat-credit', '2026-11-05', [D('60111', 120_000), C('401', 120_000)], 'AC'),
  // Versement d'espèces à la banque : virement interne, ni recette ni dépense.
  ecr('versement', '2026-06-01', [D('521', 150_000), C('571', 150_000)], 'BQ'),
];

const montants = (lignes: { libelle: string; montant: number }[]) =>
  Object.fromEntries(lignes.map((l) => [l.libelle, l.montant]));
const CONTROLE = 'Trésorerie début + recettes − dépenses = trésorerie fin';

describe('état des recettes et des dépenses (système minimal de trésorerie)', () => {
  it('recettes = ventes encaissées (espèces + Airtel) + apport ; dépenses = achats payés + loyer ; contrôle ok', () => {
    const e = etatRecettesDepenses(livre2026, comptes, ex2026);
    expect(e.recettes).toEqual([
      { libelle: 'Ventes', montant: 650_000 },
      { libelle: "Apports de l'exploitant", montant: 500_000 },
    ]);
    expect(e.depenses).toEqual([
      { libelle: 'Achats et règlements fournisseurs', montant: 350_000 },
      { libelle: 'Charges externes et impôts', montant: 100_000 },
    ]);
    expect(e.totalRecettes).toBe(1_150_000);
    expect(e.totalDepenses).toBe(450_000);
    expect(e.resultat).toBe(700_000);
    expect(e.tresorerieDebut).toBe(300_000);
    expect(e.tresorerieFin).toBe(1_000_000);
    expect(e.controles).toEqual([{ libelle: CONTROLE, ok: true, ecart: 0 }]);
  });

  it('une vente à crédit non encaissée n’est pas une recette ; son encaissement l’est', () => {
    const avant = etatRecettesDepenses(livre2026, comptes, ex2026);
    expect(montants(avant.recettes)['Encaissements clients']).toBeUndefined();
    const apres = etatRecettesDepenses(
      [...livre2026, ecr('reglement-client', '2026-12-01', [D('5521', 200_000), C('411', 200_000)], 'CA')], comptes, ex2026);
    expect(montants(apres.recettes)['Encaissements clients']).toBe(200_000);
    expect(montants(apres.recettes).Ventes).toBe(650_000);
    expect(apres.controles[0].ok).toBe(true);
  });

  it('classe chaque contrepartie : emprunt, remboursement, personnel, investissement, prélèvement, impôts, autres', () => {
    const livre = [
      ...livre2026,
      ecr('emprunt', '2026-02-15', [D('521', 1_000_000), C('162', 1_000_000)], 'BQ'),
      ecr('echeance', '2026-08-15', [D('162', 100_000), D('671', 10_000), C('521', 110_000)], 'BQ'),
      ecr('salaire', '2026-06-30', [D('661', 80_000), C('571', 80_000)], 'CA'),
      ecr('cnss', '2026-07-15', [D('431', 20_000), C('521', 20_000)], 'BQ'),
      ecr('frigo', '2026-07-01', [D('2441', 300_000), C('521', 300_000)], 'BQ'),
      ecr('paiement-481', '2026-09-01', [D('481', 50_000), C('521', 50_000)], 'BQ'),
      ecr('prelevement', '2026-09-01', [D('1047', 40_000), C('571', 40_000)], 'CA'),
      ecr('tva', '2026-10-15', [D('4441', 15_000), C('521', 15_000)], 'BQ'),
      ecr('patente', '2026-03-31', [D('641', 25_000), C('521', 25_000)], 'BQ'),
      ecr('reglement-fournisseur', '2026-12-05', [D('401', 120_000), C('521', 120_000)], 'BQ'),
      ecr('interets-recus', '2026-12-20', [D('521', 5_000), C('771', 5_000)], 'BQ'),
    ];
    const e = etatRecettesDepenses(livre, comptes, ex2026);
    expect(e.recettes).toEqual([
      { libelle: 'Ventes', montant: 650_000 },
      { libelle: "Apports de l'exploitant", montant: 500_000 },
      { libelle: 'Emprunts reçus', montant: 1_000_000 },
      { libelle: 'Autres recettes', montant: 5_000 },
    ]);
    expect(e.depenses).toEqual([
      { libelle: 'Achats et règlements fournisseurs', montant: 470_000 },
      { libelle: 'Charges externes et impôts', montant: 125_000 },
      { libelle: 'Personnel et charges sociales', montant: 100_000 },
      { libelle: 'Investissements', montant: 350_000 },
      { libelle: "Remboursements d'emprunts", montant: 100_000 },
      { libelle: "Prélèvements de l'exploitant", montant: 40_000 },
      { libelle: 'Impôts et TVA', montant: 15_000 },
      { libelle: 'Autres dépenses', montant: 10_000 },
    ]);
    expect(e.controles[0]).toEqual({ libelle: CONTROLE, ok: true, ecart: 0 });
  });

  it('répartit au prorata des contreparties, la dernière absorbant l’arrondi', () => {
    // Encaissement net de 100 (caisse 1 000 entrée, banque 900 sortie) contre trois produits de 1/3 chacun.
    const livre = [
      ...livre2026,
      ecr('mixte', '2026-12-10', [
        D('571', 1_000), C('521', 900), C('70111', 34), C('4431', 33), C('771', 33),
      ]),
    ];
    const e = etatRecettesDepenses(livre, comptes, ex2026);
    const r = montants(e.recettes);
    expect(r.Ventes).toBe(650_000 + 34);
    expect(r['Impôts et TVA']).toBe(33);
    expect(r['Autres recettes']).toBe(33);
    expect(e.totalRecettes).toBe(1_150_100);
    expect(e.controles[0].ok).toBe(true);

    // Vente encaissée en partie (100 sur 300, le reste à crédit) contre trois comptes de 100 : 100 / 3 arrondi.
    const arrondi = etatRecettesDepenses([
      ecr('ouverture', '2026-01-01', [D('571', 10), C('104', 10)], 'AN'),
      ecr('partielle', '2026-06-01', [D('571', 100), D('411', 200), C('70111', 100), C('4431', 100), C('771', 100)], 'VT'),
    ], comptes, ex2026);
    expect(arrondi.recettes).toEqual([
      { libelle: 'Ventes', montant: 33 },
      { libelle: 'Impôts et TVA', montant: 33 },
      { libelle: 'Autres recettes', montant: 34 },
    ]);
    expect(arrondi.totalRecettes).toBe(100);
    expect(arrondi.depenses).toEqual([]);
    expect(arrondi.controles[0].ok).toBe(true);
  });

  it('exercice suivant : trésorerie de début reprise des à-nouveaux, mouvements 2026 exclus (R12)', () => {
    const p = proposerCloture(livre2026, comptes, [], ex2026, 1_000_000);
    const avecInventaire = [...livre2026, ...p.ecritures];
    const { ecriture } = ecritureANouveaux(avecInventaire, ex2026, '104');
    const livre = [...avecInventaire, ecriture!, ecr('vente-2027', '2027-01-15', [D('571', 70_000), C('70111', 70_000)], 'VT')];
    const e = etatRecettesDepenses(livre, comptes, ex2027);
    expect(e.tresorerieDebut).toBe(1_000_000);
    expect(e.recettes).toEqual([{ libelle: 'Ventes', montant: 70_000 }]);
    expect(e.depenses).toEqual([]);
    expect(e.tresorerieFin).toBe(1_070_000);
    expect(e.controles[0].ok).toBe(true);
  });
});
