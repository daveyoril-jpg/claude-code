import { describe, expect, it } from 'vitest';
import {
  anneeExercice, ecritureANouveaux, ecrituresAnterieures, ecrituresDeLExercice, exerciceSuivant, proposerCloture,
} from './cloture';
import { ErreurSaisie, estEquilibree } from './ecritures';
import { planComptableParDefaut } from './plan-comptable';
import type { Ecriture, Immobilisation, LigneEcriture } from './types';

const ex2026 = { debut: '2026-01-01', fin: '2026-12-31' };
const comptes = planComptableParDefaut();

const D = (compte: string, m: number): LigneEcriture => ({ compte, debit: m, credit: 0 });
const C = (compte: string, m: number): LigneEcriture => ({ compte, debit: 0, credit: m });
const ecr = (id: string, date: string, lignes: LigneEcriture[], journal: Ecriture['journal'] = 'OD'): Ecriture =>
  ({ id, operationId: null, journal, date, libelle: id, lignes });

const frigo: Immobilisation = {
  id: 'immo-frigo', libelle: 'Réfrigérateur à vaccins', compte: '2441', compteAmortissement: '2844',
  dateAcquisition: '2026-07-01', valeurOrigine: 1_200_000, dureeAnnees: 5,
};

/** Exercice 2026 : ouverture (stock 2 000 000), une vente, un achat, l'acquisition du frigo à crédit. */
const livre2026: Ecriture[] = [
  ecr('ouverture', '2026-01-01', [D('31', 2_000_000), D('571', 500_000), C('104', 2_500_000)], 'AN'),
  ecr('vente', '2026-03-10', [D('571', 1_000_000), C('70111', 1_000_000)], 'VT'),
  ecr('achat', '2026-04-01', [D('60111', 600_000), C('571', 600_000)], 'AC'),
  ecr('acq-immo-frigo', '2026-07-01', [D('2441', 1_200_000), C('481', 1_200_000)]),
];

describe('exerciceSuivant', () => {
  it('année civile', () => {
    expect(exerciceSuivant(ex2026)).toEqual({ debut: '2027-01-01', fin: '2027-12-31' });
  });
  it('exercice décalé et premier exercice court', () => {
    expect(exerciceSuivant({ debut: '2025-07-01', fin: '2026-06-30' })).toEqual({ debut: '2026-07-01', fin: '2027-06-30' });
    expect(exerciceSuivant({ debut: '2026-03-15', fin: '2026-12-31' })).toEqual({ debut: '2027-01-01', fin: '2027-12-31' });
  });
  it('début au 29 février : fin la veille du 1er mars suivant', () => {
    expect(exerciceSuivant({ debut: '2027-03-01', fin: '2028-02-28' })).toEqual({ debut: '2028-02-29', fin: '2029-02-28' });
  });
  it("l'année d'un exercice est celle de sa fin", () => {
    expect(anneeExercice(ex2026)).toBe('2026');
    expect(anneeExercice({ debut: '2025-07-01', fin: '2026-06-30' })).toBe('2026');
  });
});

