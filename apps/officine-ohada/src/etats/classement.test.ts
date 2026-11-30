import { describe, expect, it } from 'vitest';
import type { LigneBalance } from '../domain/balance';
import { planComptableParDefaut } from '../domain/plan-comptable';
import { classer } from './classement';
import { RUBRIQUES } from './referentiel';

const ligne = (compte: string, sens: 'debit' | 'credit', montant: number): LigneBalance => ({
  compte,
  libelle: compte,
  debit: sens === 'debit' ? montant : 0,
  credit: sens === 'credit' ? montant : 0,
  soldeDebiteur: sens === 'debit' ? montant : 0,
  soldeCrediteur: sens === 'credit' ? montant : 0,
});

const net = (lignes: LigneBalance[], code: string) => classer(lignes).rubriques.get(code)?.net;

describe('référentiel des rubriques', () => {
  it('a des codes uniques et des formules qui ne citent que des rubriques du même état', () => {
    const codes = new Map(RUBRIQUES.map((r) => [r.code, r]));
    expect(codes.size).toBe(RUBRIQUES.length);
    for (const r of RUBRIQUES) {
      if (r.formule) {
        expect(r.regles).toEqual([]);
        for (const f of r.formule) expect(codes.get(f.code)?.etat).toBe(r.etat);
      } else {
        expect(r.regles.length).toBeGreaterThan(0);
      }
    }
  });

  it("n'a jamais deux règles concurrentes pour un même préfixe (même côté, sens compatibles)", () => {
    const cote = (etat: string) => (etat === 'resultat' ? 'resultat' : 'bilan');
    const vues: Array<{ cote: string; prefixe: string; sens: string; code: string }> = [];
    for (const r of RUBRIQUES) {
      for (const g of r.regles) {
        for (const v of vues) {
          const conflit = v.cote === cote(r.etat) && v.prefixe === g.prefixe
            && (v.sens === 'solde' || g.sens === 'solde' || v.sens === g.sens);
          expect(conflit, `${g.prefixe} : ${v.code} et ${r.code}`).toBe(false);
        }
        vues.push({ cote: cote(r.etat), prefixe: g.prefixe, sens: g.sens, code: r.code });
      }
    }
  });

  it('suit les codes officiels dans l’ordre d’affichage', () => {
    const codes = (etat: string) => RUBRIQUES.filter((r) => r.etat === etat).map((r) => r.code);
    expect(codes('actif')).toEqual(['AD', 'AE', 'AF', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AN', 'AP', 'AQ', 'AR', 'AS', 'AZ',
      'BA', 'BB', 'BG', 'BH', 'BI', 'BJ', 'BK', 'BQ', 'BR', 'BS', 'BT', 'BU', 'BZ']);
    expect(codes('passif')).toEqual(['CA', 'CB', 'CD', 'CE', 'CF', 'CG', 'CH', 'CJ', 'CL', 'CM', 'CP', 'DA', 'DB', 'DC', 'DD', 'DF',
      'DH', 'DI', 'DJ', 'DK', 'DM', 'DN', 'DP', 'DQ', 'DR', 'DT', 'DV', 'DZ']);
    expect(codes('resultat')).toEqual(['TA', 'RA', 'RB', 'XA', 'TB', 'TC', 'TD', 'XB', 'TE', 'TF', 'TG', 'TH', 'TI', 'RC', 'RD', 'RE',
      'RF', 'RG', 'RH', 'RI', 'RJ', 'XC', 'RK', 'XD', 'TJ', 'RL', 'XE', 'TK', 'TL', 'TM', 'RM', 'RN', 'XF', 'XG', 'TN', 'TO', 'RO',
      'RP', 'XH', 'RQ', 'RS', 'XI']);
  });
});

