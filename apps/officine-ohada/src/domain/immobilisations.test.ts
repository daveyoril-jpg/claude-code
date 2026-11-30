import { describe, expect, it } from 'vitest';
import {
  compteAmortissementParDefaut,
  cumulAmortissements,
  dotationExercice,
  verifierImmobilisation,
} from './immobilisations';
import type { Immobilisation } from './types';

const annee = (a: number) => ({ debut: `${a}-01-01`, fin: `${a}-12-31` });

const bien = (i: Partial<Immobilisation>): Immobilisation => ({
  id: 'immo-1',
  libelle: 'Réfrigérateur à vaccins',
  compte: '2441',
  compteAmortissement: '2844',
  dateAcquisition: '2026-07-01',
  valeurOrigine: 1_200_000,
  dureeAnnees: 5,
  ...i,
});

describe('dotationExercice', () => {
  it('prorata au jour la première année : 1 200 000 × 184 / 1825', () => {
    expect(dotationExercice(bien({}), annee(2026))).toBe(120_986);
  });

  it('bien totalement amorti : plus aucune dotation, cumul plafonné à la valeur d\'origine', () => {
    const b = bien({ dateAcquisition: '2020-01-01', valeurOrigine: 1_000_000, dureeAnnees: 5 });
    expect(dotationExercice(b, annee(2026))).toBe(0);
    expect(cumulAmortissements(b, '2026-12-31')).toBe(1_000_000);
    expect(dotationExercice(b, annee(2024))).toBe(200_000);
    expect(dotationExercice(b, annee(2025))).toBe(0);
  });

  it('année pleine = annuité ; la dernière année solde exactement la valeur d\'origine', () => {
    const b = bien({ dateAcquisition: '2022-03-15', valeurOrigine: 600_000, dureeAnnees: 4 });
    const dotations = [2022, 2023, 2024, 2025, 2026].map((a) => dotationExercice(b, annee(a)));
    // 2022 : 292 jours / 1460 ; 2024 est bissextile mais une année pleine reste une annuité.
    expect(dotations).toEqual([120_000, 150_000, 150_000, 150_000, 30_000]);
    expect(dotations.reduce((s, d) => s + d, 0)).toBe(600_000);
    expect(dotationExercice(b, annee(2027))).toBe(0);
  });

  it('les arrondis annuels ne font jamais dépasser la valeur d\'origine', () => {
    const b = bien({ dateAcquisition: '2026-02-17', valeurOrigine: 1_000_001, dureeAnnees: 3 });
    const dotations = [2026, 2027, 2028, 2029].map((a) => dotationExercice(b, annee(a)));
    expect(dotations.every((d) => Number.isInteger(d) && d >= 0)).toBe(true);
    expect(dotations.reduce((s, d) => s + d, 0)).toBe(1_000_001);
  });

  it('aucune dotation avant l\'acquisition ni après la sortie', () => {
    expect(dotationExercice(bien({}), annee(2025))).toBe(0);
    const sorti = bien({ dateAcquisition: '2025-01-01', dateSortie: '2026-06-30' });
    // 2026 : 01/01 → 30/06 = 181 jours.
    expect(dotationExercice(sorti, annee(2026))).toBe(Math.round(1_200_000 * 181 / 1825));
    expect(dotationExercice(sorti, annee(2027))).toBe(0);
  });

  it('cumul avant acquisition = 0, cumul en cours de vie', () => {
    expect(cumulAmortissements(bien({}), '2026-06-30')).toBe(0);
    expect(cumulAmortissements(bien({}), '2026-12-31')).toBe(120_986);
  });
});

describe('compteAmortissementParDefaut', () => {
  it('28 + deux chiffres suivant la classe 2', () => {
    expect(compteAmortissementParDefaut('2441')).toBe('2844');
    expect(compteAmortissementParDefaut('245')).toBe('2845');
    expect(compteAmortissementParDefaut('2313')).toBe('2831');
  });
});

describe('verifierImmobilisation', () => {
  it('accepte un bien valide', () => {
    expect(() => verifierImmobilisation(bien({}))).not.toThrow();
  });

  it.each([
    [{ libelle: '  ' }, /libellé/],
    [{ compte: '601' }, /compte d'immobilisation/],
    [{ compte: '2845' }, /compte d'immobilisation/],
    [{ compteAmortissement: '681' }, /compte d'amortissement/],
    [{ dateAcquisition: '2026-02-30' }, /date d'acquisition/],
    [{ valeurOrigine: 0 }, /valeur d'origine/],
    [{ valeurOrigine: 1000.5 }, /valeur d'origine/],
    [{ dureeAnnees: 0 }, /durée/],
    [{ dureeAnnees: 2.5 }, /durée/],
    [{ dateSortie: '2026-06-30' }, /date de sortie/],
    [{ dateSortie: '31/12/2027' }, /date de sortie/],
  ])('refuse %o', (champ, message) => {
    expect(() => verifierImmobilisation(bien(champ as Partial<Immobilisation>))).toThrow(message);
  });
});
