import { describe, expect, it } from 'vitest';
import { ecritureANouveaux, exerciceSuivant, proposerCloture } from '../domain/cloture';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Ecriture, Immobilisation, LigneEcriture } from '../domain/types';
import { bilan, type LigneEtat } from './bilan';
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

/** Jeu de la Task 4 : ouverture (stock 2 000 000, caisse 500 000), une vente, un achat, le frigo à crédit. */
const livre2026: Ecriture[] = [
  ecr('ouverture', '2026-01-01', [D('31', 2_000_000), D('571', 500_000), C('104', 2_500_000)], 'AN'),
  ecr('vente', '2026-03-10', [D('571', 1_000_000), C('70111', 1_000_000)], 'VT'),
  ecr('achat', '2026-04-01', [D('60111', 600_000), C('571', 600_000)], 'AC'),
  ecr('acq-immo-frigo', '2026-07-01', [D('2441', 1_200_000), C('481', 1_200_000)]),
];

/** Après clôture 2026 : écritures d'inventaire au 31/12/2026 puis à-nouveaux 2027 (résultat au 104). */
const clotures = (compteResultat = '104') => {
  const p = proposerCloture(livre2026, comptes, [frigo], ex2026, 2_300_000);
  const avecInventaire = [...livre2026, ...p.ecritures];
  const { ecriture } = ecritureANouveaux(avecInventaire, ex2026, compteResultat);
  return [...avecInventaire, ecriture!];
};

const ligne = (lignes: LigneEtat[], code: string) => {
  const l = lignes.find((x) => x.code === code);
  if (!l) throw new Error(`rubrique ${code} absente`);
  return l;
};
const controle = (b: ReturnType<typeof bilan>, libelle: string) => b.controles.find((c) => c.libelle === libelle)!;
const EQUILIBRE = 'Total actif = Total passif';
const NON_CLASSES = 'Comptes non classés';