describe('proposerCloture', () => {
  it('variation de stock en deux écritures OD au 31/12 : net 6031 créditeur de 300 000', () => {
    const p = proposerCloture(livre2026, comptes, [], ex2026, 2_300_000);
    expect(p.stockInitial).toBe(2_000_000);
    expect(p.stockFinal).toBe(2_300_000);
    const [si, sf] = p.ecritures;
    expect(si).toMatchObject({
      id: 'cl-2026-stock-si', journal: 'OD', date: '2026-12-31', operationId: null,
      lignes: [D('6031', 2_000_000), C('31', 2_000_000)],
    });
    expect(sf).toMatchObject({
      id: 'cl-2026-stock-sf', journal: 'OD', date: '2026-12-31', operationId: null,
      lignes: [D('31', 2_300_000), C('6031', 2_300_000)],
    });
    const net6031 = p.ecritures.flatMap((e) => e.lignes).filter((l) => l.compte === '6031')
      .reduce((s, l) => s + l.debit - l.credit, 0);
    expect(net6031).toBe(-300_000);
    for (const e of p.ecritures) expect(estEquilibree(e)).toBe(true);
  });

  it('dotation : 681 D / 2844 C au prorata (184 jours sur 1 825)', () => {
    const p = proposerCloture(livre2026, comptes, [frigo], ex2026, 2_300_000);
    const dot = p.ecritures.find((e) => e.id === 'cl-2026-dot-immo-frigo')!;
    expect(dot).toMatchObject({ journal: 'OD', date: '2026-12-31', lignes: [D('681', 120_986), C('2844', 120_986)] });
    expect(p.resultatAvant).toBe(400_000);
    expect(p.resultatApres).toBe(400_000 + 300_000 - 120_986);
    expect(p.comptesACreer).toEqual([]);
  });

  it('ignore une dotation nulle (bien acquis après la fin) et les écritures de stock nulles', () => {
    const futur = { ...frigo, id: 'immo-futur', dateAcquisition: '2027-02-01' };
    const sansStock = livre2026.filter((e) => e.id !== 'ouverture');
    const p = proposerCloture(sansStock, comptes, [futur], ex2026, 0);
    expect(p.stockInitial).toBe(0);
    expect(p.ecritures).toEqual([]);
  });

  it('stock initial réparti sur plusieurs comptes 31x : chaque compte est soldé', () => {
    const ouverture = ecr('ouverture', '2026-01-01', [D('311', 700_000), D('312', 300_000), C('104', 1_000_000)], 'AN');
    const p = proposerCloture([ouverture], [...comptes, { numero: '311', libelle: 'A', classe: 3 }, { numero: '312', libelle: 'B', classe: 3 }], [], ex2026, 0);
    expect(p.stockInitial).toBe(1_000_000);
    expect(p.ecritures).toHaveLength(1);
    expect(p.ecritures[0].lignes).toEqual([D('6031', 1_000_000), C('311', 700_000), C('312', 300_000)]);
  });

  it("inventaire intermédiaire en cours d'exercice : l'annulation solde tout le 31 de l'exercice", () => {
    // OD du 30/06 : stock constaté à 2 300 000 (31 D / 6031 C 300 000) avant l'inventaire de fin d'exercice.
    const livre = [...livre2026, ecr('inv-juin', '2026-06-30', [D('31', 300_000), C('6031', 300_000)])];
    const p = proposerCloture(livre, comptes, [], ex2026, 2_500_000);
    expect(p.stockInitial).toBe(2_000_000); // ouverture : affichage seulement
    expect(p.ecritures[0]).toMatchObject({ id: 'cl-2026-stock-si', lignes: [D('6031', 2_300_000), C('31', 2_300_000)] });
    const apres = [...livre, ...p.ecritures];
    expect(apres.flatMap((e) => e.lignes).filter((l) => l.compte === '31').reduce((s, l) => s + l.debit - l.credit, 0))
      .toBe(2_500_000);
    // Variation totale : 2 000 000 − 2 500 000 = −500 000 ; résultat 400 000 + 500 000.
    expect(p.resultatApres).toBe(900_000);
  });

  it("stock final sur le premier compte 31x quand le 31 n'existe pas", () => {
    const sans31 = [...comptes.filter((c) => c.numero !== '31'), { numero: '3111', libelle: 'Médicaments', classe: 3 }];
    const p = proposerCloture([], sans31, [], ex2026, 50_000);
    expect(p.ecritures[0].lignes).toEqual([D('3111', 50_000), C('6031', 50_000)]);
  });

  it('propose de créer le compte 28x absent du plan', () => {
    const vehicule = { ...frigo, id: 'immo-v', compte: '2451', compteAmortissement: '28451' };
    const p = proposerCloture([], comptes, [vehicule], ex2026, 0);
    const libelle2451 = comptes.find((c) => c.numero === '2451')?.libelle;
    expect(p.comptesACreer).toEqual([{ numero: '28451', libelle: `Amortissements — ${libelle2451}`, classe: 2 }]);
  });

  it('refuse un stock final négatif ou non entier', () => {
    expect(() => proposerCloture([], comptes, [], ex2026, -1)).toThrow(ErreurSaisie);
    expect(() => proposerCloture([], comptes, [], ex2026, 10.5)).toThrow(ErreurSaisie);
  });
});

