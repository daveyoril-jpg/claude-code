import { describe, expect, it } from 'vitest';
import { ecritureANouveaux, exerciceSuivant, proposerCloture } from '../domain/cloture';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Ecriture, Immobilisation, LigneEcriture } from '../domain/types';
import { bilan, type LigneEtat } from './bilan';
import { compteResultat } from './compte-resultat';
import { notes, type Note } from './notes';

const ex2026 = { debut: '2026-01-01', fin: '2026-12-31' };
const ex2027 = exerciceSuivant(ex2026);
const comptes = planComptableParDefaut();

const D = (compte: string, m: number): LigneEcriture => ({ compte, debit: m, credit: 0 });
const C = (compte: string, m: number): LigneEcriture => ({ compte, debit: 0, credit: m });
const ecr = (id: string, date: string, lignes: LigneEcriture[], journal: Ecriture['journal'] = 'OD'): Ecriture =>
  ({ id, operationId: null, journal, date, libelle: id, lignes });

const frigo: Immobilisation = {
  id: 'immo-frigo', libelle: 'Réfrigérateur à vaccins', compte: '2441', compteAmortissement: '2844',
  dateAcquisition: '2026-07-01', valeurOrigine: 1_200_000, dureeAnnees: 5,
};

const livre2026: Ecriture[] = [
  ecr('ouverture', '2026-01-01', [D('31', 2_000_000), D('571', 500_000), C('104', 2_500_000)], 'AN'),
  ecr('vente', '2026-03-10', [D('571', 1_000_000), C('70111', 1_000_000)], 'VT'),
  ecr('vente-para', '2026-03-11', [D('571', 80_000), C('70112', 80_000)], 'VT'),
  ecr('commission', '2026-03-12', [D('571', 20_000), C('7071', 20_000)], 'VT'),
  ecr('achat', '2026-04-01', [D('60111', 600_000), C('571', 600_000)], 'AC'),
  ecr('acq-immo-frigo', '2026-07-01', [D('2441', 1_200_000), C('481', 1_200_000)]),
  ecr('apport', '2026-02-01', [D('521', 800_000), C('1041', 800_000)], 'BQ'),
  ecr('logiciel', '2026-03-01', [D('213', 150_000), C('521', 150_000)], 'BQ'),
  ecr('materiel', '2026-05-01', [D('2441', 300_000), C('521', 300_000)], 'BQ'),
  ecr('salaire', '2026-06-30', [D('661', 150_000), C('571', 150_000)]),
  ecr('charges-sociales', '2026-06-30', [D('664', 30_000), C('431', 30_000)]),
  ecr('vente-credit', '2026-11-01', [D('411', 200_000), C('70111', 200_000)], 'VT'),
  ecr('client-avance', '2026-11-02', [D('571', 10_000), C('419', 10_000)], 'CA'),
  ecr('achat-credit', '2026-11-05', [D('60111', 300_000), C('401', 300_000)], 'AC'),
  ecr('avance-fournisseur', '2026-11-06', [D('409', 40_000), C('571', 40_000)], 'CA'),
];

/** Clôture 2026 (stock final 2 300 000, dotation du frigo 120 986) puis à-nouveaux 2027. */
const clotures = () => {
  const p = proposerCloture(livre2026, comptes, [frigo], ex2026, 2_300_000);
  const avecInventaire = [...livre2026, ...p.ecritures];
  const { ecriture } = ecritureANouveaux(avecInventaire, ex2026, '104');
  return [...avecInventaire, ecriture!];
};

const note = (ns: Note[], numero: string) => {
  const n = ns.find((x) => x.numero === numero);
  if (!n) throw new Error(`note ${numero} absente`);
  return n;
};
const ligneNote = (n: Note, compte: string) => {
  const l = n.lignes.find((x) => x[0] === compte);
  if (!l) throw new Error(`compte ${compte} absent de la note ${n.numero}`);
  return l;
};
const total = (n: Note) => ligneNote(n, 'Total');
const rubrique = (lignes: LigneEtat[], code: string) => lignes.find((l) => l.code === code)!;

