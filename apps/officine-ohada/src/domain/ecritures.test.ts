import { describe, expect, it } from 'vitest';
import { categoriesParDefaut } from './categories';
import { parametresParDefaut } from './parametres';
import { ErreurSaisie, estEquilibree, genererEcriture } from './ecritures';

const ref = { categories: categoriesParDefaut(), parametres: parametresParDefaut(2026) };
const base = { id: 'o2', date: '2026-03-05', libelle: 'x', source: 'saisie' as const };
const venteBase = { ...base, type: 'vente_jour' as const, categorieId: 'vente_medicaments' };

describe('genererEcriture', () => {
  const e = genererEcriture({ id: 'o1', date: '2026-03-05', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Ventes du jour', montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 150000 }, { modeId: 'airtel', montant: 50000 }], source: 'saisie' }, ref);
  const a = genererEcriture({ ...base, type: 'achat', categorieId: 'achat_parapharmacie', montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }] }, ref);
  const c = genererEcriture({ ...base, type: 'achat', categorieId: 'achat_medicaments', montantTTC: 500000, repartition: [], tiers: 'Grossiste X' }, ref);

  it('vente du jour exonérée', () => {
    expect(e.journal).toBe('VT');
    expect(e.operationId).toBe('o1');
    expect(e.lignes).toEqual([
      { compte: '571', debit: 150000, credit: 0 },
      { compte: '5521', debit: 50000, credit: 0 },
      { compte: '70111', debit: 0, credit: 200000 },
    ]);
  });

  it('achat taxable extrait la TVA', () => {
    expect(a.journal).toBe('AC');
    expect(a.lignes).toContainEqual({ compte: '60112', debit: 100000, credit: 0 });
    expect(a.lignes).toContainEqual({ compte: '4452', debit: 18000, credit: 0 });
    expect(a.lignes).toContainEqual({ compte: '571', debit: 0, credit: 118000 });
  });

  it('achat à crédit passe par 401', () => {
    expect(c.lignes).toContainEqual({ compte: '401', debit: 0, credit: 500000 });
  });

  it('prélèvement de l\'exploitant', () => {
    expect(genererEcriture({ ...base, type: 'prelevement_exploitant', categorieId: 'prelevement', montantTTC: 30000, repartition: [{ modeId: 'especes', montant: 30000 }] }, ref).lignes)
      .toEqual([{ compte: '1047', debit: 30000, credit: 0 }, { compte: '571', debit: 0, credit: 30000 }]);
  });

  it('refuse les saisies invalides', () => {
    expect(() => genererEcriture({ ...venteBase, montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 150000 }] }, ref)).toThrow(/ne correspond pas au total/);
    expect(() => genererEcriture({ ...venteBase, montantTTC: 0, repartition: [] }, ref)).toThrow(ErreurSaisie);
    expect(() => genererEcriture({ ...venteBase, categorieId: 'inconnue' } as never, ref)).toThrow(ErreurSaisie);
    expect(() => genererEcriture({ ...base, type: 'achat', categorieId: 'achat_medicaments', montantTTC: 1000, repartition: [] }, ref)).toThrow(/fournisseur/);
    expect(() => genererEcriture({ ...venteBase, montantTTC: 1000, repartition: [{ modeId: 'inconnu', montant: 1000 }] }, ref)).toThrow(ErreurSaisie);
  });

  it('toute écriture générée est équilibrée', () => {
    expect(estEquilibree(e) && estEquilibree(a) && estEquilibree(c)).toBe(true);
    expect(estEquilibree({ ...e, lignes: [{ compte: '571', debit: 1, credit: 0 }] })).toBe(false);
  });

  it('médicaments taxables via les paramètres', () => {
    const refTaxable = { ...ref, parametres: { ...ref.parametres, tvaMedicaments: { ...ref.parametres.tvaMedicaments, statut: 'taxable' as const } } };
    expect(genererEcriture({ ...venteBase, montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }] }, refTaxable).lignes)
      .toContainEqual({ compte: '4431', debit: 0, credit: 18000 });
  });

  it('vente à crédit, règlement, encaissement, apport, dépense en espèces', () => {
    const vc = genererEcriture({ ...base, type: 'vente_credit', categorieId: 'vente_credit_medicaments', montantTTC: 5000, repartition: [], tiers: 'Client' }, ref);
    expect(vc.journal).toBe('VT');
    expect(vc.lignes).toEqual([{ compte: '411', debit: 5000, credit: 0 }, { compte: '70111', debit: 0, credit: 5000 }]);
    const rf = genererEcriture({ ...base, type: 'reglement_fournisseur', categorieId: 'reglement_fournisseur', montantTTC: 700, repartition: [{ modeId: 'banque', montant: 700 }] }, ref);
    expect(rf.journal).toBe('OD');
    expect(rf.lignes).toEqual([{ compte: '401', debit: 700, credit: 0 }, { compte: '521', debit: 0, credit: 700 }]);
    const ec = genererEcriture({ ...base, type: 'encaissement_client', categorieId: 'encaissement_client', montantTTC: 700, repartition: [{ modeId: 'especes', montant: 700 }] }, ref);
    expect(ec.lignes).toEqual([{ compte: '571', debit: 700, credit: 0 }, { compte: '411', debit: 0, credit: 700 }]);
    const ap = genererEcriture({ ...base, type: 'apport_exploitant', categorieId: 'apport', montantTTC: 900, repartition: [{ modeId: 'banque', montant: 900 }] }, ref);
    expect(ap.lignes).toEqual([{ compte: '521', debit: 900, credit: 0 }, { compte: '1041', debit: 0, credit: 900 }]);
    const d = (modeId: string) => genererEcriture({ ...base, type: 'depense', categorieId: 'depense_loyer', montantTTC: 400, repartition: [{ modeId, montant: 400 }] }, ref);
    expect(d('especes').journal).toBe('CA');
    expect(d('banque').journal).toBe('OD');
    expect(genererEcriture({ ...base, type: 'depense', categorieId: 'depense_loyer', montantTTC: 400, repartition: [], tiers: 'Bailleur' }, ref).journal).toBe('OD');
  });

  it('utilise le compte de la catégorie pour apport, prélèvement, règlement, encaissement', () => {
    const cats = categoriesParDefaut().map((c) => (c.id === 'prelevement' ? { ...c, compte: '1042' } : c));
    const r = genererEcriture({ ...base, type: 'prelevement_exploitant', categorieId: 'prelevement', montantTTC: 100, repartition: [{ modeId: 'especes', montant: 100 }] }, { ...ref, categories: cats });
    expect(r.lignes[0]).toEqual({ compte: '1042', debit: 100, credit: 0 });
  });

  it('TVA : vente à crédit, achat de médicaments, dépense taxable', () => {
    const refTaxable = { ...ref, parametres: { ...ref.parametres, tvaMedicaments: { ...ref.parametres.tvaMedicaments, statut: 'taxable' as const } } };
    const vc = genererEcriture({ ...base, type: 'vente_credit', categorieId: 'vente_credit_medicaments', montantTTC: 118000, repartition: [], tiers: 'Client' }, refTaxable);
    expect(vc.lignes).toContainEqual({ compte: '4431', debit: 0, credit: 18000 });
    const am = genererEcriture({ ...base, type: 'achat', categorieId: 'achat_medicaments', montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }] }, refTaxable);
    expect(am.lignes).toContainEqual({ compte: '4452', debit: 18000, credit: 0 });
    const cats = [...categoriesParDefaut(), { id: 'dep_tx', libelle: 'Dépense taxable', type: 'depense' as const, compte: '6054', tva: 'taxable' as const }];
    const d = genererEcriture({ ...base, type: 'depense', categorieId: 'dep_tx', montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }] }, { ...ref, categories: cats });
    expect(d.lignes).toContainEqual({ compte: '4452', debit: 18000, credit: 0 });
    expect(estEquilibree(d)).toBe(true);
  });
});