describe('bilan', () => {
  it("avant clôture : résultat de l'exercice en CJ, actif = passif, N-1 = bilan d'ouverture", () => {
    const b = bilan(livre2026, comptes, ex2026);
    const { actif, passif } = b;
    // Résultat à la main : vente 1 000 000 − achat 600 000.
    expect(ligne(passif, 'CJ')).toMatchObject({ net: 400_000, netN1: 0 });
    expect(ligne(actif, 'AM')).toMatchObject({ brut: 1_200_000, amort: 0, net: 1_200_000, netN1: 0 });
    expect(ligne(actif, 'BB')).toMatchObject({ net: 2_000_000, netN1: 2_000_000 });
    expect(ligne(actif, 'BS')).toMatchObject({ net: 900_000, netN1: 500_000 });
    expect(ligne(passif, 'CA')).toMatchObject({ net: 2_500_000, netN1: 2_500_000 });
    expect(ligne(passif, 'DH')).toMatchObject({ net: 1_200_000, netN1: 0 });
    expect(ligne(actif, 'BZ')).toMatchObject({ net: 4_100_000, netN1: 2_500_000, total: true });
    expect(ligne(passif, 'DZ')).toMatchObject({ net: 4_100_000, netN1: 2_500_000, total: true });
    expect(controle(b, EQUILIBRE)).toEqual({ libelle: EQUILIBRE, ok: true, ecart: 0 });
    expect(controle(b, NON_CLASSES)).toEqual({ libelle: NON_CLASSES, ok: true, ecart: 0 });
    expect(b.nonClasses).toEqual([]);
  });

  it("après clôture : l'inventaire compte, l'à-nouveau 2027 non ; AM brut/amort/net cohérents", () => {
    const b = bilan(clotures(), comptes, ex2026);
    const resultat = 400_000 + 300_000 - 120_986; // + variation de stock − dotation
    expect(ligne(b.passif, 'CJ').net).toBe(resultat);
    expect(ligne(b.passif, 'CA').net).toBe(2_500_000);
    expect(ligne(b.actif, 'AM')).toMatchObject({ brut: 1_200_000, amort: 120_986, net: 1_079_014 });
    expect(ligne(b.actif, 'AZ')).toMatchObject({ brut: 1_200_000, amort: 120_986, net: 1_079_014, total: true });
    expect(ligne(b.actif, 'BB').net).toBe(2_300_000);
    expect(ligne(b.actif, 'BZ').net).toBe(900_000 + 2_300_000 + 1_079_014);
    expect(ligne(b.passif, 'DZ').net).toBe(ligne(b.actif, 'BZ').net);
    expect(controle(b, EQUILIBRE).ok).toBe(true);
  });

  it("exercice 2027 : N repris de l'à-nouveau, N-1 = bilan 2026 calculé sur ses écritures (CJ distinct du 104)", () => {
    const livre = [...clotures(), ecr('v27', '2027-02-01', [D('571', 50_000), C('70111', 50_000)], 'VT')];
    const b = bilan(livre, comptes, ex2027);
    expect(ligne(b.passif, 'CA')).toMatchObject({ net: 2_500_000 + 579_014, netN1: 2_500_000 });
    expect(ligne(b.passif, 'CJ')).toMatchObject({ net: 50_000, netN1: 579_014 });
    expect(ligne(b.actif, 'AM')).toMatchObject({ net: 1_079_014, netN1: 1_079_014 });
    expect(ligne(b.actif, 'BS')).toMatchObject({ net: 950_000, netN1: 900_000 });
    expect(ligne(b.actif, 'BZ').netN1).toBe(ligne(b.passif, 'DZ').netN1);
    expect(controle(b, EQUILIBRE).ok).toBe(true);
  });

  it("sans les écritures de l'exercice précédent : N-1 tiré de l'à-nouveau de l'exercice", () => {
    const an2027 = clotures().find((e) => e.id === 'an-2027')!;
    const b = bilan([an2027], comptes, ex2027);
    expect(ligne(b.passif, 'CA').netN1).toBe(3_079_014);
    expect(ligne(b.passif, 'CJ').netN1).toBe(0);
    expect(ligne(b.actif, 'BB').netN1).toBe(2_300_000);
  });

  it("premier exercice : des écritures isolées de l'année précédente ne remplacent pas le bilan d'ouverture en N-1", () => {
    const livre = [...livre2026, ecr('isolee', '2025-12-15', [D('571', 10_000), C('70111', 10_000)], 'VT')];
    const b = bilan(livre, comptes, ex2026);
    expect(ligne(b.actif, 'BB').netN1).toBe(2_000_000);
    expect(ligne(b.actif, 'BS').netN1).toBe(500_000);
    expect(ligne(b.passif, 'CJ').netN1).toBe(0);
    // Exercice 2025 clôturé (année ou dates enregistrées) : N-1 calculé sur ses écritures.
    for (const clos of [bilan(livre, comptes, ex2026, ['2025']),
      bilan(livre, comptes, ex2026, [], { 2025: { debut: '2025-01-01', fin: '2025-12-31' } })]) {
      expect(ligne(clos.actif, 'BS').netN1).toBe(10_000);
      expect(ligne(clos.passif, 'CJ').netN1).toBe(10_000);
    }
  });

  it("sans bilan d'ouverture : N-1 calculé sur les écritures de l'année précédente", () => {
    const livre = [ecr('isolee', '2025-12-15', [D('571', 10_000), C('70111', 10_000)], 'VT')];
    expect(ligne(bilan(livre, comptes, ex2026).actif, 'BS').netN1).toBe(10_000);
  });

  it("société : CJ = résultat de l'exercice seul ; le 131 non affecté est présenté en CH", () => {
    const livre = [...clotures('131'), ecr('dep27', '2027-03-01', [D('6222', 30_000), C('571', 30_000)])];
    const b = bilan(livre, comptes, ex2027);
    expect(ligne(b.passif, 'CJ')).toMatchObject({ net: -30_000, netN1: 579_014 });
    expect(ligne(b.passif, 'CH')).toMatchObject({ net: 579_014, netN1: 0 });
    expect(ligne(b.passif, 'CP').net).toBe(2_500_000 + 579_014 - 30_000);
    expect(controle(b, EQUILIBRE).ok).toBe(true);
  });

  it('perte antérieure non affectée (139 débiteur) : portée en CH en négatif', () => {
    const livre = [ecr('an-2027', '2027-01-01', [D('571', 400_000), D('139', 100_000), C('101', 500_000)], 'AN')];
    const b = bilan(livre, comptes, ex2027);
    expect(ligne(b.passif, 'CH').net).toBe(-100_000);
    expect(ligne(b.passif, 'CJ').net).toBe(0);
    expect(ligne(b.passif, 'DZ').net).toBe(400_000);
    expect(controle(b, EQUILIBRE).ok).toBe(true);
  });

  it("bilan d'ouverture 2027 (an-2027 seul) : mêmes totaux BZ et DZ que le bilan de clôture 2026", () => {
    for (const compteResultat of ['104', '131']) {
      const livre = clotures(compteResultat);
      const cloture2026 = bilan(livre, comptes, ex2026);
      const ouverture2027 = bilan(livre, comptes, ex2027);
      const bz = ligne(cloture2026.actif, 'BZ').net;
      expect(bz).toBe(4_279_014);
      expect(ligne(ouverture2027.actif, 'BZ').net).toBe(bz);
      expect(ligne(ouverture2027.passif, 'DZ').net).toBe(ligne(cloture2026.passif, 'DZ').net);
      expect(ligne(ouverture2027.passif, 'CJ').net).toBe(0);
      expect(controle(ouverture2027, EQUILIBRE).ok).toBe(true);
    }
  });

  it('dépréciations des stocks (39) et des clients (491) : colonne amort. de BB et BI', () => {
    const livre = [
      ...livre2026,
      ecr('vc', '2026-05-01', [D('4111', 300_000), C('70111', 300_000)], 'VT'),
      ecr('dep-stock', '2026-12-31', [D('6593', 50_000), C('391', 50_000)]),
      ecr('dep-client', '2026-12-31', [D('6594', 20_000), C('4911', 20_000)]),
    ];
    const b = bilan(livre, comptes, ex2026);
    expect(ligne(b.actif, 'BB')).toMatchObject({ brut: 2_000_000, amort: 50_000, net: 1_950_000 });
    expect(ligne(b.actif, 'BI')).toMatchObject({ brut: 300_000, amort: 20_000, net: 280_000 });
    expect(ligne(b.actif, 'BG')).toMatchObject({ brut: 300_000, amort: 20_000, net: 280_000, total: true });
    expect(ligne(b.passif, 'CJ').net).toBe(400_000 + 300_000 - 70_000);
    expect(b.nonClasses).toEqual([]);
    expect(controle(b, EQUILIBRE).ok).toBe(true);
  });

  it('aucune écriture antérieure ni à-nouveau : netN1 null', () => {
    const livre = livre2026.filter((e) => e.id !== 'ouverture');
    const b = bilan(livre, comptes, ex2026);
    for (const l of [...b.actif, ...b.passif]) expect(l.netN1).toBeNull();
  });

  it('caisse créditrice : portée en DR (trésorerie-passif), équilibre conservé', () => {
    const livre = [...livre2026, ecr('gros-achat', '2026-05-01', [D('60111', 1_500_000), C('571', 1_500_000)], 'AC')];
    const b = bilan(livre, comptes, ex2026);
    expect(ligne(b.actif, 'BS').net).toBe(0);
    expect(ligne(b.passif, 'DR').net).toBe(600_000);
    expect(ligne(b.passif, 'DT')).toMatchObject({ net: 600_000, total: true });
    expect(ligne(b.passif, 'CJ').net).toBe(400_000 - 1_500_000);
    expect(controle(b, EQUILIBRE)).toEqual({ libelle: EQUILIBRE, ok: true, ecart: 0 });
  });

  it('compte non classé au bilan : listé, contrôle en échec avec son montant, déséquilibre visible', () => {
    const livre = [...livre2026, ecr('bizarre', '2026-06-01', [D('999', 70_000), C('571', 70_000)])];
    const b = bilan(livre, comptes, ex2026);
    expect(b.nonClasses).toEqual(['999']);
    expect(controle(b, NON_CLASSES)).toEqual({ libelle: NON_CLASSES, ok: false, ecart: 70_000 });
    expect(controle(b, EQUILIBRE)).toEqual({ libelle: EQUILIBRE, ok: false, ecart: -70_000 });
  });

  it('un compte de gestion sans rubrique du compte de résultat reste dans CJ et ne bloque pas le bilan', () => {
    const livre = [...livre2026, ecr('autre', '2026-06-01', [D('6039', 100_000), C('571', 100_000)])];
    const b = bilan(livre, comptes, ex2026);
    expect(b.nonClasses).toEqual([]);
    expect(ligne(b.passif, 'CJ').net).toBe(300_000);
    expect(controle(b, EQUILIBRE).ok).toBe(true);
  });

  it("lignes dans l'ordre officiel, totaux marqués, brut/amort seulement à l'actif", () => {
    const b = bilan(livre2026, comptes, ex2026);
    expect(b.actif.map((l) => l.code)).toEqual(RUBRIQUES.filter((r) => r.etat === 'actif').map((r) => r.code));
    expect(b.passif.map((l) => l.code)).toEqual(RUBRIQUES.filter((r) => r.etat === 'passif').map((r) => r.code));
    expect(b.actif.filter((l) => l.total).map((l) => l.code)).toEqual(['AD', 'AI', 'AQ', 'AZ', 'BG', 'BK', 'BT', 'BZ']);
    expect(ligne(b.actif, 'AM').total).toBeUndefined();
    expect(ligne(b.passif, 'CA')).toEqual({
      code: 'CA', libelle: 'Capital', net: 2_500_000, netN1: 2_500_000,
    });
  });
});