describe('notes annexes', () => {
  it('livre les notes 3A, 3C, 6, 7, 17, 21 et 27, dans cet ordre', () => {
    const ns = notes(clotures(), comptes, [frigo], ex2026);
    expect(ns.map((n) => n.numero)).toEqual(['3A', '3C', '6', '7', '17', '21', '27']);
    for (const n of ns) {
      expect(n.titre).not.toBe('');
      for (const l of n.lignes) expect(l).toHaveLength(n.colonnes.length);
    }
  });

  it('3A : brut début, acquisitions, sorties, brut fin par compte ; total = brut de AZ', () => {
    const livre = clotures();
    const n = note(notes(livre, comptes, [frigo], ex2026), '3A');
    expect(n.colonnes).toEqual(['Compte', 'Libellé', 'Brut début', 'Acquisitions', 'Sorties', 'Brut fin']);
    expect(ligneNote(n, '213')).toEqual(['213', 'Logiciels et sites internet', 0, 150_000, 0, 150_000]);
    expect(ligneNote(n, '2441')).toEqual(['2441', 'Matériel de bureau', 0, 1_500_000, 0, 1_500_000]);
    expect(total(n)).toEqual(['Total', '', 0, 1_650_000, 0, 1_650_000]);
    expect(rubrique(bilan(livre, comptes, ex2026).actif, 'AZ').brut).toBe(1_650_000);
    expect(n.controles).toEqual([{ libelle: 'Note 3A : brut fin = brut de l’actif immobilisé (AZ)', ok: true, ecart: 0 }]);
  });

  it('3C : début, dotations, reprises, fin par compte 28x ; total = amortissements de AZ', () => {
    const livre = clotures();
    const n = note(notes(livre, comptes, [frigo], ex2026), '3C');
    expect(n.colonnes).toEqual(['Compte', 'Libellé', 'Cumul début', 'Dotations', 'Reprises et sorties', 'Cumul fin']);
    expect(n.lignes).toEqual([
      ['2844', 'Amortissements du matériel et mobilier', 0, 120_986, 0, 120_986],
      ['Total', '', 0, 120_986, 0, 120_986],
    ]);
    expect(rubrique(bilan(livre, comptes, ex2026).actif, 'AZ').amort).toBe(120_986);
    expect(n.controles.every((c) => c.ok)).toBe(true);
  });

  it('3A/3C de l’exercice suivant : début repris des à-nouveaux, acquisition, sortie avec reprise', () => {
    const livre = [
      ...clotures(),
      ecr('materiel-2027', '2027-03-01', [D('2444', 200_000), C('521', 200_000)], 'BQ'),
      // Mise au rebut du matériel acheté 300 000 en 2026, amorti 20 000 : sortie du brut, reprise de l'amortissement.
      ecr('rebut', '2027-06-30', [D('2844', 20_000), D('812', 280_000), C('2441', 300_000)]),
    ];
    const ns = notes(livre, comptes, [frigo], ex2027);
    const n3a = note(ns, '3A');
    expect(ligneNote(n3a, '2441')).toEqual(['2441', 'Matériel de bureau', 1_500_000, 0, 300_000, 1_200_000]);
    expect(ligneNote(n3a, '2444')).toEqual(['2444', 'Mobilier de bureau', 0, 200_000, 0, 200_000]);
    expect(total(n3a)).toEqual(['Total', '', 1_650_000, 200_000, 300_000, 1_550_000]);
    const n3c = note(ns, '3C');
    expect(ligneNote(n3c, '2844')).toEqual(['2844', 'Amortissements du matériel et mobilier', 120_986, 0, 20_000, 100_986]);
    const az = rubrique(bilan(livre, comptes, ex2027).actif, 'AZ');
    expect([az.brut, az.amort]).toEqual([1_550_000, 100_986]);
    expect([...n3a.controles, ...n3c.controles].every((c) => c.ok)).toBe(true);
  });

  it('3C : les dépréciations (29x) sont hors note et hors contrôle', () => {
    const livre = [...clotures(), ecr('deprec', '2026-12-31', [D('691', 50_000), C('2944', 50_000)])];
    const n = note(notes(livre, comptes, [frigo], ex2026), '3C');
    expect(n.lignes.map((l) => l[0])).toEqual(['2844', 'Total']);
    expect(rubrique(bilan(livre, comptes, ex2026).actif, 'AZ').amort).toBe(170_986);
    expect(n.controles.every((c) => c.ok)).toBe(true);
  });

  it('3A : un écart avec le bilan (compte 2x non classé) fait échouer le contrôle', () => {
    const livre = [...clotures(), ecr('frais', '2026-12-31', [D('201', 10_000), C('521', 10_000)])];
    const n = note(notes(livre, comptes, [frigo], ex2026), '3A');
    expect(n.controles[0]).toMatchObject({ ok: false, ecart: 10_000 });
  });

  it('6 : stock début, fin, variation = variation de stocks du compte de résultat (RB)', () => {
    const livre = clotures();
    const n = note(notes(livre, comptes, [frigo], ex2026), '6');
    expect(n.colonnes).toEqual(['Compte', 'Libellé', 'Stock début', 'Stock fin', 'Variation']);
    expect(n.lignes).toEqual([['31', 'Marchandises', 2_000_000, 2_300_000, -300_000], ['Total', '', 2_000_000, 2_300_000, -300_000]]);
    const rb = rubrique(compteResultat(livre, comptes, ex2026).lignes, 'RB').net;
    expect(rb).toBe(-300_000);
    expect(n.controles).toEqual([{ libelle: 'Note 6 : variation = variation de stocks (RB)', ok: true, ecart: 0 }]);
  });

  it('6 : avant inventaire, stock fin = stock début et variation nulle', () => {
    const n = note(notes(livre2026, comptes, [frigo], ex2026), '6');
    expect(total(n)).toEqual(['Total', '', 2_000_000, 2_000_000, 0]);
    expect(n.controles.every((c) => c.ok)).toBe(true);
  });

  it('7 et 17 : soldes débiteurs des clients (hors 419), créditeurs des fournisseurs (hors 409)', () => {
    const ns = notes(clotures(), comptes, [frigo], ex2026);
    expect(note(ns, '7').lignes).toEqual([['411', 'Clients', 200_000], ['Total', '', 200_000]]);
    expect(note(ns, '17').lignes).toEqual([['401', 'Fournisseurs', 300_000], ['Total', '', 300_000]]);
    expect(note(ns, '7').colonnes).toEqual(['Compte', 'Libellé', 'Solde']);
  });

  it('21 : chiffre d’affaires par compte 70x, total = XB = TA + TB + TC + TD', () => {
    const livre = clotures();
    const n = note(notes(livre, comptes, [frigo], ex2026), '21');
    expect(n.colonnes).toEqual(['Compte', 'Libellé', 'Montant']);
    expect(n.lignes).toEqual([
      ['70111', 'Ventes de médicaments', 1_200_000],
      ['70112', 'Ventes de parapharmacie', 80_000],
      ['7071', 'Compte non répertorié', 20_000],
      ['Total', '', 1_300_000],
    ]);
    const cr = compteResultat(livre, comptes, ex2026).lignes;
    const xb = rubrique(cr, 'XB').net;
    expect(xb).toBe(['TA', 'TB', 'TC', 'TD'].reduce((t, c) => t + rubrique(cr, c).net, 0));
    expect(xb).toBe(1_300_000);
    expect(n.controles).toEqual([{ libelle: 'Note 21 : total = chiffre d’affaires (XB)', ok: true, ecart: 0 }]);
  });

  it('27 : charges de personnel par compte 66x, total = RK', () => {
    const livre = clotures();
    const n = note(notes(livre, comptes, [frigo], ex2026), '27');
    expect(n.lignes).toEqual([
      ['661', 'Rémunérations du personnel', 150_000],
      ['664', 'Charges sociales', 30_000],
      ['Total', '', 180_000],
    ]);
    expect(rubrique(compteResultat(livre, comptes, ex2026).lignes, 'RK').net).toBe(180_000);
    expect(n.controles).toEqual([{ libelle: 'Note 27 : total = charges de personnel (RK)', ok: true, ecart: 0 }]);
  });

  it('n’utilise que les écritures de l’exercice (R12) : 21 et 27 de 2027 ne reprennent pas 2026', () => {
    const livre = [...clotures(), ecr('vente-2027', '2027-02-01', [D('571', 5_000), C('70111', 5_000)], 'VT')];
    const ns = notes(livre, comptes, [frigo], ex2027);
    expect(note(ns, '21').lignes).toEqual([['70111', 'Ventes de médicaments', 5_000], ['Total', '', 5_000]]);
    expect(note(ns, '27').lignes).toEqual([['Total', '', 0]]);
    expect(note(ns, '6').lignes).toEqual([['31', 'Marchandises', 2_300_000, 2_300_000, 0], ['Total', '', 2_300_000, 2_300_000, 0]]);
  });
});
