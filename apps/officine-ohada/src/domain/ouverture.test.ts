import { describe, expect, it } from 'vitest';
import { ErreurSaisie, estEquilibree } from './ecritures';
import { ecritureOuverture } from './ouverture';

describe('ecritureOuverture', () => {
  it("porte l'écart au 104 au crédit quand l'actif excède le passif", () => {
    const { ecriture, ecart } = ecritureOuverture([
      { compte: '571', montant: 300000, sens: 'debit' },
      { compte: '31', montant: 2000000, sens: 'debit' },
      { compte: '401', montant: 800000, sens: 'credit' },
    ], '2026-01-01');
    expect(ecriture.journal).toBe('AN');
    expect(ecriture.operationId).toBeNull();
    expect(ecriture.libelle).toBe("Bilan d'ouverture");
    expect(ecart).toBe(1500000);
    expect(ecriture.lignes).toContainEqual({ compte: '104', debit: 0, credit: 1500000 });
    expect(ecriture.lignes.map((l) => l.compte)).toEqual(['571', '31', '401', '104']);
    expect(estEquilibree(ecriture)).toBe(true);
  });

  it('porte l\'écart au 104 au débit quand le passif excède l\'actif', () => {
    const { ecriture, ecart } = ecritureOuverture([
      { compte: '571', montant: 100, sens: 'debit' },
      { compte: '401', montant: 400, sens: 'credit' },
    ], '2026-01-01');
    expect(ecart).toBe(300);
    expect(ecriture.lignes).toContainEqual({ compte: '104', debit: 300, credit: 0 });
    expect(estEquilibree(ecriture)).toBe(true);
  });

  it('n\'ajoute pas de ligne 104 si les soldes s\'équilibrent', () => {
    const { ecriture, ecart } = ecritureOuverture([
      { compte: '571', montant: 500, sens: 'debit' },
      { compte: '401', montant: 500, sens: 'credit' },
    ], '2026-01-01');
    expect(ecart).toBe(0);
    expect(ecriture.lignes.some((l) => l.compte === '104')).toBe(false);
  });

  it('ignore les soldes à zéro', () => {
    const { ecriture } = ecritureOuverture([
      { compte: '571', montant: 0, sens: 'debit' },
      { compte: '31', montant: 10, sens: 'debit' },
    ], '2026-01-01');
    expect(ecriture.lignes.map((l) => l.compte)).toEqual(['31', '104']);
  });

  it('rejette montants négatifs, non entiers et liste vide', () => {
    expect(() => ecritureOuverture([{ compte: '571', montant: -5, sens: 'debit' }], '2026-01-01')).toThrow(ErreurSaisie);
    expect(() => ecritureOuverture([{ compte: '571', montant: 1.5, sens: 'debit' }], '2026-01-01')).toThrow(ErreurSaisie);
    expect(() => ecritureOuverture([], '2026-01-01')).toThrow(ErreurSaisie);
  });
});
