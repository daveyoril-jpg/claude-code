import { describe, expect, it } from 'vitest';
import { ecritureANouveaux, exerciceSuivant, proposerCloture } from '../domain/cloture';
import { verifierChiffresN1 } from '../domain/n1-validation';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Ecriture, Immobilisation, LigneEcriture } from '../domain/types';
import { bilan, type LigneEtat } from './bilan';
import { RUBRIQUES_TFT } from './referentiel';
import { tft } from './tft';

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

/**
 * Jeu de la Task 4 (ouverture : stock 2 000 000, caisse 500 000 ; vente, achat, frigo à crédit, loyer, salaire),
 * enrichi d'un apport, d'un prélèvement, d'un emprunt (remboursé en partie, avec intérêts), d'acquisitions
 * payées (logiciel, matériel, dépôt de garantie), du paiement partiel du frigo, d'une vente et d'un achat à crédit.
 */
const livre2026: Ecriture[] = [
  ecr('ouverture', '2026-01-01', [D('31', 2_000_000), D('571', 500_000), C('104', 2_500_000)], 'AN'),
  ecr('vente', '2026-03-10', [D('571', 1_000_000), C('70111', 1_000_000)], 'VT'),
  ecr('achat', '2026-04-01', [D('60111', 600_000), C('571', 600_000)], 'AC'),
  ecr('acq-immo-frigo', '2026-07-01', [D('2441', 1_200_000), C('481', 1_200_000)]),
  ecr('loyer', '2026-05-01', [D('6222', 100_000), C('571', 100_000)]),
  ecr('salaire', '2026-06-30', [D('661', 150_000), C('571', 150_000)]),
  ecr('apport', '2026-02-01', [D('521', 800_000), C('1041', 800_000)], 'BQ'),
  ecr('emprunt', '2026-02-15', [D('521', 2_000_000), C('162', 2_000_000)], 'BQ'),
  ecr('logiciel', '2026-03-01', [D('213', 150_000), C('521', 150_000)], 'BQ'),
  ecr('materiel', '2026-05-01', [D('2441', 300_000), C('521', 300_000)], 'BQ'),
  ecr('depot-garantie', '2026-06-01', [D('275', 100_000), C('521', 100_000)], 'BQ'),
  ecr('echeance', '2026-08-15', [D('162', 200_000), D('671', 30_000), C('521', 230_000)], 'BQ'),
  ecr('prelevement', '2026-09-01', [D('1047', 50_000), C('571', 50_000)], 'CA'),
  ecr('paiement-frigo', '2026-10-01', [D('481', 400_000), C('521', 400_000)], 'BQ'),
  ecr('vente-credit', '2026-11-01', [D('411', 200_000), C('70111', 200_000)], 'VT'),
  ecr('achat-credit', '2026-11-05', [D('60111', 300_000), C('401', 300_000)], 'AC'),
];

/** Clôture 2026 (stock final 2 300 000, dotation du frigo 120 986) puis à-nouveaux 2027 (résultat au 104). */
const clotures = (livre = livre2026) => {
  const p = proposerCloture(livre, comptes, [frigo], ex2026, 2_300_000);
  const avecInventaire = [...livre, ...p.ecritures];
  const { ecriture } = ecritureANouveaux(avecInventaire, ex2026, '104');
  return [...avecInventaire, ecriture!];
};

const ligne = (lignes: LigneEtat[], code: string) => {
  const l = lignes.find((x) => x.code === code);
  if (!l) throw new Error(`rubrique ${code} absente`);
  return l;
};
const net = (lignes: LigneEtat[], code: string) => ligne(lignes, code).net;
const TRESORERIE = 'Trésorerie TFT = trésorerie du bilan';
const OUVERTURE = 'Trésorerie d’ouverture = trésorerie N-1 du bilan';
const tresorerieBilan = (livre: Ecriture[], exercice = ex2026) => {
  const b = bilan(livre, comptes, exercice);
  return ligne(b.actif, 'BT').net - ligne(b.passif, 'DT').net;
};

// Calculs à la main (2026 clôturé) :
// résultat : ventes 1 200 000 − achats 900 000 + variation de stock 300 000 (stockage) − loyer 100 000 − salaire 150 000
//            − dotation 120 986 − intérêts 30 000 = 199 014 ; CAFG = 199 014 + 120 986 = 320 000.
// Caisse 571 : 500 000 + 1 000 000 − 600 000 − 100 000 − 150 000 − 50 000 = 600 000.
// Banque 521 : 800 000 + 2 000 000 − 150 000 − 300 000 − 100 000 − 230 000 − 400 000 = 1 620 000.
const XI_2026 = 199_014;

