import { describe, expect, it } from 'vitest';
import { ServeurMemoire, ErreurReseau } from './serveur-memoire';
import type { Changement } from './serveur';
import { MAJ_DEFAUT } from './horloge';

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
    await s.envoyer('off', [ch('x', '01'), { ...ch('x', '01'), table: 'categories' }]);
    expect((await s.recevoir('off', null, 100)).changements).toHaveLength(2);
  });

  it('couper(true) fait rejeter les appels, couper(false) les rétablit', async () => {
    const s = new ServeurMemoire();
    s.couper(true);
    await expect(s.envoyer('off', [ch('a', '01')])).rejects.toBeInstanceOf(ErreurReseau);
    await expect(s.recevoir('off', null, 10)).rejects.toThrow('Réseau indisponible');
    s.couper(false);
    await expect(s.envoyer('off', [ch('a', '01')])).resolves.toEqual([]);
  });
});

const M = (n: number) => `${String(n).padStart(15, '0')}-0000-x`;
const op = (cle: string, date: string, maj = M(10)): Changement => ({ table: 'operations', cle, maj, donnees: { id: cle, date } });
const ec = (cle: string, operationId: string | null, date: string, maj = M(10)): Changement => ({
  table: 'ecritures', cle, maj, donnees: { id: cle, operationId, date },
});
const cloture = (valeur: string | null, maj: string): Changement => ({
  table: 'meta', cle: 'dateCloture', maj, donnees: valeur === null ? null : { cle: 'dateCloture', valeur, maj },
});

describe('ServeurMemoire — refus', () => {
  it('refuse une opération dans la période clôturée avec son écriture, accepte le reste', async () => {
    const s = new ServeurMemoire();
    expect(await s.envoyer('off', [cloture('2026-03-31', M(1))])).toEqual([]);
    const refus = await s.envoyer('off', [
      op('o1', '2026-03-15'), ec('e1', 'o1', '2026-03-15'),
      op('o2', '2026-04-10'), ec('e2', 'o2', '2026-03-01'), // l'écriture entraîne son opération
      op('o3', '2026-04-05'), ec('e3', 'o3', '2026-04-05'),
    ]);
    expect(refus).toEqual([
      { table: 'operations', cle: 'o1', motif: 'periode_cloturee' },
      { table: 'ecritures', cle: 'e1', motif: 'periode_cloturee' },
      { table: 'operations', cle: 'o2', motif: 'periode_cloturee' },
      { table: 'ecritures', cle: 'e2', motif: 'periode_cloturee' },
    ]);
    const cles = (await s.recevoir('off', null, 100)).changements.map((c) => c.cle);
    expect(cles).toEqual(['dateCloture', 'o3', 'e3']);
  });

  it("une suppression d'écriture clôturée est refusée avec la suppression de son opération", async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [op('o1', '2026-04-05'), ec('e1', 'o1', '2026-03-05'), cloture('2026-03-31', M(11))]);
    const refus = await s.envoyer('off', [
      { table: 'operations', cle: 'o1', maj: M(20), donnees: null },
      { table: 'ecritures', cle: 'e1', maj: M(20), donnees: null },
    ]);
    expect(refus.map((r) => `${r.cle}:${r.motif}`)).toEqual(['o1:periode_cloturee', 'e1:periode_cloturee']);
    expect((await s.lire('off', [{ table: 'operations', cle: 'o1' }]))[0].donnees).not.toBeNull();
  });

  it('la clôture ne recule pas ni ne disparaît ; une date plus tardive à maj plus ancien gagne', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [cloture('2026-04-30', M(5))]);
    expect(await s.envoyer('off', [cloture('2026-03-31', M(6))])).toEqual([
      { table: 'meta', cle: 'dateCloture', motif: 'changement_invalide' },
    ]);
    expect(await s.envoyer('off', [cloture(null, M(7))])).toEqual([
      { table: 'meta', cle: 'dateCloture', motif: 'changement_invalide' },
    ]);
    expect(await s.envoyer('off', [cloture('2026-03-31', M(4))])).toEqual([]); // périmée : ignorée
    expect(await s.envoyer('off', [cloture('2026-05-31', M(3))])).toEqual([]);
    const [c] = await s.lire('off', [{ table: 'meta', cle: 'dateCloture' }]);
    expect(c.maj).toBe(M(5));
    expect(c.donnees).toEqual({ cle: 'dateCloture', valeur: '2026-05-31', maj: M(5) });
  });

  it('refuser() force le refus de clés données (avec leur groupe)', async () => {
    const s = new ServeurMemoire();
    s.refuser([{ table: 'ecritures', cle: 'e1' }], 'role_insuffisant');
    const refus = await s.envoyer('off', [op('o1', '2026-04-05'), ec('e1', 'o1', '2026-04-05'), ch('c1', M(1))]);
    expect(refus).toEqual([
      { table: 'operations', cle: 'o1', motif: 'role_insuffisant' },
      { table: 'ecritures', cle: 'e1', motif: 'role_insuffisant' },
    ]);
  });

  it('lire renvoie les versions courantes, absente = donnees null et maj par défaut', async () => {
    const s = new ServeurMemoire();
    await s.envoyer('off', [ch('a', M(1))]);
    expect(await s.lire('off', [{ table: 'comptes', cle: 'a' }, { table: 'comptes', cle: 'z' }])).toEqual([
      { table: 'comptes', cle: 'a', maj: M(1), donnees: { v: M(1) } },
      { table: 'comptes', cle: 'z', maj: MAJ_DEFAUT, donnees: null },
    ]);
  });

  it('écritures cl-… et an-… écrites une seule fois : renvoi identique ignoré, autre version refusée', async () => {
    const s = new ServeurMemoire();
    expect(await s.envoyer('off', [ec('an-2027', null, '2027-01-01', M(10)), ec('cl-2026-x', null, '2026-12-31', M(10))])).toEqual([]);
    expect(await s.envoyer('off', [ec('an-2027', null, '2027-01-01', M(10))])).toEqual([]);
    expect(await s.envoyer('off', [
      ec('an-2027', null, '2027-01-01', M(20)),
      { table: 'ecritures', cle: 'cl-2026-x', maj: M(21), donnees: null },
      ec('autre', null, '2026-12-31', M(20)),
    ])).toEqual([
      { table: 'ecritures', cle: 'an-2027', motif: 'periode_cloturee' },
      { table: 'ecritures', cle: 'cl-2026-x', motif: 'periode_cloturee' },
    ]);
    const stockes = (await s.recevoir('off', null, 100)).changements;
    expect(stockes.map((c) => [c.cle, c.maj])).toEqual([['an-2027', M(10)], ['cl-2026-x', M(10)], ['autre', M(20)]]);
  });
});
