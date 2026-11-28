import { describe, expect, it } from 'vitest';
import { ServeurMemoire, ErreurReseau } from './serveur-memoire';
import type { Changement } from './serveur';

const ch = (cle: string, maj: string, donnees: unknown = { v: maj }): Changement => ({
  table: 'comptes',
  cle,
  maj,
  donnees,
});

describe('ServeurMemoire', () => {
  it('garde la version au plus grand maj', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [ch('o1', '02')]);
    await s.envoyer('off', [ch('o1', '01')]);
    const r = await s.recevoir('off', null, 100);
    expect(r.changements).toHaveLength(1);
    expect(r.changements[0].maj).toBe('02');
  });

  it('est idempotent : renvoyer le même changement ne crée pas de séquence', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [ch('o1', '01')]);
    const a = await s.recevoir('off', null, 100);
    await s.envoyer('off', [ch('o1', '01')]);
    const b = await s.recevoir('off', null, 100);
    expect(b.curseur).toBe(a.curseur);
    expect(b.changements).toHaveLength(1);
    expect(await s.recevoir('off', a.curseur, 100)).toEqual({ changements: [], curseur: a.curseur });
  });

  it('curseur : liste vide après le dernier curseur, null reste null', async () => {
    const s = new ServeurMemoire();
    expect(await s.recevoir('off', null, 10)).toEqual({ changements: [], curseur: null });
    await s.envoyer('off', [ch('a', '01'), ch('b', '01')]);
    const r = await s.recevoir('off', null, 100);
    expect(r.changements.map((c) => c.cle)).toEqual(['a', 'b']);
    expect(r.curseur).toBe(2);
    expect((await s.recevoir('off', r.curseur, 100)).changements).toEqual([]);
  });

  it('respecte la limite et pagine', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [ch('a', '01'), ch('b', '01'), ch('c', '01')]);
    const p1 = await s.recevoir('off', null, 2);
    expect(p1.changements.map((c) => c.cle)).toEqual(['a', 'b']);
    const p2 = await s.recevoir('off', p1.curseur, 2);
    expect(p2.changements.map((c) => c.cle)).toEqual(['c']);
  });

  it('une version mise à jour reçoit une nouvelle séquence', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [ch('a', '01'), ch('b', '01')]);
    const r = await s.recevoir('off', null, 100);
    await s.envoyer('off', [ch('a', '02')]);
    const suite = await s.recevoir('off', r.curseur, 100);
    expect(suite.changements.map((c) => c.cle)).toEqual(['a']);
  });

  it('transmet les suppressions (donnees null)', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [ch('a', '01'), ch('a', '02', null)]);
    const r = await s.recevoir('off', null, 100);
    expect(r.changements[0].donnees).toBeNull();
  });

  it('isole les officines', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('A', [ch('a', '01')]);
    expect((await s.recevoir('B', null, 100)).changements).toEqual([]);
    expect((await s.recevoir('A', null, 100)).changements).toHaveLength(1);
  });

  it('distingue les tables pour une même clé', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [ch('x', '01'), { ...ch('x', '01'), table: 'operations' }]);
    expect((await s.recevoir('off', null, 100)).changements).toHaveLength(2);
  });

  it('couper(true) fait rejeter les appels, couper(false) les rétablit', async () => {
    const s = new ServeurMemoire();
    s.couper(true);
    await expect(s.envoyer('off', [ch('a', '01')])).rejects.toBeInstanceOf(ErreurReseau);
    await expect(s.recevoir('off', null, 10)).rejects.toThrow('Réseau indisponible');
    s.couper(false);
    await expect(s.envoyer('off', [ch('a', '01')])).resolves.toBeUndefined();
  });
});