describe('tableau des flux de trésorerie', () => {
  it('jeu enrichi clôturé : chaque grand flux recalculé à la main, ZH = trésorerie du bilan', () => {
    const livre = clotures();
    const { lignes, controles } = tft(livre, comptes, [frigo], ex2026);
    expect(ligne(lignes, 'ZA')).toEqual({ code: 'ZA', libelle: expect.any(String), net: 500_000, netN1: null });
    // Activités opérationnelles : encaissements 1 000 000 − décaissements 600 000 + 100 000 + 150 000 + 30 000.
    expect(net(lignes, 'FA')).toBe(XI_2026 + 120_986);
    expect(net(lignes, 'FB')).toBe(0); // le crédit fournisseur du frigo (481) relève de l'investissement
    expect(net(lignes, 'FC')).toBe(300_000); // stock 2 000 000 → 2 300 000
    expect(net(lignes, 'FD')).toBe(200_000); // client 411
    expect(net(lignes, 'FE')).toBe(300_000); // fournisseur 401 ; 481 exclu
    expect(ligne(lignes, 'ZB')).toMatchObject({ net: 1_000_000 - 600_000 - 100_000 - 150_000 - 30_000, total: true });
    // Investissement : logiciel 150 000 ; matériel 300 000 + frigo payé 400 000 ; dépôt 100 000.
    expect(net(lignes, 'FF')).toBe(150_000);
    expect(net(lignes, 'FG')).toBe(700_000);
    expect(net(lignes, 'FH')).toBe(100_000);
    expect(net(lignes, 'FI')).toBe(0);
    expect(net(lignes, 'FJ')).toBe(0);
    expect(net(lignes, 'ZC')).toBe(-950_000);
    // Financement : apport 800 000 − prélèvement 50 000 ; emprunt 2 000 000 − remboursement 200 000.
    expect(net(lignes, 'FK')).toBe(800_000);
    expect(net(lignes, 'FL')).toBe(0);
    expect(net(lignes, 'FM')).toBe(50_000);
    expect(net(lignes, 'FN')).toBe(0);
    expect(net(lignes, 'ZD')).toBe(750_000);
    expect(net(lignes, 'FO')).toBe(2_000_000);
    expect(net(lignes, 'FP')).toBe(0);
    expect(net(lignes, 'FQ')).toBe(200_000);
    expect(net(lignes, 'ZE')).toBe(1_800_000);
    expect(net(lignes, 'ZF')).toBe(2_550_000);
    expect(net(lignes, 'ZG')).toBe(120_000 - 950_000 + 2_550_000);
    expect(ligne(lignes, 'ZH')).toMatchObject({ net: 600_000 + 1_620_000, total: true });
    expect(tresorerieBilan(livre)).toBe(2_220_000);
    expect(controles).toEqual([
      { libelle: TRESORERIE, ok: true, ecart: 0 },
      { libelle: OUVERTURE, ok: true, ecart: 0 },
    ]);
  });

  it('lignes dans l’ordre officiel, totaux marqués', () => {
    const { lignes } = tft(livre2026, comptes, [frigo], ex2026);
    expect(lignes.map((l) => l.code)).toEqual(['ZA', 'FA', 'FB', 'FC', 'FD', 'FE', 'ZB', 'FF', 'FG', 'FH', 'FI', 'FJ', 'ZC',
      'FK', 'FL', 'FM', 'FN', 'ZD', 'FO', 'FP', 'FQ', 'ZE', 'ZF', 'ZG', 'ZH']);
    expect(lignes.filter((l) => l.total).map((l) => l.code)).toEqual(['ZB', 'ZC', 'ZD', 'ZE', 'ZF', 'ZG', 'ZH']);
    expect(RUBRIQUES_TFT.map((r) => r.code)).toEqual(lignes.map((l) => l.code));
  });

  it('avant clôture : rapprochement juste aussi (sans stock final ni dotation)', () => {
    const { lignes, controles } = tft(livre2026, comptes, [frigo], ex2026);
    expect(net(lignes, 'FA')).toBe(1_200_000 - 900_000 - 100_000 - 150_000 - 30_000);
    expect(net(lignes, 'FC')).toBe(0);
    expect(net(lignes, 'ZB')).toBe(120_000);
    expect(net(lignes, 'ZH')).toBe(tresorerieBilan(livre2026));
    expect(controles.every((c) => c.ok)).toBe(true);
  });

  it("virement d'une avance sur immobilisation (25) au compte définitif : pas de double décaissement", () => {
    const livre = [
      ...livre2026,
      ecr('avance', '2026-02-10', [D('2521', 90_000), C('521', 90_000)], 'BQ'),
      ecr('reception', '2026-03-10', [D('2441', 90_000), C('2521', 90_000)]),
    ];
    const { lignes, controles } = tft(livre, comptes, [frigo], ex2026);
    expect(net(lignes, 'FG')).toBe(700_000 + 90_000);
    expect(controles.every((c) => c.ok)).toBe(true);
  });

  it('intérêts courus (166) : variation au passif circulant, pas en emprunts', () => {
    const livre = [...livre2026, ecr('icne', '2026-12-31', [D('671', 12_000), C('166', 12_000)])];
    const { lignes, controles } = tft(livre, comptes, [frigo], ex2026);
    expect(net(lignes, 'FO')).toBe(2_000_000);
    expect(net(lignes, 'FE')).toBe(300_000 + 12_000);
    expect(controles.every((c) => c.ok)).toBe(true);
  });

  it('flux non monétaire non repris (écart de conversion actif) : contrôle de trésorerie en échec avec l’écart', () => {
    const livre = [...livre2026, ecr('ecart-conversion', '2026-12-31', [D('478', 10_000), C('401', 10_000)])];
    const { lignes, controles } = tft(livre, comptes, [frigo], ex2026);
    expect(net(lignes, 'ZH')).toBe(tresorerieBilan(livre) + 10_000);
    expect(controles).toEqual([
      { libelle: TRESORERIE, ok: false, ecart: 10_000 },
      { libelle: OUVERTURE, ok: true, ecart: 0 },
    ]);
  });

  it('dotation HAO (851 → 151) et quote-part de subvention virée au résultat (14 → 865) : hors CAFG, contrôles justes', () => {
    const livre = [
      ...livre2026,
      ecr('prov-reg', '2026-12-31', [D('851', 40_000), C('151', 40_000)]),
      ecr('quote-part', '2026-12-31', [D('14', 25_000), C('865', 25_000)]),
    ];
    const { lignes, controles } = tft(livre, comptes, [frigo], ex2026);
    expect(net(lignes, 'FA')).toBe(20_000); // résultat 20 000 − 40 000 + 25 000, retraité
    expect(net(lignes, 'FL')).toBe(0);
    expect(controles.every((c) => c.ok)).toBe(true);
  });

  it('cession à crédit (485) : pas d’encaissement en 2026, FI à l’encaissement en 2027', () => {
    const avecCession = [
      ...livre2026,
      ecr('cession', '2026-12-01', [D('485', 300_000), C('822', 300_000)]),
      ecr('sortie', '2026-12-01', [D('812', 300_000), C('2441', 300_000)]),
    ];
    const n = tft(avecCession, comptes, [frigo], ex2026);
    expect(net(n.lignes, 'FI')).toBe(0);
    expect(net(n.lignes, 'FB')).toBe(0);
    expect(net(n.lignes, 'FG')).toBe(700_000);
    expect(net(n.lignes, 'ZB')).toBe(120_000);
    expect(n.controles.every((c) => c.ok)).toBe(true);
    const livre = [...clotures(avecCession), ecr('encaissement', '2027-01-15', [D('521', 300_000), C('485', 300_000)], 'BQ')];
    const suivant = tft(livre, comptes, [frigo], ex2027);
    expect(ligne(suivant.lignes, 'FI')).toMatchObject({ net: 300_000, netN1: 0 });
    expect(net(suivant.lignes, 'FB')).toBe(0);
    expect(net(suivant.lignes, 'ZH')).toBe(tresorerieBilan(livre, ex2027));
    expect(suivant.controles.every((c) => c.ok)).toBe(true);
  });

  it('remboursement d’un dépôt de garantie (27) : encaissement en FJ', () => {
    const livre = [...livre2026, ecr('restitution', '2026-12-15', [D('521', 50_000), C('275', 50_000)], 'BQ')];
    const { lignes, controles } = tft(livre, comptes, [frigo], ex2026);
    expect(net(lignes, 'FJ')).toBe(50_000);
    expect(net(lignes, 'FH')).toBe(100_000);
    expect(controles.every((c) => c.ok)).toBe(true);
  });

  it('société : incorporation du résultat au capital sans apport ; dividendes en FN à leur paiement', () => {
    const livre = [
      ecr('ouverture', '2026-01-01', [D('521', 1_000_000), C('101', 700_000), C('131', 300_000)], 'AN'),
      ecr('incorporation', '2026-05-01', [D('131', 100_000), C('101', 100_000)]),
      ecr('dividendes', '2026-05-01', [D('131', 200_000), C('465', 200_000)]),
      ecr('paiement-dividendes', '2026-06-01', [D('465', 150_000), C('521', 150_000)], 'BQ'),
    ];
    const { lignes, controles } = tft(livre, comptes, [], ex2026);
    expect(net(lignes, 'FK')).toBe(0);
    expect(net(lignes, 'FN')).toBe(150_000);
    expect(net(lignes, 'FE')).toBe(0);
    expect(net(lignes, 'ZA')).toBe(1_000_000);
    expect(net(lignes, 'ZH')).toBe(850_000);
    expect(controles.every((c) => c.ok)).toBe(true);
  });

  it('perte et découvert bancaire (DR), à l’ouverture comme à la clôture', () => {
    const livre = [
      ecr('ouverture', '2026-01-01', [D('31', 2_000_000), D('571', 500_000), C('521', 300_000), C('104', 2_200_000)], 'AN'),
      ecr('loyer', '2026-05-01', [D('6222', 3_000_000), C('521', 3_000_000)], 'BQ'),
    ];
    const { lignes, controles } = tft(livre, comptes, [], ex2026);
    expect(net(lignes, 'ZA')).toBe(500_000 - 300_000);
    expect(net(lignes, 'FA')).toBe(-3_000_000);
    expect(net(lignes, 'ZH')).toBe(500_000 - 3_300_000);
    const b = bilan(livre, comptes, ex2026);
    expect(ligne(b.passif, 'DR').net).toBe(3_300_000);
    expect(controles).toEqual([
      { libelle: TRESORERIE, ok: true, ecart: 0 },
      { libelle: OUVERTURE, ok: true, ecart: 0 },
    ]);
  });

  it('écriture isolée datée d’avant le premier exercice : N-1 du bilan = ouverture, contrôle d’ouverture juste', () => {
    const livre = [...livre2026, ecr('virement-2025', '2025-12-20', [D('521', 10_000), C('571', 10_000)])];
    const { controles } = tft(livre, comptes, [frigo], ex2026);
    expect(controles[1]).toEqual({ libelle: OUVERTURE, ok: true, ecart: 0 });
    // 2025 déclaré clôturé : la colonne N-1 du bilan est cette seule écriture (trésorerie 0, contre 500 000).
    expect(tft(livre, comptes, [frigo], ex2026, undefined, ['2025']).controles[1])
      .toEqual({ libelle: OUVERTURE, ok: false, ecart: 500_000 });
  });

  it('premier exercice : N-1 null, ou saisi (totaux recalculés quand leurs composantes le sont)', () => {
    expect(tft(livre2026, comptes, [frigo], ex2026).lignes.every((l) => l.netN1 === null)).toBe(true);
    const n1 = { ZA: 100_000, FA: 900_000, FB: 0, FC: 50_000, FD: 20_000, FE: 30_000 };
    verifierChiffresN1(n1); // codes du TFT admis à la saisie N-1
    const { lignes } = tft(livre2026, comptes, [frigo], ex2026, n1);
    expect(ligne(lignes, 'ZA').netN1).toBe(100_000);
    expect(ligne(lignes, 'ZB').netN1).toBe(900_000 - 0 - 50_000 - 20_000 + 30_000);
    expect(ligne(lignes, 'ZC').netN1).toBeNull();
    expect(ligne(lignes, 'ZH').netN1).toBeNull();
  });

  it('exercice 2027 : ZA = trésorerie de clôture 2026 ; N-1 calculé sur 2026, chiffres saisis ignorés', () => {
    const livre = [...clotures(), ecr('v27', '2027-02-01', [D('571', 50_000), C('70111', 50_000)], 'VT')];
    const { lignes, controles } = tft(livre, comptes, [frigo], ex2027, { ZA: 1 });
    expect(ligne(lignes, 'ZA')).toMatchObject({ net: 2_220_000, netN1: 500_000 });
    expect(ligne(lignes, 'FA')).toMatchObject({ net: 50_000, netN1: XI_2026 + 120_986 });
    expect(ligne(lignes, 'FK')).toMatchObject({ net: 0, netN1: 800_000 }); // l'à-nouveau au 104 n'est pas un apport
    expect(ligne(lignes, 'ZH')).toMatchObject({ net: 2_270_000, netN1: 2_220_000 });
    expect(net(lignes, 'ZH')).toBe(tresorerieBilan(livre, ex2027));
    expect(controles.every((c) => c.ok)).toBe(true);
  });

  it('exercice précédent clôturé sans compte de gestion : N-1 calculé ; sinon saisi', () => {
    const livre = [...livre2026, ecr('virement-2025', '2025-12-20', [D('521', 10_000), C('571', 10_000)])];
    expect(ligne(tft(livre, comptes, [frigo], ex2026, { ZA: 7 }).lignes, 'ZA').netN1).toBe(7);
    const calcule = tft(livre, comptes, [frigo], ex2026, { ZA: 7 }, ['2025']);
    expect(calcule.lignes.every((l) => l.netN1 === 0)).toBe(true);
  });
});
