import { describe, expect, it } from 'vitest';
import { planComptableParDefaut } from './plan-comptable';
import { categoriesParDefaut } from './categories';
import { parametresParDefaut, proposerSysteme } from './parametres';

describe('référentiel par défaut', () => {
  const p = parametresParDefaut(2026);

  it('fournit les paramètres Gabon par défaut', () => {
    expect(p).toMatchObject({ pays: 'GA', forme: 'entreprise_individuelle', regime: 'reel_simplifie', seuilSMT: 60_000_000, tauxTVA: 18 });
    expect(p.exercice).toEqual({ debut: '2026-01-01', fin: '2026-12-31' });
    expect(p.modesPaiement.map(m => m.compte)).toEqual(['571', '5521', '521']);
    expect(p.tvaMedicaments).toMatchObject({ statut: 'exonere', aVerifier: true });
  });

  it('propose le système selon le seuil SMT', () => {
    expect(proposerSysteme(59_999_999, p)).toBe('SMT');
    expect(proposerSysteme(60_000_000, p)).toBe('normal');
  });

  it('référence uniquement des comptes existants', () => {
    const comptes = new Set(planComptableParDefaut().map(c => c.numero));
    for (const c of categoriesParDefaut()) expect(comptes.has(c.compte)).toBe(true);
    for (const m of p.modesPaiement) expect(comptes.has(m.compte)).toBe(true);
  });

  it('a des comptes uniques dont la classe correspond au premier chiffre', () => {
    const l = planComptableParDefaut();
    expect(new Set(l.map(c => c.numero)).size).toBe(l.length);
    for (const c of l) expect(c.classe).toBe(Number(c.numero[0]));
  });

  it('a des catégories uniques et conformes', () => {
    const cats = categoriesParDefaut();
    expect(new Set(cats.map(c => c.id)).size).toBe(cats.length);
    expect(cats).toHaveLength(17);
    expect(cats.find(c => c.id === 'achat_parapharmacie')?.tva).toBe('taxable');
    expect(cats.find(c => c.id === 'vente_parapharmacie')?.tva).toBe('taxable');
    expect(cats.filter(c => c.medicament).map(c => c.id).sort()).toEqual(
      ['achat_medicaments', 'vente_credit_medicaments', 'vente_medicaments']);
    expect(cats.find(c => c.id === 'apport')?.type).toBe('apport_exploitant');
    expect(cats.find(c => c.id === 'prelevement')?.type).toBe('prelevement_exploitant');
    expect(cats.find(c => c.id === 'vente_credit_medicaments')?.type).toBe('vente_credit');
    expect(cats.find(c => c.id === 'depense_loyer')?.type).toBe('depense');
  });
});