describe('ecritureANouveaux', () => {
  it('à-nouveaux équilibrés : classes 1 à 5 et résultat au compte choisi', () => {
    const p = proposerCloture(livre2026, comptes, [frigo], ex2026, 2_300_000);
    const { ecriture, resultat } = ecritureANouveaux([...livre2026, ...p.ecritures], ex2026, '104');
    expect(resultat).toBe(579_014);
    expect(ecriture).toMatchObject({ id: 'an-2027', journal: 'AN', date: '2027-01-01', operationId: null });
    expect(estEquilibree(ecriture!)).toBe(true);
    expect(ecriture!.lignes).toEqual([
      C('104', 2_500_000), D('2441', 1_200_000), C('2844', 120_986), D('31', 2_300_000),
      C('481', 1_200_000), D('571', 900_000), C('104', 579_014),
    ]);
  });

  it('perte : résultat au débit', () => {
    const livre = [ecr('dep', '2026-05-01', [D('6222', 100_000), C('571', 100_000)])];
    const { ecriture, resultat } = ecritureANouveaux(livre, ex2026, '13');
    expect(resultat).toBe(-100_000);
    expect(ecriture!.lignes).toEqual([C('571', 100_000), D('13', 100_000)]);
  });

  it("après une première clôture, ignore les écritures antérieures reprises par l'à-nouveau", () => {
    const ex2027 = exerciceSuivant(ex2026);
    const an2027 = ecr('an-2027', '2027-01-01', [D('571', 900_000), C('104', 900_000)], 'AN');
    const livre = [...livre2026, an2027, ecr('v27', '2027-02-01', [D('571', 50_000), C('70111', 50_000)], 'VT')];
    expect(ecrituresDeLExercice(livre, ex2027).map((e) => e.id)).toEqual(['an-2027', 'v27']);
    const { ecriture, resultat } = ecritureANouveaux(livre, ex2027, '104');
    expect(resultat).toBe(50_000);
    expect(ecriture).toMatchObject({ id: 'an-2028', date: '2028-01-01' });
    expect(ecriture!.lignes).toEqual([C('104', 900_000), D('571', 950_000), C('104', 50_000)]);
  });

  it("premier exercice : seules les écritures du début à la fin comptent, plus l'ouverture même datée d'avant", () => {
    const ouverture = ecr('ouverture', '2025-12-31', [D('571', 500_000), C('104', 500_000)], 'AN');
    const ancienne = ecr('v25', '2025-11-02', [D('571', 10_000), C('70111', 10_000)], 'VT');
    const livre = [ouverture, ancienne, ...livre2026.filter((e) => e.id !== 'ouverture')];
    expect(ecrituresDeLExercice(livre, ex2026).map((e) => e.id)).toEqual(['ouverture', 'vente', 'achat', 'acq-immo-frigo']);
    expect(ecrituresAnterieures(livre, ex2026).map((e) => e.id)).toEqual(['v25']);
    const { ecriture } = ecritureANouveaux(livre, ex2026, '104');
    expect(estEquilibree(ecriture!)).toBe(true);
    expect(ecriture!.lignes.find((l) => l.compte === '571')).toEqual(D('571', 900_000));
  });

  it('après une clôture, les écritures des exercices clôturés ne sont pas « antérieures »', () => {
    const an2027 = ecr('an-2027', '2027-01-01', [D('571', 900_000), C('104', 900_000)], 'AN');
    expect(ecrituresAnterieures([...livre2026, an2027], exerciceSuivant(ex2026))).toEqual([]);
  });

  it('ignore les écritures postérieures à la fin', () => {
    const livre = [ecr('v27', '2027-02-01', [D('571', 50_000), C('70111', 50_000)], 'VT')];
    expect(ecritureANouveaux(livre, ex2026, '104')).toEqual({ ecriture: null, resultat: 0 });
  });
});
