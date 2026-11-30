import { describe, expect, it } from 'vitest';
import { exercicePrecedent } from './n1';

describe('exercicePrecedent', () => {
  it("sans dates enregistrées : l'exercice d'un an qui finit la veille", () => {
    expect(exercicePrecedent({ debut: '2027-01-01', fin: '2027-12-31' })).toEqual({ debut: '2026-01-01', fin: '2026-12-31' });
    expect(exercicePrecedent({ debut: '2027-07-01', fin: '2028-06-30' }, {})).toEqual({ debut: '2026-07-01', fin: '2027-06-30' });
  });

  it("premier exercice court enregistré à la clôture : ses dates réelles", () => {
    const court = { debut: '2026-06-01', fin: '2026-12-31' };
    expect(exercicePrecedent({ debut: '2027-01-01', fin: '2027-12-31' }, { 2026: court })).toEqual(court);
  });

  it('premier exercice de 18 mois enregistré : ses dates réelles', () => {
    const long = { debut: '2026-01-01', fin: '2027-06-30' };
    expect(exercicePrecedent({ debut: '2027-07-01', fin: '2028-06-30' }, { 2027: long })).toEqual(long);
  });

  it("dates enregistrées d'un autre exercice : règle des douze mois", () => {
    const autre = { debut: '2024-01-01', fin: '2024-12-31' };
    expect(exercicePrecedent({ debut: '2027-01-01', fin: '2027-12-31' }, { 2024: autre }))
      .toEqual({ debut: '2026-01-01', fin: '2026-12-31' });
  });
});