describe('classer', () => {
  it('classe chaque compte du plan par défaut, débiteur comme créditeur', () => {
    for (const c of planComptableParDefaut()) {
      for (const sens of ['debit', 'credit'] as const) {
        const r = classer([ligne(c.numero, sens, 1000)]);
        expect(r.nonClasses, `${c.numero} ${sens}`).toEqual([]);
      }
    }
  });

  it('renvoie les comptes sans rubrique dans nonClasses', () => {
    const r = classer([ligne('901', 'debit', 1000), ligne('571', 'debit', 1000), ligne('603', 'debit', 50)]);
    expect(r.nonClasses).toEqual(['901', '603']);
    expect(r.rubriques.get('BS')?.net).toBe(1000);
  });

  it('fournit toutes les rubriques, à zéro par défaut', () => {
    const r = classer([]).rubriques;
    expect([...r.keys()]).toEqual(RUBRIQUES.map((x) => x.code));
    expect(r.get('BZ')).toEqual({ brut: 0, amort: 0, net: 0 });
  });

  it('classe les soldes inhabituels du bon côté (Review Focus 1)', () => {
    expect(net([ligne('571', 'credit', 5000)], 'DR')).toBe(5000);
    expect(net([ligne('571', 'credit', 5000)], 'BS')).toBe(0);
    expect(net([ligne('571', 'debit', 5000)], 'BS')).toBe(5000);
    expect(net([ligne('521', 'credit', 4000)], 'DR')).toBe(4000);
    expect(net([ligne('401', 'debit', 7000)], 'BH')).toBe(7000);
    expect(net([ligne('401', 'credit', 7000)], 'DJ')).toBe(7000);
    expect(net([ligne('411', 'credit', 3000)], 'DI')).toBe(3000);
    expect(net([ligne('419', 'debit', 3000)], 'BI')).toBe(3000);
    expect(net([ligne('4452', 'debit', 2000)], 'BJ')).toBe(2000);
    expect(net([ligne('4431', 'credit', 2000)], 'DK')).toBe(2000);
    expect(net([ligne('4431', 'debit', 2000)], 'BJ')).toBe(2000);
  });

  it('sépare brut, amortissements et net à l’actif (préfixe le plus long)', () => {
    expect(classer([ligne('2441', 'debit', 900000), ligne('2844', 'credit', 300000)]).rubriques.get('AM'))
      .toEqual({ brut: 900000, amort: 300000, net: 600000 });
    const r = classer([ligne('2451', 'debit', 500000), ligne('2845', 'credit', 100000), ligne('284', 'credit', 50000)]).rubriques;
    expect(r.get('AN')).toEqual({ brut: 500000, amort: 100000, net: 400000 });
    expect(r.get('AM')).toEqual({ brut: 0, amort: 50000, net: -50000 });
    expect(r.get('AI')).toEqual({ brut: 500000, amort: 150000, net: 350000 });
    expect(r.get('AZ')).toEqual({ brut: 500000, amort: 150000, net: 350000 });
    expect(classer([ligne('31', 'debit', 800), ligne('39', 'credit', 100)]).rubriques.get('BB'))
      .toEqual({ brut: 800, amort: 100, net: 700 });
    expect(classer([ligne('411', 'debit', 800), ligne('491', 'credit', 100)]).rubriques.get('BI'))
      .toEqual({ brut: 800, amort: 100, net: 700 });
  });

  it('diminue le capital des prélèvements de l’exploitant', () => {
    expect(net([ligne('103', 'credit', 1000000), ligne('1047', 'debit', 200000)], 'CA')).toBe(800000);
  });

  it('garde le signe du report à nouveau et du résultat', () => {
    expect(net([ligne('12', 'debit', 300)], 'CH')).toBe(-300);
    expect(net([ligne('13', 'debit', 300)], 'CJ')).toBe(-300);
  });

  it("n'envoie jamais les classes 6 à 8 au bilan", () => {
    const r = classer([ligne('701', 'credit', 500), ligne('601', 'debit', 300)]).rubriques;
    expect(r.get('CJ')?.net).toBe(0);
    expect(r.get('BZ')?.net).toBe(0);
    expect(r.get('DZ')?.net).toBe(0);
  });

  it('équilibre actif et passif pour une balance de bilan équilibrée', () => {
    const lignes = [
      ligne('103', 'credit', 1_000_000), ligne('1047', 'debit', 100_000), ligne('162', 'credit', 500_000),
      ligne('2441', 'debit', 600_000), ligne('2844', 'credit', 120_000), ligne('31', 'debit', 400_000),
      ligne('401', 'credit', 250_000), ligne('409', 'debit', 20_000), ligne('411', 'debit', 80_000),
      ligne('4431', 'credit', 30_000), ligne('521', 'credit', 50_000), ligne('571', 'debit', 750_000),
    ];
    const r = classer(lignes);
    expect(r.nonClasses).toEqual([]);
    const bz = r.rubriques.get('BZ')!.net;
    expect(bz).toBe(r.rubriques.get('DZ')!.net);
    expect(bz).toBe(1_730_000);
    expect(r.rubriques.get('AZ')!.net).toBe(480_000);
    expect(r.rubriques.get('BK')!.net).toBe(500_000);
    expect(r.rubriques.get('BT')!.net).toBe(750_000);
    expect(r.rubriques.get('CP')!.net).toBe(900_000);
    expect(r.rubriques.get('DF')!.net).toBe(1_400_000);
    expect(r.rubriques.get('DP')!.net).toBe(280_000);
    expect(r.rubriques.get('DT')!.net).toBe(50_000);
  });

  it('calcule la marge commerciale', () => {
    const cr = classer([ligne('701', 'credit', 500000), ligne('601', 'debit', 300000), ligne('6031', 'debit', 20000)]).rubriques;
    expect(cr.get('XA')?.net).toBe(180000);
    expect(cr.get('RB')?.net).toBe(20000);
    expect(net([ligne('6031', 'credit', 20000)], 'RB')).toBe(-20000);
  });

  it('impute les rabais, remises et ristournes (709, 609) et les dotations financières (687)', () => {
    const cr = classer([ligne('701', 'credit', 1000), ligne('709', 'debit', 100), ligne('7095', 'debit', 10)]).rubriques;
    expect(cr.get('TA')?.net).toBe(900);
    expect(cr.get('TC')?.net).toBe(-10);
    expect(cr.get('XB')?.net).toBe(890);
    expect(net([ligne('7097', 'debit', 5)], 'TD')).toBe(-5);
    expect(net([ligne('7092', 'debit', 5)], 'TB')).toBe(-5);
    expect(net([ligne('609', 'credit', 30)], 'RA')).toBe(-30);
    expect(net([ligne('6091', 'credit', 30)], 'RA')).toBe(-30);
    expect(net([ligne('6092', 'credit', 30)], 'RC')).toBe(-30);
    expect(net([ligne('6095', 'credit', 30)], 'RE')).toBe(-30);
    const f = classer([ligne('771', 'credit', 100), ligne('687', 'debit', 40)]).rubriques;
    expect(f.get('RN')?.net).toBe(40);
    expect(f.get('XF')?.net).toBe(60);
  });

  it('porte les dépréciations pour risques de trésorerie (599) en DN', () => {
    const r = classer([ligne('599', 'credit', 70)]).rubriques;
    expect(r.get('DN')?.net).toBe(70);
    expect(r.get('BS')).toEqual({ brut: 0, amort: 0, net: 0 });
  });

  it('calcule les soldes intermédiaires jusqu’au résultat net', () => {
    const cr = classer([
      ligne('70111', 'credit', 10_000_000), ligne('707', 'credit', 200_000), ligne('60111', 'debit', 6_000_000),
      ligne('6031', 'credit', 500_000), ligne('6052', 'debit', 300_000), ligne('6222', 'debit', 1_200_000),
      ligne('641', 'debit', 100_000), ligne('661', 'debit', 1_500_000), ligne('681', 'debit', 400_000),
      ligne('771', 'credit', 10_000), ligne('671', 'debit', 90_000), ligne('821', 'credit', 50_000),
      ligne('811', 'debit', 30_000), ligne('891', 'debit', 250_000),
    ]).rubriques;
    const v = (c: string) => cr.get(c)?.net;
    expect(v('XA')).toBe(4_500_000);
    expect(v('XB')).toBe(10_200_000);
    expect(v('XC')).toBe(3_100_000);
    expect(v('XD')).toBe(1_600_000);
    expect(v('XE')).toBe(1_200_000);
    expect(v('XF')).toBe(-80_000);
    expect(v('XG')).toBe(1_120_000);
    expect(v('XH')).toBe(20_000);
    expect(v('XI')).toBe(890_000);
  });
});
