import { describe, expect, it } from 'vitest';
import { formaterDate, formaterMontant, lireDate, lireMontant } from './montant';

describe('montants XAF', () => {
  it('formate avec espaces insécables et suffixe FCFA', () => {
    expect(formaterMontant(1250000)).toBe('1\u00a0250\u00a0000\u00a0FCFA');
    expect(formaterMontant(0)).toBe('0\u00a0FCFA');
  });
  it('lit les montants', () => {
    expect(lireMontant('1 250 000')).toBe(1250000);
    expect(lireMontant('1\u00a0250\u00a0000')).toBe(1250000);
    expect(lireMontant('1.250.000')).toBe(1250000);
    expect(lireMontant('1250000 FCFA')).toBe(1250000);
    expect(lireMontant(15000)).toBe(15000);
    expect(lireMontant('abc')).toBeNull();
    expect(lireMontant('12,5')).toBeNull();
    expect(lireMontant(12.5)).toBeNull();
    expect(lireMontant('')).toBeNull();
    expect(lireMontant('1.5')).toBeNull();
    expect(lireMontant('12.50')).toBeNull();
  });
});

describe('dates', () => {
  it('lit les dates', () => {
    expect(lireDate('05/03/2026')).toBe('2026-03-05');
    expect(lireDate('05-03-2026')).toBe('2026-03-05');
    expect(lireDate(46086)).toBe('2026-03-05');
    expect(lireDate('2026-03-05')).toBe('2026-03-05');
    expect(lireDate('31/02/2026')).toBeNull();
    expect(lireDate('n/a')).toBeNull();
    expect(lireDate(1e10)).toBeNull();
  });
  it('refuse les dates hors de 1900–2100', () => {
    expect(lireDate(3000000)).toBeNull();
    expect(lireDate(2958465)).toBeNull();
    expect(lireDate('01/01/2101')).toBeNull();
    expect(lireDate('2101-01-01')).toBeNull();
    expect(lireDate('31/12/1899')).toBeNull();
    expect(lireDate('31/12/2100')).toBe('2100-12-31');
    expect(lireDate(2)).toBe('1900-01-01');
  });
  it('formate les dates', () => {
    expect(formaterDate('2026-03-05')).toBe('05/03/2026');
  });
});
