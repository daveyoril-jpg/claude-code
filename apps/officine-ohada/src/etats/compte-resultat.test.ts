import { describe, expect, it } from 'vitest';
import { ecritureANouveaux, exerciceSuivant, proposerCloture } from '../domain/cloture';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Ecriture, Immobilisation, LigneEcriture } from '../domain/types';
import { bilan, type LigneEtat } from './bilan';
import { compteResultat, controleResultat } from './compte-resultat';
import { RUBRIQUES } from './referentiel';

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

/** Jeu de la Task 4 (ouverture, vente, achat, frigo à crédit), plus un loyer et un salaire. */
const livre2026: Ecriture[] = [
  ecr('ouverture', '2026-01-01', [D('31', 2_000_000), D('571', 500_000), C('104', 2_500_000)], 'AN'),
  ecr('vente', '2026-03-10', [D('571', 1_000_000), C('70111', 1_000_000)], 'VT'),
  ecr('achat', '2026-04-01', [D('60111', 600_000), C('571', 600_000)], 'AC'),
  ecr('acq-immo-frigo', '2026-07-01', [D('2441', 1_200_000), C('481', 1_200_000)]),
  ecr('loyer', '2026-05-01', [D('6222', 100_000), C('571', 100_000)]),
  ecr('salaire', '2026-06-30', [D('661', 150_000), C('571', 150_000)]),
];

/** Clôture 2026 (stock final 2 300 000, dotation du frigo) puis à-nouveaux 2027. */
const clotures = () => {
  const p = proposerCloture(livre2026, comptes, [frigo], ex2026, 2_300_000);
  const avecInventaire = [...livre2026, ...p.ecritures];
  const { ecriture } = ecritureANouveaux(avecInventaire, ex2026, '104');
  return [...avecInventaire, ecriture!];
};

// Calcul à la main : vente 1 000 000 ; achats 600 000 ; variation de stock 2 000 000 − 2 300 000 = −300 000 ;
// marge 700 000 ; loyer 100 000 → VA 600 000 ; salaire 150 000 → EBE 450 000 ; dotation 120 986.
const RESULTAT_2026 = 450_000 - 120_986;

const ligne = (lignes: LigneEtat[], code: string) => {
  const l = lignes.find((x) => x.code === code);
  if (!l) throw new Error(`rubrique ${code} absente`);
  return l;
};
const CONTROLE_RESULTAT = 'Résultat du bilan = résultat du compte de résultat';
const NON_CLASSES = 'Comptes de gestion non classés';

