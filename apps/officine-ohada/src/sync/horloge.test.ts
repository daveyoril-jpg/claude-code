import { describe, expect, it } from 'vitest';
import { Horloge, MAJ_DEFAUT } from './horloge';

describe('Horloge', () => {
  it('produit des maj strictement croissants dans la même milliseconde', () => {
    const h = new Horloge('A', () => 1000);
    const a = h.suivant();
    const b = h.suivant();
    expect(a).toBe('000000000001000-0000-A');
    expect(b).toBe('000000000001000-0001-A');
    expect(a < b).toBe(true);
  });

  it('suit le temps qui avance', () => {
    let t = 1000;
    const h = new Horloge('A', () => t);
    const a = h.suivant();
    t = 2000;
    expect(h.suivant()).toBe('000000000002000-0000-A');
    expect(a < h.suivant()).toBe(true);
  });

  it("ne recule pas quand l'horloge système recule", () => {
    let t = 5000;
    const h = new Horloge('A', () => t);
    const a = h.suivant();
    t = 1000;
    expect(h.suivant() > a).toBe(true);
  });

  it("dépasse un maj observé venant d'un appareil en avance (horloge en retard)", () => {
    const lente = new Horloge('B', () => 500);
    lente.observer('000000000002000-0000-A');
    const m = lente.suivant();
    expect(m > '000000000002000-0000-A').toBe(true);
    expect(m).toBe('000000000002000-0001-B');
  });

  it('ignore un maj observé plus ancien et le maj des valeurs par défaut', () => {
    const h = new Horloge('A', () => 3000);
    h.observer('000000000001000-0005-B');
    h.observer(MAJ_DEFAUT);
    expect(h.suivant()).toBe('000000000003000-0000-A');
    expect(MAJ_DEFAUT < h.suivant()).toBe(true);
  });

  it('reste triable quand le compteur déborde', () => {
    const h = new Horloge('A', () => 1000);
    h.observer('000000000001000-9999-B');
    const m = h.suivant();
    expect(m > '000000000001000-9999-B').toBe(true);
    expect(m).toMatch(/^\d{15}-\d{4}-A$/);
  });
});
