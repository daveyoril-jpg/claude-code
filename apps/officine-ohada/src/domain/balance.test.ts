import { describe, expect, it } from 'vitest';
import { balance, grandLivre, journal } from './balance';
import { categoriesParDefaut } from './categories';
import { genererEcriture } from './ecritures';
import { ecritureOuverture } from './ouverture';
import { parametresParDefaut } from './parametres';
import { planComptableParDefaut } from './plan-comptable';
import type { Ecriture, Operation } from './types';

const ref = { categories: categoriesParDefaut(), parametres: parametresParDefaut(2026) };
const comptes = planComptableParDefaut();
const libelle = (n: string) => comptes.find((c) => c.numero === n)?.libelle ?? 'Compte non répertorié';

const op = (o: Partial<Operation> & Pick<Operation, 'id' | 'date' | 'type' | 'categorieId' | 'montantTTC' | 'repartition'>): Operation =>
  ({ libelle: o.id, source: 'saisie', ...o });

const ouverture = ecritureOuverture([
  { compte: '571', montant: 300000, sens: 'debit' },
  { compte: '31', montant: 2000000, sens: 'debit' },
  { compte: '401', montant: 800000, sens: 'credit' },
], '2026-01-01').ecriture;
const ecs: Ecriture[] = [
  ouverture,
  genererEcriture(op({ id: 'o1', date: '2026-02-10', type: 'vente_jour', categorieId: 'vente_medicaments', montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 150000 }, { modeId: 'airtel', montant: 50000 }] }), ref),
  genererEcriture(op({ id: 'o2', date: '2026-02-15', type: 'achat', categorieId: 'achat_medicaments', montantTTC: 500000, repartition: [], tiers: 'Grossiste X' }), ref),
  genererEcriture(op({ id: 'o3', date: '2026-03-01', type: 'reglement_fournisseur', categorieId: 'reglement_fournisseur', montantTTC: 500000, repartition: [{ modeId: 'especes', montant: 500000 }], tiers: 'Grossiste X' }), ref),
  genererEcriture(op({ id: 'o4', date: '2026-03-05', type: 'depense', categorieId: 'depense_loyer', montantTTC: 100000, repartition: [{ modeId: 'especes', montant: 100000 }], tiers: 'Bailleur' }), ref),
];

describe('balance', () => {
  it('est équilibrée et la caisse est créditrice de 150 000', () => {
    const b = balance(ecs, comptes);
    expect(b.totaux.debit).toBe(b.totaux.credit);
    expect(b.totaux.soldeDebiteur).toBe(b.totaux.soldeCrediteur);
    const caisse = b.lignes.find((l) => l.compte === '571');
    // 300000 + 150000 - 500000 - 100000 = -150000
    expect(caisse?.soldeCrediteur).toBe(150000);
    expect(caisse?.soldeDebiteur).toBe(0);
    expect(grandLivre(ecs, '571').at(-1)?.solde).toBe(-150000);
  });

  it('trie par numéro et exclut les comptes sans mouvement', () => {
    const nums = balance(ecs, comptes).lignes.map((l) => l.compte);
    expect(nums).toEqual([...nums].sort());
    expect(nums).not.toContain('4452');
  });

  it('filtre la période (bornes incluses) sur les mouvements seuls', () => {
    const b = balance(ecs, comptes, { du: '2026-02-01', au: '2026-02-28' });
    expect(b.lignes).toEqual([
      { compte: '401', libelle: libelle('401'), debit: 0, credit: 500000, soldeDebiteur: 0, soldeCrediteur: 500000 },
      { compte: '5521', libelle: libelle('5521'), debit: 50000, credit: 0, soldeDebiteur: 50000, soldeCrediteur: 0 },
      { compte: '571', libelle: libelle('571'), debit: 150000, credit: 0, soldeDebiteur: 150000, soldeCrediteur: 0 },
      { compte: '60111', libelle: libelle('60111'), debit: 500000, credit: 0, soldeDebiteur: 500000, soldeCrediteur: 0 },
      { compte: '70111', libelle: libelle('70111'), debit: 0, credit: 200000, soldeDebiteur: 0, soldeCrediteur: 200000 },
    ]);
    expect(balance(ecs, comptes, { du: '2026-02-10', au: '2026-02-10' }).lignes.map((l) => l.compte))
      .toEqual(['5521', '571', '70111']);
  });

  it('libelle un compte absent du plan « Compte non répertorié »', () => {
    const b = balance(ecs, comptes.filter((c) => c.numero !== '571'));
    expect(b.lignes.find((l) => l.compte === '571')?.libelle).toBe('Compte non répertorié');
  });
});

describe('journal', () => {
  it('filtre par code et trie par date puis id', () => {
    expect(journal(ecs, 'VT').every((e) => e.journal === 'VT')).toBe(true);
    expect(journal(ecs, 'VT')).toHaveLength(1);
    const a = { ...ecs[1], id: 'b', date: '2026-02-10' };
    const b = { ...ecs[1], id: 'a', date: '2026-02-10' };
    const c = { ...ecs[1], id: 'z', date: '2026-01-05' };
    expect(journal([a, b, c]).map((e) => e.id)).toEqual(['z', 'a', 'b']);
  });

  it('filtre la période inclusive', () => {
    expect(journal(ecs, undefined, { du: '2026-02-10', au: '2026-03-01' })).toHaveLength(3);
  });
});

describe('grandLivre', () => {
  it('cumule le solde ligne à ligne, débiteur positif', () => {
    const gl = grandLivre(ecs, '571');
    expect(gl.map((l) => l.solde)).toEqual([300000, 450000, -50000, -150000]);
    expect(gl[0]).toEqual({ date: '2026-01-01', journal: 'AN', libelle: "Bilan d'ouverture", debit: 300000, credit: 0, solde: 300000 });
  });

  it('reprend le solde antérieur sur une ligne « Report à nouveau »', () => {
    const gl = grandLivre(ecs, '571', { du: '2026-03-01', au: '2026-03-31' });
    // Avant le 01/03 : ouverture 300 000 + ventes en espèces 150 000.
    expect(gl[0]).toEqual({ date: '2026-03-01', journal: '', libelle: 'Report à nouveau', debit: 0, credit: 0, solde: 450000 });
    expect(gl.map((l) => l.solde)).toEqual([450000, -50000, -150000]);
  });

  it("sans mouvement antérieur, pas de report", () => {
    expect(grandLivre(ecs, '571', { du: '2026-01-01', au: '2026-01-31' }).map((l) => l.libelle)).toEqual(["Bilan d'ouverture"]);
  });
});