describe('compte de résultat', () => {
  it('jeu de la Task 4 clôturé : rubriques et soldes intermédiaires XA…XI', () => {
    const { lignes } = compteResultat(clotures(), comptes, ex2026);
    expect(ligne(lignes, 'TA')).toEqual({ code: 'TA', libelle: expect.any(String), net: 1_000_000, netN1: null });
    expect(ligne(lignes, 'RA').net).toBe(600_000);
    expect(ligne(lignes, 'RB').net).toBe(-300_000);
    expect(ligne(lignes, 'XA')).toMatchObject({ net: 700_000, total: true });
    expect(ligne(lignes, 'XB').net).toBe(1_000_000);
    expect(ligne(lignes, 'RH').net).toBe(100_000);
    expect(ligne(lignes, 'XC').net).toBe(600_000);
    expect(ligne(lignes, 'RK').net).toBe(150_000);
    expect(ligne(lignes, 'XD').net).toBe(450_000);
    expect(ligne(lignes, 'RL').net).toBe(120_986);
    expect(ligne(lignes, 'XE').net).toBe(RESULTAT_2026);
    expect(ligne(lignes, 'XF').net).toBe(0);
    expect(ligne(lignes, 'XI')).toMatchObject({ net: RESULTAT_2026, total: true });
  });

  it('lignes dans l’ordre officiel, sans colonnes brut/amort.', () => {
    const { lignes } = compteResultat(livre2026, comptes, ex2026);
    expect(lignes.map((l) => l.code)).toEqual(RUBRIQUES.filter((r) => r.etat === 'resultat').map((r) => r.code));
    expect(lignes.every((l) => l.brut === undefined && l.amort === undefined)).toBe(true);
    expect(lignes.filter((l) => l.total).map((l) => l.code)).toEqual(['XA', 'XB', 'XC', 'XD', 'XE', 'XF', 'XG', 'XH', 'XI']);
  });

  it('XI = CJ du bilan, avant et après clôture', () => {
    for (const livre of [livre2026, clotures()]) {
      const b = bilan(livre, comptes, ex2026);
      const cr = compteResultat(livre, comptes, ex2026);
      expect(ligne(cr.lignes, 'XI').net).toBe(ligne(b.passif, 'CJ').net);
      expect(controleResultat(b, cr)).toEqual({ libelle: CONTROLE_RESULTAT, ok: true, ecart: 0 });
      expect(cr.controles).toEqual([{ libelle: NON_CLASSES, ok: true, ecart: 0 }]);
      expect(cr.nonClasses).toEqual([]);
    }
  });

  it('premier exercice sans chiffres N-1 : toutes les lignes à null (affichées « — »)', () => {
    const { lignes } = compteResultat(clotures(), comptes, ex2026);
    expect(lignes.every((l) => l.netN1 === null)).toBe(true);
  });

  it('premier exercice avec n1 = { TA } : TA repris, toutes les autres lignes à null', () => {
    const { lignes } = compteResultat(clotures(), comptes, ex2026, { TA: 40_000_000 });
    expect(ligne(lignes, 'TA').netN1).toBe(40_000_000);
    expect(lignes.filter((l) => l.code !== 'TA').every((l) => l.netN1 === null)).toBe(true);
  });

  it('n1 saisi : un total non saisi est recalculé seulement si toutes ses composantes sont connues', () => {
    const { lignes } = compteResultat(livre2026, comptes, ex2026, {
      TA: 40_000_000, RA: 30_000_000, RB: -500_000, XI: 2_000_000, XG: 1_900_000,
    });
    expect(ligne(lignes, 'XA').netN1).toBe(40_000_000 - 30_000_000 + 500_000);
    expect(ligne(lignes, 'XB').netN1).toBeNull(); // TB, TC, TD inconnus
    expect(ligne(lignes, 'XC').netN1).toBeNull();
    expect(ligne(lignes, 'XG').netN1).toBe(1_900_000); // saisi
    expect(ligne(lignes, 'XI').netN1).toBe(2_000_000); // saisi, l'emporte sur le calcul
    expect(ligne(lignes, 'RC').netN1).toBeNull();
  });

  it('n1 saisi complet pour un total : XF calculé à partir de TK, TL, TM, RM, RN', () => {
    const { lignes } = compteResultat(livre2026, comptes, ex2026, { TK: 10_000, TL: 0, TM: 0, RM: 25_000, RN: 0 });
    expect(ligne(lignes, 'XF').netN1).toBe(-15_000);
  });

  it("exercice 2027 : N-1 calculé sur les écritures 2026 ; les chiffres saisis sont alors ignorés", () => {
    const livre = [...clotures(), ecr('v27', '2027-02-01', [D('571', 50_000), C('70111', 50_000)], 'VT')];
    const { lignes } = compteResultat(livre, comptes, ex2027, { TA: 40_000_000 });
    expect(ligne(lignes, 'TA')).toMatchObject({ net: 50_000, netN1: 1_000_000 });
    expect(ligne(lignes, 'RB')).toMatchObject({ net: 0, netN1: -300_000 });
    expect(ligne(lignes, 'RL')).toMatchObject({ net: 0, netN1: 120_986 });
    expect(ligne(lignes, 'XI')).toMatchObject({ net: 50_000, netN1: RESULTAT_2026 });
    expect(ligne(lignes, 'TB').netN1).toBe(0);
    const b = bilan(livre, comptes, ex2027);
    expect(controleResultat(b, compteResultat(livre, comptes, ex2027)).ok).toBe(true);
  });

  it("exercice 2027 sans les écritures 2026 (à-nouveau seul) : N-1 saisi, sinon null", () => {
    const an2027 = clotures().find((e) => e.id === 'an-2027')!;
    const sans = compteResultat([an2027], comptes, ex2027);
    expect(sans.lignes.every((l) => l.netN1 === null)).toBe(true);
    expect(sans.lignes.every((l) => l.net === 0)).toBe(true);
    const avec = compteResultat([an2027], comptes, ex2027, { TA: 900_000 });
    expect(ligne(avec.lignes, 'TA').netN1).toBe(900_000);
  });

  it("les à-nouveaux (journal AN) ne comptent pas, même s'ils citent un compte de gestion (contrôle CJ = XI en échec)", () => {
    const livre = [...livre2026, ecr('an-bizarre', '2026-01-01', [D('571', 5_000), C('70111', 5_000)], 'AN')];
    const cr = compteResultat(livre, comptes, ex2026);
    expect(ligne(cr.lignes, 'TA').net).toBe(1_000_000);
    expect(controleResultat(bilan(livre, comptes, ex2026), cr)).toEqual({ libelle: CONTROLE_RESULTAT, ok: false, ecart: 5_000 });
  });

  it('RRR obtenus (6019 créditeur) et accordés (7019 débiteur) réduisent RA et TA', () => {
    const livre = [
      ...livre2026,
      ecr('rrr-obtenu', '2026-04-15', [D('571', 20_000), C('6019', 20_000)]),
      ecr('rrr-accorde', '2026-03-20', [D('7019', 30_000), C('571', 30_000)]),
    ];
    const cr = compteResultat(livre, comptes, ex2026);
    expect(ligne(cr.lignes, 'TA').net).toBe(970_000);
    expect(ligne(cr.lignes, 'RA').net).toBe(580_000);
    expect(ligne(cr.lignes, 'XA').net).toBe(970_000 - 580_000);
    expect(ligne(cr.lignes, 'XB').net).toBe(970_000);
    expect(cr.nonClasses).toEqual([]);
    expect(controleResultat(bilan(livre, comptes, ex2026), cr).ok).toBe(true);
  });

  it("écriture isolée de bilan datée de l'exercice précédent non clôturé : N-1 saisi conservé", () => {
    const livre = [...livre2026, ecr('virement-2025', '2025-12-20', [D('521', 10_000), C('571', 10_000)])];
    const { lignes } = compteResultat(livre, comptes, ex2026, { TA: 40_000_000 });
    expect(ligne(lignes, 'TA').netN1).toBe(40_000_000);
    expect(ligne(lignes, 'RA').netN1).toBeNull();
  });

  it('exercice précédent clôturé (exercicesClotures) : N-1 calculé même sans compte de gestion', () => {
    const livre = [...livre2026, ecr('virement-2025', '2025-12-20', [D('521', 10_000), C('571', 10_000)])];
    const { lignes } = compteResultat(livre, comptes, ex2026, { TA: 40_000_000 }, ['2025']);
    expect(lignes.every((l) => l.netN1 === 0)).toBe(true);
  });

  it('compte de gestion non classé : contrôle en échec, CJ ≠ XI', () => {
    const livre = [...livre2026, ecr('divers', '2026-08-01', [D('6039', 10_000), C('571', 10_000)])];
    const cr = compteResultat(livre, comptes, ex2026);
    expect(cr.nonClasses).toEqual(['6039']);
    expect(cr.controles).toEqual([{ libelle: NON_CLASSES, ok: false, ecart: 10_000 }]);
    const b = bilan(livre, comptes, ex2026);
    expect(controleResultat(b, cr)).toEqual({ libelle: CONTROLE_RESULTAT, ok: false, ecart: -10_000 });
  });
});
